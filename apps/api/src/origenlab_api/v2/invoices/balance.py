"""What a factura still owes — the one formula «Pagos», «Finanzas» and the «Pagada» command share.

For each factura (`doc_type` 33 or 34) of `crm.invoice`:

* **billed** — its total, plus the notas de débito (56) and less the notas de crédito (61) that
  reference it (`reference_doc_type`, `reference_folio`);
* **paid** — the sum of its live payments (`crm.invoice_payment`, `removed_at is null`); a factura
  marked «Pagada» before payments were recorded one by one (`paid_on` set, no live payment) counts
  as paid in full;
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

INVOICE_BALANCE_SQL = """
select i.id as invoice_id, a.billed, a.live_paid, p.paid,
       case when c.id is not null then greatest(c.retained - c.released, 0) else a.billed - p.paid end as balance,
       c.id is not null as ceded
  from crm.invoice i
  left join lateral (
    select ce.id,
           coalesce(sum(y.amount_received), 0) as received,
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
  cross join lateral (
    select case when c.id is null and i.paid_on is not null and a.live_paid = 0 then greatest(a.billed, 0)
                else a.live_paid end as paid
  ) p
 where i.doc_type in (33, 34)
"""
