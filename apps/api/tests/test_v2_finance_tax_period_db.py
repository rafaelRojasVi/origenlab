"""«Quitar este F29»: a month noted by mistake goes back to «falta anotar», keeping its history (opt-in: `ORIGENLAB_V2_TEST_DSN`). Fictitious amounts only."""

from __future__ import annotations

from datetime import date

import psycopg

from origenlab_api.v2.finance.panel import read_panel
from origenlab_api.v2.finance.reads import FinanceReadRepository
from origenlab_api.v2.finance.commands import (
    RECORD_TAX_PERIOD,
    REMOVE_TAX_PERIOD,
    RecordTaxPeriodBody,
    RemoveTaxPeriodBody,
)

from test_v2_finance_review_db import _owner, _refused, _run, db, needs_db, runtime_dsn, world  # noqa: F401

FIGURES = dict(vat_debit=190_000, vat_credit=40_000, carried_credit=10_000, ppm_rate=0.00125, ppm_amount=2_500, f29_total=52_500, tax_notes="F29 ficticio")


def _row(world, period):
    return _owner(world["db"], "select source, vat_debit, vat_credit, carried_credit, ppm_rate::float8, ppm_amount, f29_total, paid_on, paid_amount, notes, version "
                               "from crm.tax_period where period = %s", period)[0]


def _anotado(world, period):
    p = read_panel(FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: date(2026, 12, 28)))
    return next((x["anotado"] for x in p["impuestos"]["periodos_f29"] if x["periodo"] == period), None)


def _events(world, tax_id):
    return _owner(world["db"], "select event_type, payload from crm.domain_event where aggregate_kind = 'tax_period' and aggregate_id = %s order by seq", tax_id)


@needs_db
def test_a_noted_f29_is_removed_back_to_estimado_keeping_the_event_and_noting_it_again_restores_it(world) -> None:
    made = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2025-03", note="anoto", **FIGURES))
    before = _row(world, "2025-03-01")
    assert before[0] == "f29" and _anotado(world, "2025-03") is True
    gone = _run(world, REMOVE_TAX_PERIOD, RemoveTaxPeriodBody(period="2025-03", expected_version=1, note="lo anoté por error"))
    assert (gone["version"], gone["period"], gone["tax_period_id"]) == (2, "2025-03-01", made["tax_period_id"])
    assert gone["before"]["f29_total"] == 52_500 and gone["before"]["vat_credit"] == 40_000 and gone["before"]["paid_on"] is None  # what the undo notes again
    # back to «estimado»: nothing of the F29 stays (the PPM rate is the month's assumption, not the form's)
    assert _row(world, "2025-03-01") == ("estimado", None, None, None, 0.00125, None, None, None, None, None, 2)
    assert _anotado(world, "2025-03") is False  # the panel says the month is «falta anotar» again, not a noted F29 of zeros
    events = _events(world, made["tax_period_id"])
    assert [e[0] for e in events] == ["tax_period.recorded", "tax_period.removed"]
    assert events[1][1]["reason"] == "lo anoté por error" and events[1][1]["before"]["f29_total"] == 52_500 and events[1][1]["before"]["notes"] == "F29 ficticio"
    again = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2025-03", expected_version=2, note="de nuevo", **FIGURES))  # the undo
    assert again["version"] == 3 and _row(world, "2025-03-01")[:10] == before[:10]


@needs_db
def test_an_f29_with_a_payment_is_refused_unless_the_payment_is_removed_with_it_and_the_undo_brings_both_back(world) -> None:
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2025-04", note="anoto", paid_on=date(2025, 5, 12), paid_amount=52_500, **FIGURES))
    err = _refused(world, REMOVE_TAX_PERIOD, RemoveTaxPeriodBody(period="2025-04", expected_version=1, note="error"))
    assert (err.status_code, err.code) == (409, "tax_period_has_payment")
    assert _row(world, "2025-04-01")[0] == "f29"  # nothing was written
    _run(world, REMOVE_TAX_PERIOD, RemoveTaxPeriodBody(period="2025-04", expected_version=1, clear_payment=True, note="error"))
    assert _row(world, "2025-04-01")[7:9] == (None, None)
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2025-04", expected_version=2, note="de nuevo", paid_on=date(2025, 5, 12), paid_amount=52_500, **FIGURES))
    assert _row(world, "2025-04-01")[7:9] == (date(2025, 5, 12), 52_500)


@needs_db
def test_a_month_with_no_f29_noted_or_a_stale_version_cannot_be_removed(world) -> None:
    assert _refused(world, REMOVE_TAX_PERIOD, RemoveTaxPeriodBody(period="2025-05", expected_version=1, note="x")).code == "tax_period_not_found"
    _owner(world["db"], "insert into crm.tax_period (period, ppm_rate, source) values (date '2025-06-01', 0.00125, 'estimado')")
    assert _refused(world, REMOVE_TAX_PERIOD, RemoveTaxPeriodBody(period="2025-06", expected_version=1, note="x")).code == "tax_period_not_noted"
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2025-07", note="anoto", **FIGURES))
    assert _refused(world, REMOVE_TAX_PERIOD, RemoveTaxPeriodBody(period="2025-07", expected_version=9, note="x")).code == "stale_version"
