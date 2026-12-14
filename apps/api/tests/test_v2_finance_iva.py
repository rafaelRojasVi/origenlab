"""«IVA del mes»: the pure rule `iva_months` (`v2/finance/iva.py`). Fictitious amounts only."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.iva import iva_months

TODAY = date(2026, 12, 4)


def _by(rows):
    return {r["period"]: r for r in rows}


def test_the_difference_is_debit_minus_credit_and_due_on_the_20th_of_the_next_month() -> None:
    rows = _by(iva_months(TODAY, {date(2026, 11, 1): 190_000}, {date(2026, 11, 1): 76_000}, {}))
    nov = rows["2026-11"]
    assert (nov["difference"], nov["to_pay"], nov["leftover_credit"], nov["due_on"]) == (114_000, 114_000, 0, "2026-12-21")
    assert nov["status"] == "por_pagar"
    assert rows["2026-12"]["to_pay"] == 0 and rows["2026-12"]["status"] == "a_favor"
    assert list(rows)[0] == "2026-01" and list(rows)[-1] == "2026-12"  # every month of the year up to now


def test_a_surplus_is_carried_forward_month_after_month_until_used() -> None:
    debit = {date(2026, 9, 1): 10, date(2026, 10, 1): 50, date(2026, 11, 1): 200}
    credit = {date(2026, 9, 1): 100, date(2026, 10, 1): 20}
    rows = _by(iva_months(TODAY, debit, credit, {}))
    assert (rows["2026-09"]["leftover_credit"], rows["2026-10"]["carried_credit"]) == (90, 90)
    assert (rows["2026-10"]["to_pay"], rows["2026-10"]["leftover_credit"]) == (0, 60)
    assert (rows["2026-11"]["carried_credit"], rows["2026-11"]["to_pay"]) == (60, 140)
    assert rows["2026-12"]["carried_credit"] == 0


def test_the_remanente_crosses_the_new_year() -> None:
    rows = _by(iva_months(date(2027, 1, 10), {date(2026, 12, 1): 0}, {date(2026, 12, 1): 500}, {}))
    assert rows["2027-01"]["carried_credit"] == 500 and list(rows) == ["2027-01"]


def test_status_is_pagado_when_the_payment_is_recorded_and_vencido_after_the_20th() -> None:
    paid = {"paid_on": "2026-11-18", "paid_amount": 100, "source": "f29", "carried_credit": None}
    rows = _by(iva_months(TODAY, {date(2026, 9, 1): 100, date(2026, 10, 1): 100}, {},
                          {date(2026, 10, 1): paid}))
    assert rows["2026-09"]["status"] == "vencido"  # due 2026-10-20, nothing recorded
    assert rows["2026-10"]["status"] == "pagado" and rows["2026-10"]["official"] is paid


def test_a_typed_opening_remanente_replaces_the_chained_one() -> None:
    rows = _by(iva_months(TODAY, {date(2026, 11, 1): 300}, {}, {date(2026, 11, 1): {"carried_credit": 120}}))
    assert (rows["2026-11"]["carried_credit"], rows["2026-11"]["to_pay"]) == (120, 180)


def test_notas_de_credito_are_already_netted_in_the_inputs_and_may_leave_a_negative_difference() -> None:
    rows = _by(iva_months(TODAY, {date(2026, 11, 1): -19}, {}, {}))
    assert rows["2026-11"]["to_pay"] == 0 and rows["2026-11"]["leftover_credit"] == 19


def test_a_due_date_on_a_weekend_moves_to_the_next_monday() -> None:
    rows = _by(iva_months(date(2026, 12, 28), {}, {}, {}))
    # 20 Dec 2026 is a Sunday, 20 Nov 2026 a Friday, 20 Feb 2027 a Saturday.
    assert (rows["2026-11"]["due_on"], rows["2026-10"]["due_on"]) == ("2026-12-21", "2026-11-20")
    assert iva_months(date(2027, 2, 10), {}, {}, {}, from_year=2027)[0]["due_on"] == "2027-02-22"


def test_a_payment_below_what_is_due_leaves_the_month_unpaid_for_the_rest() -> None:
    part = {"paid_on": "2026-11-18", "paid_amount": 300, "source": "f29", "carried_credit": None}
    [row] = [r for r in iva_months(TODAY, {date(2026, 10, 1): 800}, {}, {date(2026, 10, 1): part}) if r["period"] == "2026-10"]
    assert row["status"] == "vencido" and row["to_pay"] == 800
