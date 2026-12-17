"""«IVA del mes»: what the F29 asks for each month (owner request 2026-12-04).

She invoices as a persona natural, so each month she pays the SII the IVA she charged (débito: the
sales documents, `crm.invoice.vat_amount`) less the IVA she paid (crédito: `crm.purchase_document.
vat_recoverable`, every document of the SII purchase register: goods, freight and customs too), less any
credit left over from earlier months (remanente). A nota de crédito (61) subtracts on both sides. Due on
the 20th of the following month.

`iva_months` is the one pure rule (no database, no clock). The estimate is always computed from the
documents on record; what the owner recorded of the F29 itself (`crm.tax_period`: PPM, total, the payment,
and the F29's own figures when typed) comes next to it, and a row with `source = 'f29'` is shown as the
official one. shortcut: no IPC reajuste of the remanente and no other F29 lines (retenciones, impuesto
único); the recorded F29 total says what was really due, upgrade when those matter.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from origenlab_api.v2.finance._util import _next_month
from origenlab_api.v2.finance.reads import run_batch

_DEBIT_SQL = """
select date_trunc('month', issued_on)::date as month,
       sum(case doc_type when 61 then -vat_amount else vat_amount end)::bigint as amount
  from crm.invoice where doc_type in (33, 34, 56, 61) group by 1
"""
_CREDIT_SQL = """
select coalesce(sii_period, date_trunc('month', issued_on)::date) as month,
       sum(case doc_type when 61 then -vat_recoverable else vat_recoverable end)::bigint as amount,
       count(*) filter (where classification = 'personal') as personales
  from crm.purchase_document group by 1
"""
_PERIODS_SQL = """
select period, vat_debit, vat_credit, carried_credit, ppm_rate::float8 as ppm_rate, ppm_amount, f29_total,
       paid_on, paid_amount, source, notes, version
  from crm.tax_period
"""
_GIROS_SQL = """
select id::text as id, folio, period, form, issued_on, due_on, balance, status, convenio from crm.tax_giro order by due_on, folio
"""


_GIROS_READ_SQL = """
select (max(completed_at) at time zone 'America/Santiago')::date from platform.command_receipt
 where status = 'completed' and command_name = 'import_sii_giros'
"""


def covered_through(read_on: date) -> date:
    """The newest period whose F29 was already due (the 20th of the next month) before `read_on`: a giros read
    on that day says what is owed for it, so no estimate stands in for it."""
    month = read_on.replace(day=1)
    back = 1 if read_on.day > 20 else 2
    for _ in range(back):
        month = (month - timedelta(days=1)).replace(day=1)
    return month


GIROS_QUERIES = [(_GIROS_SQL, None), (_GIROS_READ_SQL, None)]


def read_giros(cur: Any) -> tuple[list[dict[str, Any]], date | None]:
    """The giros vigentes (what the SII says is owed) and the newest period the SII, not the estimate, is the truth for.

    A giros read has happened when the `import_sii_giros` command has ever completed (its receipt), not when a
    giro row exists: an empty list is a valid read («nothing owed»). The newest period is then the later of the
    newest giro period and the last period already due on the day of the read. `None` when no giros read ever
    happened and no giro is stored: callers then behave exactly as before giros existed."""
    return giros_from(*run_batch(cur, GIROS_QUERIES))


def giros_from(rows: list[dict[str, Any]], read_rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], date | None]:
    """`read_giros` over the results of `GIROS_QUERIES`."""
    read_on = next(iter(read_rows[0].values()))
    newest = max((r["period"] for r in rows), default=None)
    if read_on is not None:
        newest = max(newest, covered_through(read_on)) if newest else covered_through(read_on)
    return [r for r in rows if r["status"] == "vigente"], newest


def iva_due_on(month: date) -> date:
    """The day the IVA of `month` is due: the 20th of the next month, or the Monday after when that is a weekend.
    shortcut: public holidays are not handled; upgrade when a due date lands on one and the owner is misled."""
    due = _next_month(month).replace(day=20)
    return due + timedelta(days=(7 - due.weekday()) % 7 if due.weekday() >= 5 else 0)


def iva_paid_part(recorded: dict[str, Any] | None) -> int:
    """The part of the recorded payment that went to the IVA: an F29 payment also carries the PPM."""
    return max(0, int((recorded or {}).get("paid_amount") or 0) - int((recorded or {}).get("ppm_amount") or 0))


def _is_paid(recorded: dict[str, Any] | None, to_pay: int) -> bool:
    """An F29 with an official total is paid when the payment covers that total (0: filed with nothing to
    pay); otherwise the IVA part of the payment must cover the estimate. Never compare an F29 payment
    with the app's own IVA-only estimate."""
    if recorded is None:
        return False
    if recorded.get("source") == "f29" and recorded.get("f29_total") is not None:
        total = int(recorded["f29_total"])
        if total == 0:
            return True
        # The total must carry the IVA due: against the F29's own figures when typed; without them, a total that is only the
        # PPM cannot pay an IVA the documents say is owed (a payment of the PPM alone must not hide the IVA giro).
        ppm = int(recorded.get("ppm_amount") or 0)
        if recorded.get("vat_debit") is not None and recorded.get("vat_credit") is not None:
            due = int(recorded["vat_debit"]) - int(recorded["vat_credit"]) - int(recorded.get("carried_credit") or 0)
        else:
            due = to_pay if ppm and total <= ppm else 0
        return (recorded.get("paid_on") is not None and int(recorded.get("paid_amount") or 0) >= total
                and total - ppm >= due)
    return recorded.get("paid_on") is not None and iva_paid_part(recorded) >= to_pay


def _ppm(recorded: dict[str, Any] | None) -> dict[str, Any] | None:
    """The PPM of a recorded F29 and whether it is paid. An F29 whose total is only its PPM paid it by filing (the IVA it
    postponed is a giro): paid, with no payment day of its own."""
    if recorded is None or not recorded.get("ppm_amount"):
        return None
    ppm = int(recorded["ppm_amount"])
    on_filing = recorded.get("source") == "f29" and recorded.get("f29_total") is not None and int(recorded["f29_total"]) <= ppm
    paid = on_filing or (recorded.get("paid_on") is not None and int(recorded.get("paid_amount") or 0) >= ppm)
    return {"amount": ppm, "paid": paid, "paid_on": recorded.get("paid_on"), "al_presentar": on_filing}


def iva_months(
    today: date, debit: dict[date, int], credit: dict[date, int], periods: dict[date, dict[str, Any]],
    *, from_year: int | None = None, giros: list[dict[str, Any]] | None = None,
    personales: dict[date, int] | None = None,
) -> list[dict[str, Any]]:
    """One row per month from `from_year` (default: today's year) up to today's month; the remanente is chained
    from the first month on record. The forecast asks for last year too, so a December still unpaid in January
    keeps its payment.

    The crédito of a month is never negative (K2): the F29 does not turn a purchase nota de crédito with no invoice of the month into
    IVA to pay. A month with an official F29 that states its débito and crédito shows THOSE figures (so the row adds up to its own
    remanente: opening + crédito − débito) and keeps the documents' own sums in `estimated`. `giros` (the SII's) are matched by period:
    the IVA the F29 postponed is that giro's debt, not a second one (`giro`, `cubierto_por_giro`).

    A recorded `carried_credit` replaces the chained remanente of that month (the owner's own opening figure).
    """
    first = min([*debit, *credit, *periods, date(today.year, 1, 1)])
    rows: list[dict[str, Any]] = []
    carried, carried_from, left_before = 0, "estimado", 0
    month = first
    while month <= today.replace(day=1):
        recorded = periods.get(month)
        if recorded is not None and recorded.get("carried_credit") is not None:
            carried, carried_from = int(recorded["carried_credit"]), "f29" if recorded.get("source") == "f29" else "estimado"
        est_d, est_c = int(debit.get(month, 0)), max(0, int(credit.get(month, 0)))
        d, c = est_d, est_c
        official = (recorded is not None and recorded.get("source") == "f29" and recorded.get("vat_debit") is not None
                    and recorded.get("vat_credit") is not None)
        if official:
            d, c = int(recorded["vat_debit"]), int(recorded["vat_credit"])
        net = d - c - carried
        due_on = iva_due_on(month)
        paid = _is_paid(recorded, max(0, net))
        # An official F29 with its figures says what it left (a null opening credit on it means 0): the month shows that
        # same number and the next month opens with it. shortcut: no IPC revaluation of the remanente (finding 12);
        # upgrade when the owner needs the opening to match the SII to the peso.
        official_left = (max(0, int(recorded.get("carried_credit") or 0) + int(recorded["vat_credit"]) - int(recorded["vat_debit"]))
                         if recorded is not None and recorded.get("source") == "f29" and recorded.get("vat_debit") is not None
                         and recorded.get("vat_credit") is not None else None)
        left = max(0, -net) if official_left is None else official_left
        status = "pagado" if paid else "a_favor" if net <= 0 else "vencido" if today > due_on else "por_pagar"
        giro = next((g for g in giros or [] if g["period"] == month), None)
        opening_gap = (carried - left_before) if official and carried_from == "f29" and rows else 0
        if month.year >= (from_year or today.year):
            rows.append({
                "period": month.strftime("%Y-%m"), "vat_debit": d, "vat_credit": c, "difference": d - c,
                "carried_credit": carried, "carried_from": carried_from, "to_pay": max(0, net), "leftover_credit": left,
                "due_on": due_on.isoformat(), "status": status,
                "recorded": recorded,
                "official": recorded if recorded is not None and recorded.get("source") == "f29" else None,
                # what the documents alone add up to (the row shows the F29's own figures when it has them)
                "estimated": {"vat_debit": est_d, "vat_credit": est_c},
                # the typed opening credit of an F29 may differ from the previous month's remanente (the SII revalues it)
                "opening_gap": opening_gap,
                "ppm": _ppm(recorded),
                # purchases marked «personal» in this register: the SII still counts their IVA until she marks them «No incluir»
                "personales": (personales or {}).get(month, 0),
                "giro": {"folio": giro["folio"], "balance": int(giro["balance"]), "due_on": giro["due_on"].isoformat()} if giro else None,
                "cubierto_por_giro": giro is not None,
            })
        left_before = left
        carried, carried_from = left, "estimado" if official_left is None else "f29"
        month = _next_month(month)
    return rows


IVA_QUERIES = [(_DEBIT_SQL, None), (_CREDIT_SQL, None), (_PERIODS_SQL, None)]


def iva_inputs(cur: Any) -> tuple[dict[date, int], dict[date, int], dict[date, dict[str, Any]]]:
    """The débito, crédito and recorded periods by month, read with `cur`."""
    return iva_inputs_from(*run_batch(cur, IVA_QUERIES))


def personales_from(credit_rows: list[dict[str, Any]]) -> dict[date, int]:
    """Per register month, how many purchases are marked «personal» (the second result of `IVA_QUERIES`)."""
    return {r["month"]: int(r.get("personales") or 0) for r in credit_rows}


def iva_inputs_from(debit_rows: list[dict[str, Any]], credit_rows: list[dict[str, Any]],
                    period_rows: list[dict[str, Any]]) -> tuple[dict[date, int], dict[date, int], dict[date, dict[str, Any]]]:
    """`iva_inputs` over the results of `IVA_QUERIES`."""
    return ({r["month"]: int(r["amount"]) for r in debit_rows}, {r["month"]: int(r["amount"]) for r in credit_rows},
            {r["period"]: _json_row(r) for r in period_rows})


def read_iva(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/iva`: the three sources through `iva_months`."""
    today = repo._today()
    return iva_report(today, repo._batch([*IVA_QUERIES, *GIROS_QUERIES]))


def iva_report(today: date, results: list[list[dict[str, Any]]]) -> dict[str, Any]:
    """`read_iva` over the results of `IVA_QUERIES` + `GIROS_QUERIES`."""
    *iva_rows, giros_rows, giros_read = results
    debit, credit, periods = iva_inputs_from(*iva_rows)
    giros, _ = giros_from(giros_rows, giros_read)
    months = iva_months(today, debit, credit, periods, giros=giros, personales=personales_from(iva_rows[1]))
    giros_total = sum(int(g["balance"]) for g in giros)
    unpaid = sum(m["to_pay"] for m in months if m["status"] in ("vencido", "por_pagar") and not m["cubierto_por_giro"])
    return {"today": today.isoformat(), "months": months,
            # a month covered by a giro is the same debt as the giro: only one of the two counts
            "deuda": {"giros": giros_total, "meses_sin_giro": unpaid, "total": giros_total + unpaid},
            "giros": [{"id": g["id"], "folio": g["folio"], "period": g["period"].strftime("%Y-%m"), "form": g["form"],
                       "issued_on": g["issued_on"].isoformat(), "due_on": g["due_on"].isoformat(),
                       "balance": int(g["balance"]), "overdue": g["due_on"] < today,
                       "convenio": g["convenio"]} for g in giros]}


def _json_row(row: dict[str, Any]) -> dict[str, Any]:
    return {k: (v.isoformat() if isinstance(v, date) and k != "period" else v) for k, v in row.items()
            if k != "period"}
