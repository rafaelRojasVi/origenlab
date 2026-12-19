"""«Caja»: the cash ledger, listed from what is already registered (nobody types it): what came in, what went out, the running balance.

`read_caja` is ONE round trip (the movements and the unpaid orders in one batch); `caja` is the pure rule that turns the rows into the ledger.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from origenlab_api.v2.finance._util import order_paid_clp

# Every row: src, id, day, amount, label, link_kind, link_id, estimated, case_id (invoice payments and advances only).
_MOVEMENTS_SQL = """
select 'invoice_payment' as src, p.id::text as id, p.paid_on as day, p.amount::bigint as amount,
       'Cobro factura ' || i.folio || ' · ' || coalesce(i.client_name, '') as label, 'invoice' as link_kind, i.id::text as link_id,
       false as estimated, i.opportunity_id::text as case_id
  from crm.invoice_payment p join crm.invoice i on i.id = p.invoice_id
 where p.removed_at is null and (p.paid_on >= %(desde)s::date or i.opportunity_id in (select id from crm.opportunity where advance_received_clp > 0))
   and not exists (select 1 from crm.invoice_cession c where c.invoice_id = i.id and c.removed_at is null)  -- ceded: the factor's payouts count, not the client's payments
union all
select 'advance', o.id::text, o.advance_received_on, o.advance_received_clp::bigint, 'Anticipo · ' || coalesce(org.name, o.title), 'case', o.id::text, false, o.id::text
  from crm.opportunity o left join crm.organization org on org.id = o.organization_id
 where o.advance_received_clp > 0 and o.advance_received_on is not null
union all
select 'cession', po.id::text, po.paid_on, po.amount_received::bigint, 'Factoring factura ' || i.folio, 'invoice', i.id::text, false, null
  from crm.invoice_cession_payout po join crm.invoice_cession c on c.id = po.cession_id join crm.invoice i on i.id = c.invoice_id
 where po.removed_at is null and c.removed_at is null and po.paid_on >= %(desde)s::date
union all
select 'transfer_in', t.id::text, t.transferred_on, t.amount_clp::bigint, 'Entrega de ' || case t.partner when 'partner_a' then 'Tatiana' else 'Sebastián' end, null, null, false, null
  from crm.partner_transfer t where t.removed_at is null and t.direction = 'in' and t.paid_to = 'empresa' and t.transferred_on >= %(desde)s::date
union all
select 'order', so.id::text, so.paid_on, so.amount_clp::bigint, 'Pago a ' || so.supplier_name, 'supplier_order', so.id::text, false, null
  from crm.supplier_order so where so.removed_at is null and so.paid_on >= %(desde)s::date
   and not exists (select 1 from crm.partner_transfer_allocation a join crm.partner_transfer t on t.id = a.transfer_id  -- a partner paid the supplier himself: never our cash
                    where a.supplier_order_id = so.id and a.removed_at is null and t.removed_at is null and t.paid_to = 'proveedor')
union all
select 'order', rp.id::text, rp.paid_on, rp.amount::bigint, 'Pago a ' || so.supplier_name, 'supplier_order', so.id::text, false, null
  from crm.row_payment rp join crm.supplier_order so on so.id = rp.subject_id
 where rp.subject_kind = 'supplier_order' and rp.removed_at is null and so.removed_at is null and so.paid_on is null and rp.paid_on >= %(desde)s::date
   and not exists (select 1 from crm.partner_transfer_allocation a join crm.partner_transfer t on t.id = a.transfer_id  -- a partner paid the supplier himself: never our cash
                    where a.supplier_order_id = so.id and a.removed_at is null and t.removed_at is null and t.paid_to = 'proveedor')
union all
select 'purchase', d.id::text, coalesce(d.paid_on, d.issued_on), d.total_amount::bigint,
       case d.classification when 'flete' then 'Flete · ' else 'Gasto · ' end || coalesce(d.supplier_name, ''), 'purchase_document', d.id::text, d.paid_on is null, null
  from crm.purchase_document d
 where d.doc_type <> 61 and (d.classification = 'flete' or (d.classification = 'gasto' and d.expense_id is null))
   and coalesce(d.paid_on, d.issued_on) >= %(desde)s::date
   and not exists (select 1 from crm.row_payment rp where rp.subject_kind = 'purchase_document' and rp.subject_id = d.id and rp.removed_at is null)
union all
select 'purchase', rp.id::text, rp.paid_on, rp.amount::bigint,
       case d.classification when 'flete' then 'Flete · ' else 'Gasto · ' end || coalesce(d.supplier_name, ''), 'purchase_document', d.id::text, false, null
  from crm.row_payment rp join crm.purchase_document d on d.id = rp.subject_id
 where rp.subject_kind = 'purchase_document' and rp.removed_at is null and d.doc_type <> 61
   and (d.classification = 'flete' or (d.classification = 'gasto' and d.expense_id is null)) and rp.paid_on >= %(desde)s::date
union all
select 'expense', e.id::text, coalesce(e.paid_on, e.spent_on, e.month), e.amount_clp::bigint, 'Gasto · ' || coalesce(e.notes, e.category), 'expense', e.id::text,
       e.paid_on is null and e.spent_on is null, null
  from crm.expense e where e.removed_at is null and coalesce(e.paid_on, e.spent_on, e.month) >= %(desde)s::date
   and not exists (select 1 from crm.row_payment rp where rp.subject_kind = 'expense' and rp.subject_id = e.id and rp.removed_at is null)
union all
select 'expense', rp.id::text, rp.paid_on, rp.amount::bigint, 'Gasto · ' || coalesce(e.notes, e.category), 'expense', e.id::text, false, null
  from crm.row_payment rp join crm.expense e on e.id = rp.subject_id
 where rp.subject_kind = 'expense' and rp.removed_at is null and e.removed_at is null and rp.paid_on >= %(desde)s::date
union all
select 'transfer_out', t.id::text, t.transferred_on, t.amount_clp::bigint, case t.partner when 'partner_a' then 'Retiro de Tatiana' else 'Pago a Sebastián' end, null, null, false, null
  from crm.partner_transfer t where t.removed_at is null and t.direction = 'out' and t.transferred_on >= %(desde)s::date
union all
select 'tax', x.id::text, x.paid_on, x.paid_amount::bigint, 'Impuestos (F29) ' || to_char(x.period, 'MM-YYYY'), null, null, false, null
  from crm.tax_period x where x.paid_on >= %(desde)s::date and x.paid_amount > 0
"""
_POR_PAGAR_SQL = f"select coalesce(sum(so.amount_clp - {order_paid_clp('so')}), 0)::bigint as por_pagar from crm.supplier_order so where so.removed_at is null"
_IN = {"invoice_payment", "advance", "cession", "transfer_in"}


def caja(rows: list[dict[str, Any]], desde: date, saldo_inicial: int, por_pagar: int) -> dict[str, Any]:
    """Pure: movement rows -> the ledger. An advance is also paid on its case's own factura, so a case's invoice payments count only for
    what exceeds its advance (consumed in date order; the same «larger of the two» as `venta.cobrado`)."""
    left = {r["case_id"]: r["amount"] for r in rows if r["src"] == "advance"}
    kept: list[dict[str, Any]] = []
    for r in sorted(rows, key=lambda r: (r["day"], r["id"])):
        if r["src"] == "invoice_payment" and r["case_id"] in left:
            used = min(left[r["case_id"]], r["amount"])
            left[r["case_id"]] -= used
            r = {**r, "amount": r["amount"] - used}
        if r["amount"] > 0 and r["day"] >= desde:
            kept.append(r)
    kept.sort(key=lambda r: (r["day"], r["src"] not in _IN))  # stable: IN before OUT on the same day
    saldo, items = saldo_inicial, []
    for r in kept:
        entra = r["amount"] if r["src"] in _IN else 0
        saldo += entra - (r["amount"] - entra)
        items.append({"date": r["day"].isoformat(), "kind": r["src"], "label": r["label"].rstrip(" ·"), "entra": entra, "sale": r["amount"] - entra, "saldo": saldo,
                      "link": {"kind": r["link_kind"], "id": r["link_id"]} if r["link_kind"] else None, "fecha_estimada": bool(r["estimated"])})
    return {"desde": desde.isoformat(), "saldo_inicial": saldo_inicial, "items": items, "saldo": saldo, "por_pagar": por_pagar, "falta": max(0, por_pagar - saldo)}


def read_caja(repo: Any, desde: date | None, saldo_inicial: int = 0) -> dict[str, Any]:
    """`GET /v2/workspace/finance/caja?desde=&saldo_inicial=`: `desde` defaults to the first of the current (Santiago) month."""
    desde = desde or repo._today().replace(day=1)
    movements, owed = repo._batch([(_MOVEMENTS_SQL, {"desde": desde}), (_POR_PAGAR_SQL, None)])
    # shortcut: SII «mercaderia» purchase documents are not rows here (the goods leave the caja through their supplier order; both would count twice),
    # upgrade when purchase documents are linked to orders via `crm.supplier_order_document`.
    return caja(movements, desde, saldo_inicial, int(owed[0]["por_pagar"]))
