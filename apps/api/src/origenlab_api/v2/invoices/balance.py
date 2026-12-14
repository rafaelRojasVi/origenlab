"""What a factura still owes — the one formula «Pagos», «Finanzas» and the «Pagada» command share.

For each factura (`doc_type` 33 or 34) of `crm.invoice`:

* **billed** — its total, plus the notas de débito (56) and less the notas de crédito (61) that
  reference it (`reference_doc_type`, `reference_folio`);
* **paid** — the sum of its live payments (`crm.invoice_payment`, `removed_at is null`) and nothing else (K4, 2026-12-15): a factura the
  SII or an old edit marks «Pagada» (`paid_on` set) with no payment row is NOT collected: there is no cobro to show, so every tab agrees;
* **ceded** to a factoring company (a live `crm.invoice_cession`): the client pays the factor, never the seller, so its client
  payment rows and `paid_on` do not count. **paid** is the cash the factor really paid (payouts and releases, `crm.invoice_cession_payout`)
  and **balance** is what the factor still holds back (retention not yet released); the discount is neither: it is a cost of the sale.
* **balance** — billed less paid: what is still owed. It is **por cobrar** while the balance is
  above zero, whatever `paid_on` says — so a nota de débito issued after «Pagada» shows up again.

`INVOICE_BALANCE_SQL` is a plain select (one row per factura: `invoice_id`, `billed`, `live_paid`,
`paid`, `balance`), used as a CTE: `with invoice_balance as ({INVOICE_BALANCE_SQL}) …`. It takes no
parameters, so it can sit inside a statement that uses `%(name)s` or `%s` placeholders.
"""

from __future__ import annotations
from typing import Any

INVOICE_BALANCE_SQL = """
select i.id as invoice_id, a.billed, a.live_paid, p.paid,
       case when c.id is not null then greatest(c.retained - c.released, 0) else a.billed - p.paid end as balance,
       c.id is not null as ceded,
       -- ceded and the factor has paid nothing yet: the invoice is neither collected nor owed by anyone we can chase (N4)
       case when c.id is not null and c.payouts = 0 then a.billed else 0 end as cedido_sin_liquidar
  from crm.invoice i
  left join lateral (
    select ce.id,
           coalesce(sum(y.amount_received), 0) as received,
           count(y.id) filter (where y.kind = 'payout') as payouts,
           coalesce(sum(y.retained_amount) filter (where y.kind = 'payout'), 0) as retained,
           coalesce(sum(y.amount_received) filter (where y.kind = 'release'), 0) as released
      from crm.invoice_cession ce
      left join crm.invoice_cession_payout y on y.cession_id = ce.id and y.removed_at is null
     where ce.invoice_id = i.id and ce.removed_at is null
     group by ce.id) c on true
  cross join lateral (
    select i.total_amount
           + coalesce((select sum(case n.doc_type when 56 then n.total_amount else -n.total_amount end)
                         from crm.invoice n
                        where n.doc_type in (56, 61) and n.reference_doc_type = i.doc_type
                          and n.reference_folio = i.folio), 0) as billed,
           case when c.id is not null then c.received
                else coalesce((select sum(pay.amount) from crm.invoice_payment pay
                                where pay.invoice_id = i.id and pay.removed_at is null), 0) end as live_paid
  ) a
  cross join lateral (select a.live_paid as paid) p
 where i.doc_type in (33, 34)
"""


# The factor's discount on a ceded invoice, in SQL: what remains of the amount ceded once the payouts and the retention are taken
# out; one row per live cession that already has a payout and a positive discount. It is a cost of the sale, never a collection.
# Used as a CTE: `with discount as ({CESSION_DISCOUNT_SQL}) …` (columns `cession_id`, `invoice_id`, `factor_name`, `paid_on`, `discount`).
CESSION_DISCOUNT_SQL = """
select c.id as cession_id, c.invoice_id, c.factor_name, min(p.paid_on) as paid_on,
       (c.amount_ceded - sum(p.amount_received + p.retained_amount))::bigint as discount
  from crm.invoice_cession c
  join crm.invoice_cession_payout p on p.cession_id = c.id and p.kind = 'payout' and p.removed_at is null
 where c.removed_at is null
 group by c.id having c.amount_ceded - sum(p.amount_received + p.retained_amount) > 0
"""


def cession_discount(amount_ceded: int, payouts: list[dict[str, Any]]) -> int:
    """The same rule in Python (CESSION_DISCOUNT_SQL): the amount ceded less what the factor paid and still retains; 0 before any payout."""
    out = [p for p in payouts if p["kind"] == "payout"]
    return int(amount_ceded) - sum(int(p["amount_received"]) + int(p["retained_amount"]) for p in out) if out else 0


# How much of what was sold sits in ceded invoices the factor has not settled yet: one row (`count`, `total`).
CEDIDO_SIN_LIQUIDAR_SQL = f"""
with b as ({INVOICE_BALANCE_SQL})
select count(*) filter (where cedido_sin_liquidar > 0) as count, coalesce(sum(cedido_sin_liquidar), 0)::bigint as total from b
"""
