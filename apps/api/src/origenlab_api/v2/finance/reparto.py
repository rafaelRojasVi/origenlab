"""«Reparto del mes»: what the month's cobros leave to share, on a cash basis (owner request 2026-12-04).

`reparto` is the one pure rule (no database, no clock); `read_reparto` is the thin loader. The per-sale
formulas are NOT here: each sale's `ficha` (`venta.py`) gives its capital, IVA, reserva and ganancia, and a
payment received in the month counts its share of the sale (payment / sale total with IVA) of each.

* entró = client payments received in the month (`crm.invoice_payment.paid_on`, not removed) and, for a ceded factura, what the factor
  paid. A factura only marked paid (`paid_on`, no payment row) is NOT collected: the same «cobrado» as Facturas (K4);
* a payment whose factura has no case, or whose ficha cannot be computed, is listed «sin ficha»: shown, not split;
* ganancia de lo cobrado = sum of the shares of ganancia; capital = shares of the cost with IVA (to Sebastián);
* gastos del mes = `crm.expense` (not removed) of the month. paid_by NULL (nobody chose) reduces the profit and is nobody's money (a warning counts them); paid_by a
  partner (Sebastián or Tatiana; there is no «empresa» payer) is reimbursed to that partner first: it reduces the profit and is
  added to his / her amount;
* the rent (category `arriendo`) counts only the company's part: × `arriendo_pct_empresa` of the latest
  `crm.partner_rule` (0 means none of the rent counts; no rule on file counts all of it). The rest stays personal;
* a repartir = ganancia − gastos counted (negative is shown as is, with a warning);
* Sebastián = capital + split_pct × a repartir (+ his reimbursements); Tatiana = the rest of a repartir
  (+ her reimbursements). `split_pct` is Sebastián's share, as in the ficha.

shortcuts: a payment is prorated over the sale total even when the factura is partial or has notas de
crédito; upgrade when a real case needs it. Fichas are loaded one case at a time.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from origenlab_api.v2.finance._util import _r, _rows
from origenlab_api.v2.finance.venta import DEFAULT_SPLIT, _es, _load, cobrado

_EARLIER_SQL = """
select case_id, sum(amount)::bigint as amount from (
  select i.opportunity_id::text as case_id, p.amount from crm.invoice_payment p join crm.invoice i on i.id = p.invoice_id
   where p.removed_at is null and i.doc_type in (33, 34) and p.paid_on < %(start)s::date
     and not exists (select 1 from crm.invoice_cession c where c.invoice_id = i.id and c.removed_at is null)
  union all
  select i.opportunity_id::text, y.amount_received from crm.invoice_cession_payout y join crm.invoice_cession c on c.id = y.cession_id
    join crm.invoice i on i.id = c.invoice_id where y.removed_at is null and c.removed_at is null and y.paid_on < %(start)s::date) x
 where case_id is not null group by case_id
"""
_PAYMENTS_SQL = """
select i.opportunity_id::text as case_id, i.id::text as invoice_id, i.folio, p.paid_on, p.amount::bigint as amount
  from crm.invoice_payment p join crm.invoice i on i.id = p.invoice_id
 where p.removed_at is null and i.doc_type in (33, 34) and p.paid_on >= %(start)s::date and p.paid_on < %(end)s::date
  and not exists (select 1 from crm.invoice_cession c where c.invoice_id = i.id and c.removed_at is null)
union all
select i.opportunity_id::text, i.id::text, i.folio, y.paid_on, y.amount_received::bigint
  from crm.invoice_cession_payout y join crm.invoice_cession c on c.id = y.cession_id join crm.invoice i on i.id = c.invoice_id
 where y.removed_at is null and c.removed_at is null and y.paid_on >= %(start)s::date and y.paid_on < %(end)s::date
 order by 4, 3
"""
# A company expense costs its neto + exento + the IVA it cannot recover, never the recoverable IVA. A row read from the SII before
# 2026-12-14 stored its total with that IVA: while its purchase document is on record, the cost is computed from the document.
_COST_SQL = """
select e.category, coalesce(d.cost, e.amount_clp)::bigint as amount_clp, e.paid_by, e.month
  from crm.expense e
  left join lateral (select sum((case when x.doc_type = 61 then -1 else 1 end) * (x.total_amount - x.vat_recoverable)) as cost
                       from crm.purchase_document x where x.expense_id = e.id) d on e.source = 'sii_purchase'
 where e.removed_at is null"""
_ADVANCE_CASES_SQL = "select id::text as case_id from crm.opportunity where stage = 'won' and advance_received_clp > 0"
_EXPENSES_SQL = _COST_SQL + " and e.month = %(start)s::date"
# «todo» counts from the day the partners' agreement starts (the first `crm.partner_rule`); with no rule, from the beginning.
_TODO_START = "coalesce((select min(valid_from) from crm.partner_rule), date '2000-01-01')"
_START_SQL = "select min(valid_from) as start from crm.partner_rule"
_ALL_EXPENSES_SQL = _COST_SQL + f" and e.month >= date_trunc('month', {_TODO_START})"
_RANGE_EXPENSES_SQL = _COST_SQL + " and e.month >= %(start)s::date and e.month < %(end)s::date"
# How the month's cash (payments received in it) relates to «Facturas de venta» (cobrado of the invoices ISSUED in it): the same payments cut two ways.
_FACTURAS_SQL = """
select coalesce(sum(p.amount) filter (where p.paid_on >= %(start)s::date and p.paid_on < %(end)s::date
                                         and i.issued_on >= %(start)s::date and i.issued_on < %(end)s::date), 0)::bigint as same_month,
       coalesce(sum(p.amount) filter (where p.paid_on >= %(start)s::date and p.paid_on < %(end)s::date
                                         and not (i.issued_on >= %(start)s::date and i.issued_on < %(end)s::date)), 0)::bigint as earlier_invoices,
       coalesce(sum(p.amount) filter (where not (p.paid_on >= %(start)s::date and p.paid_on < %(end)s::date)
                                         and i.issued_on >= %(start)s::date and i.issued_on < %(end)s::date), 0)::bigint as paid_in_other_months
  from crm.invoice_payment p join crm.invoice i on i.id = p.invoice_id
 where p.removed_at is null and i.doc_type in (33, 34)
   and not exists (select 1 from crm.invoice_cession c where c.invoice_id = i.id and c.removed_at is null)
"""
# The rule in force at the month's end, but never one that has not started yet (`valid_from` in the future).
_RULE_SQL = ("select arriendo_pct_empresa, split_pct from crm.partner_rule "
             "where valid_from <= least(%(end)s::date - 1, (now() at time zone 'America/Santiago')::date) order by valid_from desc limit 1")
_MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]


def month_bounds(month: str) -> tuple[date, date]:
    start = date.fromisoformat(f"{month}-01")
    return start, date(start.year + (start.month == 12), start.month % 12 + 1, 1)


def _collectable(f: dict[str, Any]) -> int:
    """The cash a sale can collect: its total less the discount a factoring company kept (that money never arrives; it is already a cost)."""
    return f["sale"]["total"] - f.get("factoring_clp", 0)


def reparto(month: str, payments: list[dict[str, Any]], fichas: dict[str, dict[str, Any]],
            expenses: list[dict[str, Any]], rule: dict[str, Any] | None, earlier: dict[str, int] | None = None) -> dict[str, Any]:
    """The month's reparto from plain inputs (see the module docstring); every amount is whole CLP."""
    warnings: list[str] = []
    pct = Decimal(rule["split_pct"]) if rule else DEFAULT_SPLIT
    rent_pct = Decimal(rule["arriendo_pct_empresa"]) if rule and rule["arriendo_pct_empresa"] is not None else Decimal(1)  # 0 means none of the rent
    entro = iva = capital = reserva = ganancia = Decimal(0)
    ventas: dict[str, dict[str, Any]] = {}
    sin_ficha: list[dict[str, Any]] = []
    taken: dict[str, Decimal] = {}  # the share of each sale already split: earlier months' payments first
    for case_id, paid in (earlier or {}).items():
        f = fichas.get(case_id)
        if f is not None and f["sale"] is not None and _collectable(f):
            taken[case_id] = Decimal(paid) / _collectable(f)
    for p in payments:
        amount = int(p["amount"])
        entro += amount
        f = fichas.get(p["case_id"]) if p["case_id"] else None
        if not p["case_id"]:
            reason = "la factura no está ligada a un caso"
        elif f is None:
            reason = "el caso no está ganado"
        elif f["sale"] is None or f["ganancia_real"] is None:
            reason = "la venta no tiene ficha calculable: " + "; ".join(f["warnings"][:1])
        else:
            reason = None
        if reason:
            sin_ficha.append({"folio": p["folio"], "case_id": p["case_id"], "paid_on": p["paid_on"].isoformat(), "amount": amount, "reason": reason,
                              "title": p.get("title"), "org_name": p.get("org_name")})
            continue
        # The payments of one sale (earlier months included) count it once in all; a sale of 0 has nothing to split.
        total = _collectable(f)
        want = Decimal(amount) / total if total else Decimal(0)
        share = max(Decimal(0), min(want, 1 - taken.get(p["case_id"], 0)))
        taken[p["case_id"]] = taken.get(p["case_id"], 0) + share
        if total and want > share:
            warnings.append(f"«{f['title']}»: se cobró ${_es(_r((want - share) * total))} más que la venta; ese exceso no se reparte")
        part = {"iva": (f["iva_a_pagar_venta"] or 0) * share, "capital": (f["cost"]["total"] - f.get("factoring_clp", 0)) * share,
                "reserva": f["renta"]["reserva"] * share, "ganancia": f["ganancia_real"] * share}
        iva += part["iva"]; capital += part["capital"]; reserva += part["reserva"]; ganancia += part["ganancia"]
        v = ventas.setdefault(p["case_id"], {"case_id": p["case_id"], "title": f["title"], "org_name": f["org_name"],
                                             "cost_kind": f["cost"]["kind"], "compra_clp": int(f["cost"]["total"] - f.get("factoring_clp", 0)),
                                             "estimado_clp": sum(x["total"] for x in f["cost"]["lines"] if x.get("kind") in ("est_producto", "est_import")), "entro": 0, "ganancia": Decimal(0), "capital": Decimal(0), "reserva": Decimal(0)})
        v["entro"] += amount
        v["ganancia"] += part["ganancia"]
        v["capital"] += part["capital"]
        v["reserva"] += part["reserva"]
        if f["cost"]["kind"] == "estimado":
            warnings.append(f"«{f['title']}»: costo estimado, no real")
        if f["renta"]["rate"] is None:
            warnings.append(f"«{f['title']}»: sin tasa PPM, la reserva de renta es 0")
    warnings = list(dict.fromkeys(warnings))
    if sin_ficha:
        warnings.append(f"{len(sin_ficha)} cobro(s) sin ficha: se muestran pero no se reparten")

    gastos = reembolso_a = reembolso_b = sin_pagador = 0
    gastos_total = 0
    for e in expenses:
        amount = int(e["amount_clp"])
        gastos_total += amount
        counted = _r(Decimal(amount) * rent_pct) if e["category"] == "arriendo" else amount
        gastos += counted
        if e["paid_by"] == "partner_a":
            reembolso_a += counted
        elif e["paid_by"] == "partner_b":
            reembolso_b += counted
        else:
            sin_pagador += 1
    first_sale = min((p["paid_on"] for p in payments), default=None) if month == "todo" else None
    before = [e for e in expenses if first_sale is not None and e.get("month") and e["month"] < first_sale.replace(day=1)]
    antes = {"first_sale_month": first_sale.strftime("%Y-%m") if first_sale else None, "count": len(before),
             "total": sum(int(e["amount_clp"]) for e in before)}
    if before:
        warnings.append(f"{len(before)} gasto(s) por ${_es(antes['total'])} son anteriores a la primera venta cobrada ({antes['first_sale_month']}): "
                        "restan de la ganancia de todo el periodo")
    if sin_pagador:
        warnings.append(f"{sin_pagador} gasto(s) sin «pagó con»: restan de la ganancia, no se reembolsan a nadie")
    a_repartir = _r(ganancia) - gastos
    if a_repartir < 0:
        warnings.append("el mes no alcanza a cubrir los gastos")
    ventas_out = [{k: x for k, x in {**v, "ganancia": _r(v["ganancia"]), "capital": _r(v["capital"]),
                                      "sebastian": _r(v["capital"]) + _r((v["ganancia"] + v["reserva"]) * pct)}.items() if k != "reserva"}
                  for v in ventas.values()]
    mitad_seba = _r(Decimal(a_repartir) * pct)
    capital_r = _r(capital)
    return {
        "month": month, "entro": int(entro), "iva": _r(iva), "capital": capital_r, "reserva": _r(reserva),
        "ganancia": _r(ganancia), "gastos": gastos, "gastos_registrados": gastos_total, "a_repartir": a_repartir,
        "split_pct": float(pct),
        "sebastian": {"capital": capital_r, "mitad": mitad_seba, "reembolso": reembolso_b,
                      "total": capital_r + mitad_seba + reembolso_b},
        "tatiana": {"mitad": a_repartir - mitad_seba, "reembolso": reembolso_a, "total": a_repartir - mitad_seba + reembolso_a},
        # What the sale returns to Sebastián before the month's expenses: his capital plus his share of its ganancia.
        # Same basis as the headline (before the PPM reserve), so the cases add up to it.
        "ventas": ventas_out,
        # Before the company's expenses and the PPM reserve (the reserva is a per-sale cost in the ficha): capital + his share of ganancia + reserva.
        # shortcut: the headline is the sum of the cases' rounded figures (differs from rounding the total by a few pesos), so both agree.
        "sebastian_antes": sum(v["sebastian"] for v in ventas_out),
        "sin_ficha": sin_ficha, "warnings": warnings, "gastos_antes_de_la_primera_venta": antes,
    }


def advance_payments(fichas: dict[str, dict[str, Any]], payments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A received advance is money in the account, part of the sale: for each sale whose advance is above what its payments
    already show, one more «anticipo» payment of the difference, dated the day it arrived. `venta.cobrado` is the one rule
    (the larger of the two, never the sum), the same figure the ficha / «Ventas» reports."""
    paid: dict[str, int] = {}
    for p in payments:
        if p["case_id"]:
            paid[p["case_id"]] = paid.get(p["case_id"], 0) + int(p["amount"])
    out = []
    for case_id, f in fichas.items():
        if f["advance_received"] is None or f["sale"] is None:
            continue
        extra = cobrado(paid.get(case_id, 0), int(f["advance_received"]["clp"])) - paid.get(case_id, 0)
        if extra > 0:
            out.append({"case_id": case_id, "invoice_id": None, "folio": "anticipo", "paid_on": date.fromisoformat(f["advance_received"]["on"]),
                        "amount": extra, "title": f.get("title"), "org_name": f.get("org_name")})
    return out


def _compute(repo: Any, month: str, start: date, end: date, expenses_query: tuple[str, Any], with_advances: bool = False,
             with_facturas: bool = False, extra: list[tuple[str, Any]] | None = None) -> tuple[dict[str, Any], list[list[dict[str, Any]]]]:
    """The reparto and the rows of `extra`: queries of the caller that need none of this read's results, sent in this read's first batch.

    Two round trips, in `one_connection`: the batch (with the `begin` and `extra`), then the fichas of the cases it found (with the `rollback`)."""
    extra = extra or []
    todo = month == "todo"
    # In the same batch: the start day is read inside each query and, for the advances (dated in Python), once more as a row.
    at = (lambda sql: sql.replace("%(start)s::date", _TODO_START)) if todo else (lambda sql: sql)
    payments, expenses, rule_rows, earlier, advance_rows, facturas, *extra_rows = repo._batch([
        (at(_PAYMENTS_SQL), {"start": start, "end": end}), expenses_query, (_RULE_SQL, {"end": end}), (at(_EARLIER_SQL), {"start": start}),
        (_ADVANCE_CASES_SQL, None), (at(_FACTURAS_SQL), {"start": start, "end": end}), *([(_START_SQL, None)] if todo else []), *extra], last=False)
    desde = extra_rows.pop(0)[0]["start"] if todo else None
    rule = rule_rows[0] if rule_rows else None
    ids = sorted({p["case_id"] for p in payments if p["case_id"]} | ({r["case_id"] for r in advance_rows} if with_advances else set()))
    # One load for every case paid in the period (not one per case): `_load` is one batch.
    fichas = {f["case_id"]: f for f in _load(repo, None, False, only=ids)[1]} if ids else {}
    if with_advances:  # only the total: an advance has no payment month, and a month's cash is what its payments say
        payments = [*payments, *(a for a in advance_payments({k: f for k, f in fichas.items() if k in {r["case_id"] for r in advance_rows}}, [*payments, *earlier])
                                 if desde is None or a["paid_on"] >= desde)]  # `earlier`: an advance is compared with ALL the case's payments
    out = reparto(month, payments, fichas, expenses, rule, {r["case_id"]: int(r["amount"]) for r in earlier})
    if todo:  # the first rule's day, or None while there is no rule: «Mi plata» counts its transfers from it too
        out["desde"] = desde.isoformat() if desde else None
    if with_facturas:
        f = facturas[0]
        # entro (cash of the month) = same_month + earlier_invoices; Facturas' cobrado of the month's invoices = same_month + paid_in_other_months
        out["facturas"] = {"pagos_de_facturas_del_mes": int(f["same_month"]), "pagos_de_facturas_de_otros_meses": int(f["earlier_invoices"]),
                           "facturas_del_mes_pagadas_en_otro_mes": int(f["paid_in_other_months"]),
                           "cobrado_en_facturas_del_mes": int(f["same_month"]) + int(f["paid_in_other_months"]),
                           "nota": "Reparto cuenta la plata que entró en el mes (por fecha de pago); Facturas cuenta lo cobrado de las facturas emitidas en el mes."}
    return out, extra_rows


def period_args(period: str) -> tuple[date, date, tuple[str, Any]]:
    """`start`, `end` and the expenses query of one month or one whole year (`YYYY-MM` or `YYYY`)."""
    start = date.fromisoformat(period + "-01" if len(period) == 7 else period + "-01-01")
    end = month_bounds(period)[1] if len(period) == 7 else date(start.year + 1, 1, 1)
    return start, end, (_RANGE_EXPENSES_SQL, {"start": start, "end": end})


def total_args(today: date) -> tuple[date, date, tuple[str, Any]]:
    """The same for everything collected and spent so far."""
    return date(2000, 1, 1), today + timedelta(days=1), (_ALL_EXPENSES_SQL, None)


def proven_rows(gastos_loaded: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """The Gastos rows over the results of `gastos.LOAD_QUERIES`: what `with_proven_basis` reads the proof of payment from."""
    from origenlab_api.v2.finance.gastos import build_gastos_and_compras  # gastos imports mi_plata imports this module

    return build_gastos_and_compras(tuple(gastos_loaded), None, "gastos")[0]["rows"]


def with_proven_basis(repart: dict[str, Any], gastos_rows: list[dict[str, Any]]) -> dict[str, Any]:
    from origenlab_api.v2.finance.mi_plata import with_proven_basis as _w  # mi_plata imports this module
    return _w(repart, gastos_rows)


def read_reparto(repo: Any, month: str | None) -> dict[str, Any]:
    """`GET /v2/workspace/finance/reparto?month=YYYY-MM` (default: the current Santiago month)."""
    from origenlab_api.v2.finance.gastos import LOAD_QUERIES  # gastos imports mi_plata imports this module

    month = month or repo._today().isoformat()[:7]
    start, end = month_bounds(month)
    with repo.one_connection():
        out, gastos = _compute(repo, month, start, end, (_EXPENSES_SQL, {"start": start}), with_facturas=True, extra=LOAD_QUERIES)
    return with_proven_basis(out, proven_rows(gastos))


def reparto_period(repo: Any, period: str) -> dict[str, Any]:
    """The same rule over one month or one whole year (`YYYY-MM` or `YYYY`), cash basis: advances without a payment month are not in it."""
    from origenlab_api.v2.finance.gastos import LOAD_QUERIES  # gastos imports mi_plata imports this module

    start, end, expenses = period_args(period)
    with repo.one_connection():
        out, gastos = _compute(repo, period, start, end, expenses, with_facturas=True, extra=LOAD_QUERIES)
    return with_proven_basis(out, proven_rows(gastos))


def reparto_total(repo: Any) -> dict[str, Any]:
    """The same rule over everything collected and spent so far (`month` is «todo»): «Mi plata»'s estimate of what is owed to Sebastián."""
    with repo.one_connection():
        return _compute(repo, "todo", *total_args(repo._today()), with_advances=True)[0]
