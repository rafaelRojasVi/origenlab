"""«Calendario»: when each cobro and pago is expected, dated (owner request 2026-12-03).

`expected_movements` is the one pure rule (no database, no clock): from the open facturas, the won cases
with no factura yet and the unpaid supplier orders it returns dated movements, CLP with IVA. An open
factura is always owed in full (one movement for its balance); the payment terms of a case split only
what has not been invoiced yet. The payment terms of a case (`crm.opportunity.payment_terms`; null = `DEFAULT_PAYMENT_TERMS`, the 50 % advance) say when the client pays:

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
from decimal import Decimal
from typing import Any

from origenlab_api.v2.case_commands import DEFAULT_PAYMENT_TERMS
from origenlab_api.v2.finance._util import _next_month, _r, _rows, business_day, order_owed_original, order_paid_clp, order_paid_on
from origenlab_api.v2.finance.iva import GIROS_QUERIES, IVA_QUERIES, giros_from, iva_due_on, iva_inputs, iva_inputs_from, iva_months, iva_paid_part, personales_from, read_giros
from origenlab_api.v2.finance.reads import HAS_COST_SQL
from origenlab_api.v2.finance.won_amount import estimate_factor, won_net_sql, won_total_sql
from origenlab_api.v2.invoices.balance import INVOICE_BALANCE_SQL
from origenlab_api.v2.quotes.economics import frozen_economics
from origenlab_api.v2.quotes.inputs import PARAMETERS_SQL, parameters_from

HORIZON_DAYS = 120
PAYMENT_GAP_DAYS = 30
DEFAULT_DELIVERY_GAP_DAYS = 30
#: shortcut: a won case older than this with no supplier order is assumed bought some other way, so no
#: cost is projected for it; upgrade when a real case is missed.
COST_LOOKBACK_DAYS = 60
PRONOSTICO_MONTHS = 4
IVA_RATE = Decimal("0.19")
#: Facturas may differ from the quote by a few pesos of rounding: less than this left to invoice is nothing.
INVOICE_TOLERANCE = 10

_INVOICES_SQL = f"""
with invoice_balance as ({INVOICE_BALANCE_SQL})
select i.id::text as invoice_id, i.version as invoice_version, i.folio, i.issued_on, i.client_name, b.balance, b.paid,
       o.id::text as case_id, o.payment_terms, o.expected_delivery_on,
       (o.closed_at at time zone 'America/Santiago')::date as won_on
  from crm.invoice i
  join invoice_balance b on b.invoice_id = i.id
  left join crm.opportunity o on o.id = i.opportunity_id
 where b.balance > 0
 order by i.issued_on
"""

# A won case with something still to invoice: the won total with IVA (`won_amount.py`: the OC's override, else the won
# revision's `tax_base`, CLP quotes only) minus what its documents already invoice (facturas and notas de débito add, notas de crédito
# subtract). `amount` is that remainder, `invoiced` what is already invoiced: a case with no factura has the
# whole total left, a 50 % advance factura leaves the other half, a case invoiced in full is not listed.
_WON_SQL = f"""
select o.id::text as case_id, o.title, org.name as org_name,
       (o.closed_at at time zone 'America/Santiago')::date as won_on,
       o.payment_terms, o.expected_delivery_on, o.advance_received_on, o.advance_received_clp, qr.tax_rate,
       {won_total_sql()} - coalesce(inv.invoiced, 0) as amount,
       coalesce(inv.invoiced, 0) as invoiced
  from crm.opportunity o
  join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
  left join crm.organization org on org.id = o.organization_id
  left join lateral (
    select sum(case i.doc_type when 61 then -i.total_amount else i.total_amount end) as invoiced
      from crm.invoice i where i.opportunity_id = o.id and i.doc_type in (33, 34, 56, 61)) inv on true
 where o.stage = 'won' and {won_net_sql()} is not null
   and {won_total_sql()} - coalesce(inv.invoiced, 0) > {INVOICE_TOLERANCE}
"""

_ORDERS_SQL = f"""
select so.id::text as order_id, so.version as order_version, so.assumed_pay_on, so.supplier_name, so.ordered_on, so.amount_clp - {order_paid_clp()} as amount_clp, {order_owed_original()} as amount_original, so.currency, so.opportunity_id::text as case_id
  from crm.supplier_order so
 where so.removed_at is null and so.amount_clp is not null and so.amount_clp > 0 and {order_paid_on()} is null
"""


# Client advances already in the bank («Anticipo recibido») of won sales not yet shared out: cash in hand that
# the line starts with, so recording a payment never makes Sebastián's figure worse.
# shortcut: only recorded advances count as cash; paid facturas do not (no sale is marked «repartida» yet and there is
# no bank balance). Replace with the bank balance once «Movimientos» reads the bank.
_EN_CUENTA_SQL = """
select o.id::text as case_id, o.title, org.name as org_name, o.advance_received_on, o.advance_received_clp
  from crm.opportunity o
  left join crm.organization org on org.id = o.organization_id
 where o.stage = 'won' and o.advance_received_clp is not null and o.distributed_on is null
"""


# Won cases whose supplier is not on record yet: no supplier order, no linked or allocated purchase document.
_COST_CASES_SQL = f"""
select o.id::text as id, o.title, org.name as org_name,
       (o.closed_at at time zone 'America/Santiago')::date as won_on,
       qr.id::text as revision_id, qr.quote_currency, qr.quote_fx_rate, qr.quote_fx_as_of, qr.quote_fx_source, qr.tax_rate, qr.expense_allocation_mode, qr.tax_base, o.won_net_override
  from crm.opportunity o
  join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
  left join crm.organization org on org.id = o.organization_id
 where o.stage = 'won' and (qr.quote_currency = 'CLP' or o.won_net_override is not null)  -- a USD quote has a sale only through its OC
   and (o.closed_at at time zone 'America/Santiago')::date >= %(since)s::date
   and not {HAS_COST_SQL}
"""
# The lines of those cases' revisions, read in the same round trip as the cases themselves.
_LINES_SQL = f"""
with cases as ({_COST_CASES_SQL})
select l.* from crm.quote_line l where l.quote_revision_id::text in (select revision_id from cases)
 order by l.quote_revision_id, l.line_no
"""


def _move(when: date, amount: int, direction: str, kind: str, label: str, case_id: str | None,
          estimated: bool, today: date) -> dict[str, Any]:
    return {"date": when.isoformat(), "amount_clp": amount, "direction": direction, "kind": kind,
            "label": label, "case_id": case_id, "estimated": estimated, "overdue": when < today}


def expected_movements(
    today: date, invoices: list[dict[str, Any]], won: list[dict[str, Any]], orders: list[dict[str, Any]],
    horizon_days: int = HORIZON_DAYS,
) -> list[dict[str, Any]]:
    """The dated movements: those within `horizon_days` of today and every overdue one, by date."""
    out: list[dict[str, Any]] = []
    for inv in invoices:
        # A factura is owed in full: the payment terms only split what has NOT been invoiced yet (a factura
        # that IS the 50 % advance once showed as receivable for half its amount).
        label = f"{inv['client_name'] or 'Cliente'} · factura {inv['folio']}"
        due = inv["issued_on"] + timedelta(days=PAYMENT_GAP_DAYS)
        if inv.get("payment_terms") == "anticipo_50_entrega" and inv.get("expected_delivery_on"):
            due = inv["expected_delivery_on"]  # «contra entrega»: the rest is paid on delivery
        out.append({**_move(due, int(inv["balance"]), "entra", "factura", label, inv["case_id"], False, today),
                    "invoice_id": inv.get("invoice_id"), "invoice_version": inv.get("invoice_version")})
    for w in won:
        total, terms = int(w["amount"]), w["payment_terms"] or DEFAULT_PAYMENT_TERMS
        label = f"{w['org_name'] + ' · ' if w['org_name'] else ''}{w['title']}"
        delivery = w["expected_delivery_on"] or w["won_on"] + timedelta(days=DEFAULT_DELIVERY_GAP_DAYS)
        rest, rest_kind = total, "factura"
        if w.get("invoiced"):
            # Something is already invoiced (the advance): only the remainder is left, all of it «saldo».
            rest_kind = "saldo" if terms.startswith("anticipo_50") else "factura"
            rest = max(total - int(w.get("advance_unused", 0)), 0)  # advance beyond the open facturas pays the remainder
        elif w.get("advance_received_clp"):
            # The advance is already in the bank: no «Anticipo 50 %» inflow, only what is left of the sale.
            rest, rest_kind = max(total - int(w["advance_received_clp"]), 0), "saldo"
        elif terms.startswith("anticipo_50"):
            half = total // 2
            out.append(_move(w["won_on"], half, "entra", "anticipo", f"{label} · anticipo del 50 %", w["case_id"], False, today))
            rest, rest_kind = total - half, "saldo"
        # The factura is assumed on the delivery day; the client pays PAYMENT_GAP_DAYS later, or on delivery.
        pay_on = business_day(delivery if terms == "anticipo_50_entrega" else delivery + timedelta(days=PAYMENT_GAP_DAYS))  # an assumed day is never a weekend or a holiday
        if rest > INVOICE_TOLERANCE:
            out.append(_move(pay_on, rest, "entra", rest_kind, f"{label} · saldo del 50 %" if rest_kind == "saldo" and terms.startswith("anticipo_50") and not w.get("invoiced") and not w.get("advance_received_clp") else label, w["case_id"], True, today))
    for o in orders:
        foreign = o.get("currency", "CLP") != "CLP"  # the peso amount of a foreign order is an estimate at some day's rate
        assumed = o.get("assumed_pay_on")  # a person's assumed pay day (`set-assumed-pay-on`) replaces the day the order was placed
        m = _move(assumed or o["ordered_on"], int(o["amount_clp"]), "sale", "pedido_proveedor",
                  f"{o['supplier_name']} · pedido a proveedor", o["case_id"], False, today)
        m = {**m, "order_id": o.get("order_id"), "order_version": o.get("order_version"), "assumed_pay_on": assumed.isoformat() if assumed else None}
        out.append({**m, "estimado": True, "original": {"amount": float(o["amount_original"]), "currency": o["currency"]}} if foreign else m)
    horizon = today + timedelta(days=horizon_days)
    kept = [m for m in out if m["overdue"] or date.fromisoformat(m["date"]) <= horizon]
    return sorted(kept, key=lambda m: (m["date"], m["direction"], m["label"]))


def estimated_costs(today: date, cases: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """`costo_estimado` movements for won cases with no supplier on record, and how many were skipped.

    A case needs `coverage == "full"` (a cost on every quote line) or it is skipped and counted. Each
    movement carries `iva_credit`: the IVA of the import costs, which the F29 may deduct.
    """
    out: list[dict[str, Any]] = []
    skipped = 0
    for c in cases:
        if c["coverage"] != "full":
            skipped += 1
            continue
        iva = _r(Decimal(c["import_costs"]) * IVA_RATE)
        amount = int(c["product_cost"]) + int(c["import_costs"]) + iva  # IVA on the import costs only
        if amount <= 0:
            continue
        label = f"{c['org_name'] + ' · ' if c['org_name'] else ''}{c['title']} · pedido a proveedor por registrar"
        m = _move(c["won_on"], amount, "sale", "costo_estimado", label, c["case_id"], True, today)
        out.append({**m, "iva_credit": iva})
    return out, skipped


def _month(d: date) -> date:
    return d.replace(day=1)


def iva_movements(
    today: date, iva_rows: list[dict[str, Any]], won: list[dict[str, Any]], costs: list[dict[str, Any]],
    paid_months: set[date], horizon_days: int,
    giros: list[dict[str, Any]] | None = None, giro_cutoff: date | None = None,
) -> list[dict[str, Any]]:
    """Each month's IVA to the SII, due on the 20th of the next month; a month marked paid is not repeated.

    Past months: what `iva_months` computed (a real figure). This month and the next ones: this month's
    documents plus the projection. shortcut: the projection is the débito of the won cases not yet
    invoiced (in the month of their assumed delivery) minus the IVA of the estimated import costs (in the
    month they were won); real supplier orders and open facturas add nothing, because their IVA is already
    in the documents or unknown. Upgrade when the purchase register lags the orders.

    Giros (the SII's real bills, `read_giros`): each giro vigente is a movement on its real due date and
    balance, with its `folio`. The SII is the truth for the past, so no estimate is produced for any period
    up to `giro_cutoff` (the newest period a giro was ever read for); later periods keep theirs. With no
    giros and no cutoff the result is exactly the estimate.
    """
    current = _month(today)
    debit: dict[date, int] = {}
    credit: dict[date, int] = {}
    for w in won:
        delivery = w["expected_delivery_on"] or w["won_on"] + timedelta(days=DEFAULT_DELIVERY_GAP_DAYS)
        month = max(_month(delivery), current)
        rate = Decimal(str(w["tax_rate"])) if w.get("tax_rate") is not None else IVA_RATE  # 0 for an exempt quote
        debit[month] = debit.get(month, 0) + _r(Decimal(int(w["amount"])) * rate / (1 + rate))
    for c in costs:
        month = max(_month(date.fromisoformat(c["date"])), current)
        credit[month] = credit.get(month, 0) + c["iva_credit"]
    out: list[dict[str, Any]] = [
        {**_move(g["due_on"], int(g.get("tgr_total_clp") or g["balance"]), "sale", "iva",
                 f"Giro SII folio {g['folio']} · período {g['period'].strftime('%Y-%m')}", None, False, today),
         "folio": g["folio"], "tgr_read_on": g.get("tgr_read_on").isoformat() if g.get("tgr_total_clp") and g.get("tgr_read_on") else None} for g in giros or []]  # a convenio typed by hand does not change the SII's saldo: every giro vigente is owed
    carry = 0
    for row in iva_rows:
        month = date.fromisoformat(row["period"] + "-01")
        if month < current:
            amount, estimated = row["to_pay"] - iva_paid_part(row.get("recorded")), False  # a part-payment came off, net of the PPM it carries
        elif month == current:
            net = row["vat_debit"] + debit.get(month, 0) - row["vat_credit"] - credit.get(month, 0) - row["carried_credit"]
            amount, estimated, carry = max(0, net), True, max(0, -net)
        else:
            continue
        if giro_cutoff is not None and month <= giro_cutoff:
            continue
        # A month with sales and no IVA to pay still has its F29: it carries the PPM. shortcut: the row shows $0, not the
        # PPM (the calendar's IVA rows never carried it); upgrade when the owners want the PPM as a dated amount.
        if row["status"] != "pagado" and (amount > 0 or (row["status"] == "a_favor" and row["vat_debit"] > 0)):
            label = f"IVA al SII · período {row['period']}" if amount > 0 else f"F29 · período {row['period']} · sin IVA a pagar, lleva el PPM"
            n = row.get("personales") or 0
            if n:
                label += f" · antes: «No incluir» en {n} compra{'s' if n > 1 else ''} personal{'es' if n > 1 else ''}"
            out.append({**_move(date.fromisoformat(row["due_on"]), max(0, amount), "sale", "iva", label, None, estimated, today), "period": row["period"]})
    last = _month(today + timedelta(days=horizon_days))
    month = _next_month(current)
    while month <= last:
        net = debit.get(month, 0) - credit.get(month, 0) - carry
        carry = max(0, -net)
        if month not in paid_months and net > 0 and not (giro_cutoff is not None and month <= giro_cutoff):
            out.append({**_move(iva_due_on(month), net, "sale", "iva", f"IVA al SII · período {month.strftime('%Y-%m')}", None, True, today), "period": month.strftime("%Y-%m")})
        month = _next_month(month)
    return out


def totals(movements: list[dict[str, Any]]) -> dict[str, int]:
    """The window's sums, overdue included: what comes in, what goes out, of which overdue, and the IVA."""
    def s(keep: Any) -> int:
        return sum(m["amount_clp"] for m in movements if keep(m))

    return {"entra": s(lambda m: m["direction"] == "entra"), "sale": s(lambda m: m["direction"] == "sale"),
            "entra_atrasado": s(lambda m: m["direction"] == "entra" and m["overdue"]),
            "sale_atrasado": s(lambda m: m["direction"] == "sale" and m["overdue"]),
            "iva": s(lambda m: m["kind"] == "iva")}


def pronostico(today: date, movements: list[dict[str, Any]]) -> dict[str, Any]:
    """This month and the next three, with the running balance from 0 and the capital Sebastián must put up.

    Overdue movements count in the current month, on today. The balance is the whole cash line (IVA
    included); within a day the money that comes in is counted before what goes out. The capital is the
    deepest point below 0, needed from the first day the balance goes below 0; «le vuelve» is the first
    day after the low point that the balance is back to 0 or more.
    """
    current = _month(today)
    months = [current]
    for _ in range(PRONOSTICO_MONTHS - 1):
        months.append(_next_month(months[-1]))
    rows = {m: {"month": m.strftime("%Y-%m"), "entra": 0, "sale_proveedores": 0, "iva": 0, "saldo": 0,
                "acumulado": 0, "capital": 0} for m in months}
    events = sorted(
        ((max(date.fromisoformat(m["date"]), today), m["direction"] != "entra", m) for m in movements),
        key=lambda e: (e[0], e[1]))
    balance = low = 0
    first_negative: date | None = None
    low_on: date | None = None
    after_low: list[tuple[date, int]] = []
    for when, _, m in events:
        month = _month(when)
        if month not in rows:
            continue
        row = rows[month]
        sign = 1 if m["direction"] == "entra" else -1
        key = "entra" if sign > 0 else "iva" if m["kind"] == "iva" else "sale_proveedores"
        row[key] += m["amount_clp"]
        balance += sign * m["amount_clp"]
        row["saldo"] += sign * m["amount_clp"]
        row["acumulado"] = balance
        row["capital"] = max(row["capital"], -balance)
        if balance < 0 and first_negative is None:
            first_negative = when
        if balance < low:
            low, low_on, after_low = balance, when, []
        else:
            after_low.append((when, balance))
    # A month with no movement keeps the balance of the one before.
    carry = 0
    for m in months:
        if rows[m]["entra"] == rows[m]["sale_proveedores"] == rows[m]["iva"] == 0:
            rows[m]["acumulado"] = carry
        carry = rows[m]["acumulado"]
    recovers_on = next((d for d, b in after_low if b >= 0), None) if low_on else None
    return {
        "today": today.isoformat(), "months": list(rows.values()),
        "capital": {"amount": -low, "needed_by": first_negative and first_negative.isoformat(),
                    "low_on": low_on and low_on.isoformat(), "recovers_on": recovers_on and recovers_on.isoformat()},
    }


def load_queries(today: date) -> list[tuple[str, Any]]:
    """The statements of `load_from`: all known up front, so a caller may batch them with others."""
    since = {"since": today - timedelta(days=COST_LOOKBACK_DAYS)}
    return [(_INVOICES_SQL, None), (_WON_SQL, None), (_ORDERS_SQL, None), (_EN_CUENTA_SQL, None), (_COST_CASES_SQL, since),
            (_LINES_SQL, since), (PARAMETERS_SQL, None), *IVA_QUERIES, *GIROS_QUERIES]


def load_from(today: date, results: list[list[dict[str, Any]]]) -> dict[str, Any]:
    """The calendar's inputs over the results of `load_queries`."""
    (invoices, won, orders, en_cuenta, cases, line_rows, param_rows, *iva_giros) = results
    data: dict[str, Any] = {"invoices": invoices, "won": won, "orders": orders, "en_cuenta": en_cuenta, "param_rows": param_rows}
    lines: dict[str, list[dict[str, Any]]] = {}
    for r in line_rows:
        lines.setdefault(str(r["quote_revision_id"]), []).append(r)
    params = parameters_from([tuple(r.values()) for r in param_rows])
    data["cost_cases"] = []
    for c in cases:
        e = frozen_economics(c, lines.get(c["revision_id"], []), params) if (
            c["tax_rate"] is not None and c["expense_allocation_mode"] is not None) else None
        # The estimate is per the quoted quantity: an OC that sold more scales it (`won_amount.py`).
        k = estimate_factor(c["won_net_override"], c["tax_base"] if c["quote_currency"] == "CLP" else None)
        data["cost_cases"].append({
            "case_id": c["id"], "title": c["title"], "org_name": c["org_name"], "won_on": c["won_on"],
            "coverage": e["cost_coverage"]["state"] if e else "none",
            "product_cost": _r(e["product_cost_clp"] * k) if e else 0,
            "import_costs": _r(e["import_costs_clp"] * k) if e else 0})
    debit, credit, periods = iva_inputs_from(*iva_giros[:3])
    data["iva_rows"] = iva_months(today, debit, credit, periods, from_year=today.year - 1, personales=personales_from(iva_giros[1]))
    data["paid_months"] = {m for m, p in periods.items() if p.get("paid_on")}
    data["giros"], data["giro_cutoff"] = giros_from(*iva_giros[3:])
    return data


def _load(repo: Any) -> tuple[date, dict[str, Any]]:
    today = repo._today()
    return today, load_from(today, repo._batch(load_queries(today)))


def en_cuenta_movements(today: date, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Each recorded advance of a sale not yet shared out, as money already in the account today."""
    return [_move(today, int(r["advance_received_clp"]), "entra", "en_cuenta",
                  f"{r['org_name'] + ' · ' if r['org_name'] else ''}{r['title']} · anticipo recibido el "
                  f"{r['advance_received_on'].strftime('%d/%m')}", r["case_id"], False, today)
            for r in rows if int(r["advance_received_clp"]) > 0]


def _net_of_advances(invoices: list[dict[str, Any]], en_cuenta: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    left = {r["case_id"]: int(r["advance_received_clp"]) for r in en_cuenta}  # the advance is its own money: the payments of the facturas are other money
    out = []
    for inv in invoices:
        take = min(left.get(inv["case_id"], 0), int(inv["balance"]))
        if inv["case_id"] in left:
            left[inv["case_id"]] -= take
        if int(inv["balance"]) - take > 0:
            out.append({**inv, "balance": int(inv["balance"]) - take})
    return out, left


def net_of_advances(invoices: list[dict[str, Any]], en_cuenta: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The open facturas less the advance of their own case that is already in the account (`en_cuenta` counts it as cash).

    The whole advance is taken off (a payment recorded on a factura is other money, `venta.cobrado`), oldest factura first; a
    factura left with nothing to collect is dropped. Without this, what the client already paid counts again as still to come.
    What the facturas did not use comes off the not-yet-invoiced remainder (`advance_unused` on the won row)."""
    return _net_of_advances(invoices, en_cuenta)[0]


def all_movements(today: date, data: dict[str, Any], horizon_days: int) -> tuple[list[dict[str, Any]], int]:
    """The three sources plus the estimated costs and the IVA, by date, and the cases skipped for no full cost."""
    en_cuenta = data.get("en_cuenta", [])
    invoices, unused = _net_of_advances(data["invoices"], en_cuenta)
    won = [{**w, "advance_unused": unused.get(w["case_id"], 0)} for w in data["won"]]
    base = expected_movements(today, invoices, won, data["orders"], horizon_days)
    base += en_cuenta_movements(today, en_cuenta)
    costs, skipped = estimated_costs(today, data["cost_cases"])
    iva = iva_movements(today, data["iva_rows"], data["won"], costs, data["paid_months"], horizon_days,
                        data["giros"], data["giro_cutoff"])
    horizon = today + timedelta(days=horizon_days)
    extra = [{k: v for k, v in m.items() if k != "iva_credit"} for m in [*costs, *iva]
             if m["overdue"] or date.fromisoformat(m["date"]) <= horizon]
    return sorted([*base, *extra], key=lambda m: (m["date"], m["direction"], m["label"])), skipped


def read_calendario(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/calendario`: the sources through `all_movements`, with the window's totals."""
    return calendario_report(*_load(repo))


def calendario_report(today: date, data: dict[str, Any]) -> dict[str, Any]:
    """`read_calendario` over `load_from`'s inputs."""
    moves, skipped = all_movements(today, data, HORIZON_DAYS)
    return {"today": today.isoformat(), "horizon_days": HORIZON_DAYS, "movements": moves, "totals": totals(moves),
            # The month rows of «Pronóstico» (overdue counted on today): the month header reads the same numbers.
            "months": pronostico(today, moves)["months"], "costs_without_coverage": skipped}


def read_pronostico(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/pronostico`: four months of entra / sale / IVA and Sebastián's capital."""
    today, data = _load(repo)
    end = _month(today)
    for _ in range(PRONOSTICO_MONTHS):
        end = _next_month(end)
    moves, skipped = all_movements(today, data, (end - today).days)
    return {**pronostico(today, moves), "costs_without_coverage": skipped}
