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
    paid = {"paid_on": "2026-11-18", "paid_amount": 90, "source": "f29", "f29_total": 90, "carried_credit": None}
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


def _status(recorded, debit=800):
    return iva_months(TODAY, {date(2026, 10, 1): debit}, {}, {date(2026, 10, 1): recorded})[-3]["status"]


def test_an_f29_filed_with_nothing_to_pay_is_paid_whatever_the_estimate() -> None:
    nothing = {"paid_on": "2026-11-05", "paid_amount": 0, "source": "f29", "f29_total": 0, "ppm_amount": 0, "carried_credit": None}
    assert _status(nothing) == "pagado"
    assert _status(nothing | {"paid_on": None}) == "pagado"  # filed, never paid: nothing was owed


def test_an_f29_payment_that_includes_the_ppm_covers_the_month() -> None:
    f29 = {"paid_on": "2026-11-18", "paid_amount": 1_100, "source": "f29", "f29_total": 1_100, "ppm_amount": 300, "carried_credit": None}
    assert _status(f29) == "pagado"  # IVA 800 + PPM 300
    assert _status(f29 | {"paid_amount": 1_000}) == "vencido"  # short of the official total


def test_without_an_official_total_the_ppm_comes_off_the_payment() -> None:
    est = {"paid_on": "2026-11-18", "paid_amount": 1_000, "source": "estimado", "ppm_amount": 300, "carried_credit": None}
    assert _status(est) == "vencido"  # only 700 of the 800 IVA
    assert _status(est | {"paid_amount": 1_100}) == "pagado"


def test_the_next_month_starts_from_the_remanente_the_official_f29_left() -> None:
    oct_f29 = {"paid_on": None, "paid_amount": None, "source": "f29", "f29_total": 0, "vat_debit": 1_000, "vat_credit": 1_300,
               "carried_credit": 0}
    rows = _by(iva_months(TODAY, {date(2026, 10, 1): 1_000}, {date(2026, 10, 1): 1_200}, {date(2026, 10, 1): oct_f29}))
    assert rows["2026-10"]["leftover_credit"] == 300  # what the F29 left, the same number November opens with
    assert (rows["2026-11"]["carried_credit"], rows["2026-11"]["carried_from"]) == (300, "f29")
    assert rows["2026-12"]["carried_from"] == "estimado"  # December chains from November's estimate


def test_without_the_figures_of_an_official_f29_the_chain_is_the_estimate() -> None:
    oct_f29 = {"paid_on": None, "paid_amount": None, "source": "f29", "f29_total": 0, "carried_credit": None}
    rows = _by(iva_months(TODAY, {date(2026, 10, 1): 1_000}, {date(2026, 10, 1): 1_200}, {date(2026, 10, 1): oct_f29}))
    assert (rows["2026-11"]["carried_credit"], rows["2026-11"]["carried_from"]) == (200, "estimado")


def test_an_official_f29_with_no_opening_credit_still_chains_officially() -> None:
    oct_f29 = {"paid_on": None, "paid_amount": None, "source": "f29", "f29_total": 0, "vat_debit": 1_000, "vat_credit": 1_300,
               "carried_credit": None}  # null opening credit on an official F29 means 0
    rows = _by(iva_months(TODAY, {date(2026, 10, 1): 1_000}, {date(2026, 10, 1): 1_200}, {date(2026, 10, 1): oct_f29}))
    assert (rows["2026-11"]["carried_credit"], rows["2026-11"]["carried_from"]) == (300, "f29")
    assert rows["2026-10"]["leftover_credit"] == rows["2026-11"]["carried_credit"]


def test_a_ppm_only_payment_does_not_hide_an_iva_giro() -> None:
    ppm_only = {"paid_on": "2026-11-18", "paid_amount": 300, "source": "f29", "f29_total": 300, "ppm_amount": 300, "carried_credit": None}
    assert _status(ppm_only) == "vencido"  # the F29 total is only the PPM; the 800 IVA is still owed
    assert _status(ppm_only | {"vat_debit": 800, "vat_credit": 0}) == "vencido"  # official figures say the same
    assert _status(ppm_only | {"f29_total": 100, "paid_amount": 100, "ppm_amount": 50, "vat_debit": 800, "vat_credit": 0}) == "vencido"  # total below the IVA due


def test_a_ppm_only_payment_is_paid_when_the_official_iva_due_is_zero() -> None:
    f29 = {"paid_on": "2026-11-18", "paid_amount": 300, "source": "f29", "f29_total": 300, "ppm_amount": 300, "vat_debit": 800,
           "vat_credit": 900, "carried_credit": None}
    assert _status(f29) == "pagado"


def test_a_purchase_credit_note_with_no_invoice_never_makes_iva_to_pay() -> None:
    rows = _by(iva_months(TODAY, {}, {date(2026, 2, 1): -10_217}, {}))
    assert (rows["2026-02"]["vat_credit"], rows["2026-02"]["to_pay"], rows["2026-02"]["status"]) == (0, 0, "a_favor")


def test_a_month_with_an_official_f29_adds_up_to_its_own_remanente_and_keeps_the_documents_sum_apart() -> None:
    sep = {"paid_on": None, "paid_amount": None, "source": "f29", "f29_total": 425, "ppm_amount": 425, "vat_debit": 646,
           "vat_credit": 12_255, "carried_credit": None}
    rows = _by(
        iva_months(TODAY, {date(2026, 9, 1): 646}, {date(2026, 9, 1): 13_118}, {date(2026, 9, 1): sep}))
    r = rows["2026-09"]
    assert (r["vat_debit"], r["vat_credit"]) == (646, 12_255) and r["estimated"] == {"vat_debit": 646, "vat_credit": 13_118}
    assert r["carried_credit"] + r["vat_credit"] - r["vat_debit"] == r["leftover_credit"] == 11_609
    assert r["ppm"] == {"amount": 425, "paid": True, "paid_on": None, "al_presentar": True}


def test_the_iva_an_f29_postponed_is_the_giro_of_its_period_and_counts_once() -> None:
    may = {"paid_on": None, "paid_amount": None, "source": "f29", "f29_total": 15, "ppm_amount": 15, "vat_debit": 2_394, "vat_credit": 0,
           "carried_credit": None}
    giro = {"folio": 9, "period": date(2026, 5, 1), "balance": 2_394, "due_on": date(2026, 8, 20)}
    r = _by(iva_months(TODAY, {date(2026, 5, 1): 2_394}, {}, {date(2026, 5, 1): may}, giros=[giro]))["2026-05"]
    assert (r["to_pay"], r["status"], r["cubierto_por_giro"], r["giro"]["folio"]) == (2_394, "vencido", True, 9)
