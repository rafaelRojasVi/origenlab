"""«Calendario»: when each cobro and pago is expected, dated (owner request 2026-12-03).

`expected_movements` is the one pure rule (no database, no clock): from the open facturas, the won cases
with no factura yet and the unpaid supplier orders it returns dated movements, CLP with IVA. The
payment terms of a case (`crm.opportunity.payment_terms`; null = `factura_30`) say when the client pays:

* `factura_30` — everything 30 days after the factura;
* `anticipo_50_factura_30` — 50 % when the client's OC arrives (the day the case was won), 50 % 30 days
  after the factura;
* `anticipo_50_entrega` — 50 % at the OC, 50 % on delivery.

A won case with no factura yet has no factura date: it is assumed on the case's estimated delivery day,
else 30 days after the win, and every date derived from an assumption is `estimated`. A movement before
today is `overdue`. Supplier orders are paid up front: they leave on `ordered_on`.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from origenlab_api.v2.invoices.balance import INVOICE_BALANCE_SQL

HORIZON_DAYS = 120
PAYMENT_GAP_DAYS = 30
DEFAULT_DELIVERY_GAP_DAYS = 30

_INVOICES_SQL = f"""
with invoice_balance as ({INVOICE_BALANCE_SQL})
select i.id::text as invoice_id, i.folio, i.issued_on, i.client_name, b.balance, b.paid,
       o.id::text as case_id, o.payment_terms, o.expected_delivery_on,
       (o.closed_at at time zone 'America/Santiago')::date as won_on
  from crm.invoice i
  join invoice_balance b on b.invoice_id = i.id
  left join crm.opportunity o on o.id = i.opportunity_id
 where b.balance > 0
 order by i.issued_on
"""

# A won case with no factura: the won revision's total with IVA (CLP quotes only; the net is `tax_base`).
_WON_SQL = """
select o.id::text as case_id, o.title, org.name as org_name,
       (o.closed_at at time zone 'America/Santiago')::date as won_on,
       o.payment_terms, o.expected_delivery_on,
       round(qr.tax_base * (1 + qr.tax_rate)) as amount
  from crm.opportunity o
  join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
  left join crm.organization org on org.id = o.organization_id
 where o.stage = 'won' and qr.quote_currency = 'CLP' and qr.tax_base is not null
   and not exists (select 1 from crm.invoice inv where inv.opportunity_id = o.id and inv.doc_type in (33, 34))
"""

_ORDERS_SQL = """
select so.id::text as order_id, so.supplier_name, so.ordered_on, so.amount_clp, so.opportunity_id::text as case_id
  from crm.supplier_order so
 where so.paid_on is null and so.amount_clp is not null and so.amount_clp > 0
"""


def _move(when: date, amount: int, direction: str, kind: str, label: str, case_id: str | None,
          estimated: bool, today: date) -> dict[str, Any]:
    return {"date": when.isoformat(), "amount_clp": amount, "direction": direction, "kind": kind,
            "label": label, "case_id": case_id, "estimated": estimated, "overdue": when < today}


def expected_movements(
    today: date, invoices: list[dict[str, Any]], won: list[dict[str, Any]], orders: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The dated movements: those within `HORIZON_DAYS` of today and every overdue one, by date."""
    out: list[dict[str, Any]] = []
    for inv in invoices:
        balance = int(inv["balance"])
        label = f"{inv['client_name'] or 'Cliente'} · factura {inv['folio']}"
        terms = inv.get("payment_terms") or ""
        due = inv["issued_on"] + timedelta(days=PAYMENT_GAP_DAYS)
        if terms == "anticipo_50_entrega" and inv.get("expected_delivery_on"):
            due = inv["expected_delivery_on"]  # «contra entrega»: the rest is paid on delivery
        advance = terms.startswith("anticipo_50") and int(inv["paid"]) == 0
        if advance:
            half = balance // 2
            # The advance is owed from the day the OC arrived (the win), not from the factura.
            out.append(_move(inv.get("won_on") or inv["issued_on"], half, "entra", "anticipo", label,
                             inv["case_id"], False, today))
            balance -= half
        out.append(_move(due, balance, "entra", "saldo" if advance else "factura", label, inv["case_id"], False, today))
    for w in won:
        total, terms = int(w["amount"]), w["payment_terms"] or "factura_30"
        label = f"{w['org_name'] + ' · ' if w['org_name'] else ''}{w['title']}"
        delivery = w["expected_delivery_on"] or w["won_on"] + timedelta(days=DEFAULT_DELIVERY_GAP_DAYS)
        rest, rest_kind = total, "factura"
        if terms.startswith("anticipo_50"):
            half = total // 2
            out.append(_move(w["won_on"], half, "entra", "anticipo", label, w["case_id"], False, today))
            rest, rest_kind = total - half, "saldo"
        # The factura is assumed on the delivery day; the client pays PAYMENT_GAP_DAYS later, or on delivery.
        pay_on = delivery if terms == "anticipo_50_entrega" else delivery + timedelta(days=PAYMENT_GAP_DAYS)
        out.append(_move(pay_on, rest, "entra", rest_kind, label, w["case_id"], True, today))
    for o in orders:
        out.append(_move(o["ordered_on"], int(o["amount_clp"]), "sale", "pedido_proveedor",
                         f"{o['supplier_name']} · pedido a proveedor", o["case_id"], False, today))
    horizon = today + timedelta(days=HORIZON_DAYS)
    kept = [m for m in out if m["overdue"] or date.fromisoformat(m["date"]) <= horizon]
    return sorted(kept, key=lambda m: (m["date"], m["direction"], m["label"]))


def read_calendario(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/calendario`: the rows of the three sources, through `expected_movements`."""
    def rows(cur: Any) -> list[dict[str, Any]]:
        names = [d.name for d in cur.description]
        return [dict(zip(names, r, strict=True)) for r in cur.fetchall()]

    with repo._read() as cur:
        today = repo._today(cur)
        cur.execute(_INVOICES_SQL)
        invoices = rows(cur)
        cur.execute(_WON_SQL)
        won = rows(cur)
        cur.execute(_ORDERS_SQL)
        orders = rows(cur)
    return {"today": today.isoformat(), "horizon_days": HORIZON_DAYS,
            "movements": expected_movements(today, invoices, won, orders)}
