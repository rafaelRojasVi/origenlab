"""«Calendario»: the dated expected cobros and pagos. The rule is pure (`expected_movements`); one test
runs the three SQL statements against a disposable database (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Every name and amount is fictitious."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from origenlab_api.v2.finance.calendario import (
    all_movements,
    en_cuenta_movements,
    estimated_costs,
    expected_movements,
    iva_movements,
    net_of_advances,
    pronostico,
    totals,
)

TODAY = date(2026, 12, 4)


def test_a_won_case_with_no_terms_is_sold_with_the_50_percent_advance() -> None:
    # Owner 2026-12-09: the 50 % comes with the orden de compra. Null terms are that rule, `factura_30` the exception.
    moves = _dates(expected_movements(TODAY, [], [_won(terms=None, delivery=date(2026, 12, 20))], []))
    assert moves == _dates(expected_movements(TODAY, [], [_won("anticipo_50_factura_30", delivery=date(2026, 12, 20))], []))
    assert ("2026-12-01", 595_000, "anticipo", False) == moves[0][:4]


def _inv(issued_on, balance, paid=0, terms=None, delivery=None, won_on=None):
    return {"issued_on": issued_on, "balance": balance, "paid": paid, "payment_terms": terms, "folio": 101,
            "client_name": "Cliente Ficticio", "case_id": "c1", "expected_delivery_on": delivery, "won_on": won_on}


def _won(terms="factura_30", delivery=None, won_on=date(2026, 12, 1), amount=1_190_000):
    return {"case_id": "c2", "title": "Balanza", "org_name": "Instituto Ficticio", "won_on": won_on, "amount": amount,
            "payment_terms": terms, "expected_delivery_on": delivery}


def _dates(moves):
    return [(m["date"], m["amount_clp"], m["kind"], m["estimated"], m["overdue"]) for m in moves]


def test_an_open_factura_is_due_30_days_after_issue_and_overdue_when_past() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 1), 119_000), _inv(date(2026, 10, 1), 50_000)], [], [])
    assert _dates(moves) == [("2026-10-31", 50_000, "factura", False, True), ("2026-12-31", 119_000, "factura", False, False)]


def test_a_factura_that_is_the_advance_is_owed_in_full_not_halved() -> None:
    # Regression: a factura that IS the 50 % advance once showed as receivable for half its amount.
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 1), 2_380_000, terms="anticipo_50_factura_30")], [], [])
    assert _dates(moves) == [("2026-12-31", 2_380_000, "factura", False, False)]


def test_a_factura_with_something_paid_owes_its_balance_at_30_days() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 1), 60_000, paid=60_000, terms="anticipo_50_entrega")], [], [])
    assert _dates(moves) == [("2026-12-31", 60_000, "factura", False, False)]


def test_a_won_case_without_factura_uses_delivery_then_30_days() -> None:
    moves = expected_movements(TODAY, [], [_won(delivery=date(2026, 12, 20))], [])
    assert _dates(moves) == [("2027-01-19", 1_190_000, "factura", True, False)]
    # No delivery day: the win plus 30 days is the assumed delivery.
    assert _dates(expected_movements(TODAY, [], [_won()], [])) == [("2027-02-01", 1_190_000, "factura", True, False)]


def test_a_won_case_with_an_advance_asks_half_at_the_oc_and_the_rest_by_term() -> None:
    moves = expected_movements(TODAY, [], [_won("anticipo_50_factura_30", delivery=date(2026, 12, 20))], [])
    assert _dates(moves) == [("2026-12-01", 595_000, "anticipo", False, True), ("2027-01-19", 595_000, "saldo", True, False)]
    moves = expected_movements(TODAY, [], [_won("anticipo_50_entrega", delivery=date(2026, 12, 20))], [])
    assert _dates(moves) == [("2026-12-01", 595_000, "anticipo", False, True), ("2026-12-21", 595_000, "saldo", True, False)]


def test_a_received_advance_removes_the_advance_inflow_and_leaves_the_rest() -> None:
    won = {**_won("anticipo_50_factura_30", delivery=date(2026, 12, 20)),
           "advance_received_on": date(2026, 12, 2), "advance_received_clp": 595_000}
    assert _dates(expected_movements(TODAY, [], [won], [])) == [("2027-01-19", 595_000, "saldo", True, False)]
    # An advance that covers the whole sale leaves nothing to expect.
    assert expected_movements(TODAY, [], [{**won, "advance_received_clp": 1_190_000}], []) == []


def test_recording_a_received_advance_does_not_raise_sebastians_capital() -> None:
    won = _won("anticipo_50_factura_30", delivery=date(2026, 12, 20))
    order = [{"order_id": "o1", "supplier_name": "Proveedor Ficticio", "ordered_on": date(2026, 12, 2), "amount_clp": 800_000,
              "case_id": won["case_id"]}]
    before = pronostico(TODAY, expected_movements(TODAY, [], [won], order))["capital"]["amount"]
    received = {**won, "advance_received_on": date(2026, 12, 2), "advance_received_clp": 595_000}
    cash = en_cuenta_movements(TODAY, [{"case_id": won["case_id"], "title": "Caso ficticio", "org_name": None,
                                        "advance_received_on": date(2026, 12, 2), "advance_received_clp": 595_000}])
    assert [(m["date"], m["kind"], m["direction"], m["overdue"]) for m in cash] == [(TODAY.isoformat(), "en_cuenta", "entra", False)]
    assert "anticipo recibido el 02/12" in cash[0]["label"] and "invoice_id" not in cash[0]
    after = pronostico(TODAY, [*expected_movements(TODAY, [], [received], order), *cash])["capital"]["amount"]
    assert before == after == 800_000 - 595_000


def test_a_case_with_only_its_advance_invoiced_still_owes_the_remainder_as_an_estimated_saldo() -> None:
    # `_WON_SQL` hands over the remainder as `amount` and what is invoiced as `invoiced`.
    adv = _inv(date(2026, 12, 4), 595_000, terms="anticipo_50_factura_30")
    won = _won("anticipo_50_factura_30", delivery=date(2026, 12, 20), amount=595_000) | {"invoiced": 595_000}
    moves = expected_movements(TODAY, [adv], [won], [])
    # The factura in full, and the other half only once (no second «anticipo»), 30 days after the expected factura.
    assert _dates(moves) == [("2027-01-03", 595_000, "factura", False, False), ("2027-01-19", 595_000, "saldo", True, False)]
    assert sum(m["amount_clp"] for m in moves) == 1_190_000
    # With delivery terms the remainder is due on delivery; without advance terms it is a plain factura.
    assert _dates(expected_movements(TODAY, [], [_won("anticipo_50_entrega", delivery=date(2026, 12, 20), amount=300) | {"invoiced": 300}], []))[0][2:] == ("saldo", True, False)
    assert _dates(expected_movements(TODAY, [], [_won(amount=300) | {"invoiced": 300}], []))[0][2] == "factura"


def test_a_case_invoiced_in_full_has_no_remainder_and_a_credit_note_gives_it_back() -> None:
    em = expected_movements
    # A fully invoiced case is simply not in the `won` list (the SQL's remainder is 0): only its factura is owed.
    assert _dates(em(TODAY, [_inv(date(2026, 12, 1), 1_190_000)], [], [])) == [("2026-12-31", 1_190_000, "factura", False, False)]
    # A credit note reduces what is invoiced: the SQL then lists the case again with the amount back as remainder.
    back = _won(amount=1_190_000) | {"invoiced": 0}
    assert _dates(em(TODAY, [], [back], [])) == [("2027-02-01", 1_190_000, "factura", True, False)]


def test_an_unpaid_supplier_order_leaves_on_its_order_day() -> None:
    order = {"ordered_on": date(2026, 12, 10), "amount_clp": 400_000, "supplier_name": "Proveedor Ficticio", "case_id": None}
    [move] = expected_movements(TODAY, [], [], [order])
    assert (move["direction"], move["date"], move["overdue"]) == ("sale", "2026-12-10", False)


def test_far_future_is_dropped_but_overdue_is_kept() -> None:
    far = _inv(TODAY + timedelta(days=200), 1)
    old = _inv(TODAY - timedelta(days=300), 2)
    assert [m["amount_clp"] for m in expected_movements(TODAY, [far, old], [], [])] == [2]


# ------------------------------------------------------------------ the SQL, against PostgreSQL

from v2_command_harness import build_disposable_database, needs_db, runtime_dsn  # noqa: E402


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


@needs_db
def test_the_three_statements_run_and_feed_the_rule(db) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set role origenlab_owner")
    cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                "(gen_random_uuid(), 'cal-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') "
                "returning id")
    [(operator_id,)] = cur.fetchall()
    cur.execute("insert into crm.opportunity (title, stage, payment_terms, owner_operator_id) values "
                "('Caso calendario ficticio', 'lead', 'anticipo_50_factura_30', %s) returning id", (operator_id,))
    [(case_id,)] = cur.fetchall()
    cur.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, "
                "total_amount, opportunity_id, case_link) values (33, 987001, '2026-12-01', '76000000-1', "
                "'CLIENTE FICTICIO SPA', 100, 19, 119, %s, 'operator')", (case_id,))
    cur.execute("insert into crm.supplier_order (supplier_name, ordered_on, amount_original, currency, amount_clp) "
                "values ('Proveedor Ficticio', '2026-12-10', 400000, 'CLP', 400000)")
    out = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY).calendario()
    mine = [m for m in out["movements"] if m["label"].startswith(("CLIENTE FICTICIO", "Proveedor Ficticio"))]
    assert [(m["date"], m["kind"], m["amount_clp"], m["case_id"] == str(case_id)) for m in mine if m["direction"] == "entra"] == [
        ("2026-12-31", "factura", 119, True)]
    assert any(m["direction"] == "sale" and m["amount_clp"] == 400000 for m in mine)
    assert out["totals"]["sale"] >= 400000
    assert [r["month"] for r in out["months"]][:2] == ["2026-12", "2027-01"]  # the forecast rows the month header reads
    forecast = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY).pronostico()
    assert [r["month"] for r in forecast["months"]] == ["2026-12", "2027-01", "2027-02", "2027-03"]


@needs_db
def test_a_case_with_a_purchase_allocated_to_it_has_a_real_cost_so_no_estimate(db) -> None:
    import psycopg

    from origenlab_api.v2.finance.calendario import HAS_COST_SQL

    with psycopg.connect(db, autocommit=True) as owner:
        cur = owner.cursor()
        cur.execute("set role origenlab_owner")
        cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                    "(gen_random_uuid(), 'alloc-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') "
                    "returning id")
        [(operator_id,)] = cur.fetchall()
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id) values ('Caso con compra asignada', 'lead', %s) "
                    "returning id", (operator_id,))
        [(case_id,)] = cur.fetchall()
        cur.execute("insert into crm.purchase_document (id, doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, "
                    "vat_recoverable, total_amount, classification, source_file_sha256) values (gen_random_uuid(), 33, "
                    "'76543210-K', 'Proveedor Ficticio SpA', 4401, '2026-11-10', 500, 95, 595, 'mercaderia', repeat('1', 64)) returning id")
        [(doc_id,)] = cur.fetchall()
        has_cost = f"select {HAS_COST_SQL} from crm.opportunity o where o.id = %s"
        cur.execute(has_cost, (case_id,))
        assert cur.fetchone()[0] is False
        cur.execute("insert into crm.purchase_allocation (purchase_document_id, opportunity_id, share, allocated_by_operator_id) "
                    "values (%s, %s, 1, %s) returning id", (doc_id, case_id, operator_id))
        [(alloc_id,)] = cur.fetchall()
        cur.execute(has_cost, (case_id,))
        assert cur.fetchone()[0] is True
        cur.execute("update crm.purchase_allocation set removed_at = now(), removed_by_operator_id = %s, remove_reason = 'error' "
                    "where id = %s", (operator_id, alloc_id))
        cur.execute(has_cost, (case_id,))
        assert cur.fetchone()[0] is False  # a removed allocation is no cost


def test_a_giro_with_a_convenio_typed_by_hand_is_still_owed() -> None:
    plain = _giro(900301, 210_000, date(2026, 10, 1), date(2026, 11, 20))
    plan = {**_giro(900302, 540_000, date(2026, 9, 1), date(2026, 10, 20)), "convenio": "300001"}
    moves = iva_movements(TODAY, [], [], [], set(), 120, giros=[plain, plan], giro_cutoff=date(2026, 10, 1))
    assert sorted(m["folio"] for m in moves) == [900301, 900302]


def test_the_month_rows_of_the_calendar_are_the_forecast_rows_overdue_counted_on_today() -> None:
    old = _inv(TODAY - timedelta(days=40), 1_000)  # overdue: due 10 days before today
    moves = expected_movements(TODAY, [old], [], [])
    current = pronostico(TODAY, moves)["months"][0]
    assert current["month"] == TODAY.strftime("%Y-%m") and current["entra"] == 1_000


def test_an_invoiced_factura_with_delivery_terms_is_owed_in_full_on_delivery() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 4), 100, terms="anticipo_50_entrega",
                                            delivery=date(2026, 12, 10), won_on=date(2026, 12, 1))], [], [])
    assert _dates(moves) == [("2026-12-10", 100, "factura", False, False)]


# ------------------------------------------------------------------ pronóstico (pure)


def _case(product=1_000_000, imports=100_000, coverage="full", won_on=date(2026, 12, 2)):
    return {"case_id": "c3", "title": "Sonicador", "org_name": "Instituto Ficticio", "won_on": won_on,
            "coverage": coverage, "product_cost": product, "import_costs": imports}


def test_estimated_cost_adds_iva_to_the_import_costs_only_and_counts_the_skipped() -> None:
    moves, skipped = estimated_costs(TODAY, [_case(), _case(coverage="partial")])
    assert skipped == 1
    [m] = moves
    # 1 000 000 + 100 000 + 19 % of 100 000 = 1 119 000, out on the win day (overdue: it was 2 days ago)
    assert (m["amount_clp"], m["date"], m["kind"], m["estimated"], m["overdue"], m["iva_credit"]) == (
        1_119_000, "2026-12-02", "costo_estimado", True, True, 19_000)
    assert "por registrar" in m["label"]


def _iva_rows(debit=0, credit=0, carried=0, status="por_pagar", period="2026-12"):
    return [{"period": period, "vat_debit": debit, "vat_credit": credit, "carried_credit": carried,
             "to_pay": max(0, debit - credit - carried), "due_on": "2027-01-20", "status": status}]


def test_iva_leaves_on_the_20th_of_next_month_and_a_paid_month_is_not_repeated() -> None:
    rows = _iva_rows(debit=300_000, credit=100_000)
    [m] = iva_movements(TODAY, rows, [], [], set(), 120)
    assert (m["date"], m["amount_clp"], m["kind"], m["estimated"], m["direction"]) == (
        "2027-01-20", 200_000, "iva", True, "sale")
    assert iva_movements(TODAY, _iva_rows(debit=300_000, status="pagado"), [], [], set(), 120) == []


def test_a_month_with_sales_and_no_iva_to_pay_still_shows_its_f29() -> None:
    [m] = iva_movements(TODAY, _iva_rows(debit=100_000, credit=300_000, status="a_favor"), [], [], set(), 120)
    assert (m["date"], m["amount_clp"], m["kind"], m["label"]) == (
        "2027-01-20", 0, "iva", "F29 · período 2026-12 · sin IVA a pagar, lleva el PPM")
    assert iva_movements(TODAY, _iva_rows(credit=300_000, status="a_favor"), [], [], set(), 120) == []  # no sales that month: no PPM either


def test_a_month_with_a_payment_larger_than_its_iva_shows_no_negative_row() -> None:
    row = {**_iva_rows(debit=100, period="2026-10", status="vencido")[0], "due_on": "2026-11-20",
           "recorded": {"paid_on": "2026-11-20", "paid_amount": 150}}
    assert iva_movements(TODAY, [row], [], [], set(), 120) == []


def test_the_f29_row_reminds_of_the_personal_purchases_to_take_out_of_the_register() -> None:
    rows = _iva_rows(debit=300_000, credit=100_000)
    rows[0]["personales"] = 2
    [m] = iva_movements(TODAY, rows, [], [], set(), 120)
    assert m["label"] == "IVA al SII · período 2026-12 · antes: «No incluir» en 2 compras personales"


def test_iva_projects_future_months_from_expected_sales_less_estimated_import_iva() -> None:
    # Won case, 1 190 000 with IVA, delivered 2027-01-10: débito 190 000 in January, due 2027-02-20 (a Saturday: Monday 22nd).
    won = [_won(delivery=date(2027, 1, 10))]
    costs, _ = estimated_costs(TODAY, [_case(product=0, imports=100_000, won_on=date(2027, 1, 5))])
    moves = iva_movements(TODAY, _iva_rows(), won, costs, set(), 120)
    assert [(m["date"], m["amount_clp"]) for m in moves] == [("2027-02-22", 171_000)]  # 190 000 - 19 000
    # The same month marked paid in crm.tax_period is not repeated.
    assert iva_movements(TODAY, _iva_rows(), won, costs, {date(2027, 1, 1)}, 120) == []


def _giro(folio, balance, period, due_on):
    return {"folio": folio, "period": period, "form": 29, "issued_on": due_on - timedelta(days=18),
            "due_on": due_on, "balance": balance, "status": "vigente"}


def test_a_giro_replaces_the_estimate_of_its_period_and_of_every_earlier_one() -> None:
    # October's estimate was 100 000 (due 2026-11-20, overdue); the SII's real giro says 123 456 and is
    # due the same day. September's estimate (paid at the SII, so no giro vigente) must not come back either.
    rows = [*_iva_rows(debit=40_000, period="2026-09"), *_iva_rows(debit=100_000, period="2026-10"),
            *_iva_rows(debit=70_000, period="2026-11")]
    rows[0]["due_on"], rows[1]["due_on"], rows[2]["due_on"] = "2026-10-20", "2026-11-20", "2026-12-20"
    rows[2]["status"] = "por_pagar"
    giro = _giro(900201, 123_456, date(2026, 10, 1), date(2026, 11, 20))
    moves = iva_movements(TODAY, rows, [], [], set(), 120, [giro], date(2026, 10, 1))
    # The giro, plus November's own figure (the period after the newest giro); nothing else for Sep/Oct.
    assert [(m["date"], m["amount_clp"], m["estimated"], m["overdue"], m.get("folio")) for m in moves] == [
        ("2026-11-20", 123_456, False, True, 900201), ("2026-12-20", 70_000, False, False, None)]


def test_with_no_giro_ever_imported_the_iva_is_exactly_the_estimate() -> None:
    rows = [*_iva_rows(debit=40_000, period="2026-10"), *_iva_rows(debit=70_000, period="2026-11")]
    rows[0]["due_on"], rows[1]["due_on"] = "2026-11-20", "2026-12-20"
    assert iva_movements(TODAY, rows, [], [], set(), 120, [], None) == iva_movements(TODAY, rows, [], [], set(), 120)
    assert [(m["date"], m["amount_clp"], m["estimated"]) for m in iva_movements(TODAY, rows, [], [], set(), 120)] == [
        ("2026-11-20", 40_000, False), ("2026-12-20", 70_000, False)]


def test_a_cutoff_with_no_vigente_giro_still_silences_the_estimates_it_covers() -> None:
    # Every giro is cerrado (paid): the SII owes nothing for the periods read, so no estimate for them.
    rows = _iva_rows(debit=40_000, period="2026-10")
    rows[0]["due_on"] = "2026-11-20"
    assert iva_movements(TODAY, rows, [], [], set(), 120, [], date(2026, 10, 1)) == []


def test_totals_include_the_overdue_ones() -> None:
    order = {"ordered_on": date(2026, 11, 20), "amount_clp": 4_100_000, "supplier_name": "Proveedor Ficticio", "case_id": None}
    t = totals(expected_movements(TODAY, [_inv(date(2026, 12, 1), 119_000)], [], [order]))
    assert t == {"entra": 119_000, "sale": 4_100_000, "entra_atrasado": 0, "sale_atrasado": 4_100_000, "iva": 0}


def _m(when, amount, direction, kind="factura"):
    return {"date": when, "amount_clp": amount, "direction": direction, "kind": kind, "label": "x",
            "case_id": None, "estimated": False, "overdue": when < TODAY.isoformat()}


def test_pronostico_capital_is_the_lowest_point_and_it_comes_back() -> None:
    # Worked example: pay the supplier 1 000 000 on 12-10, the client pays 1 400 000 on 01-15, IVA 100 000 on 01-20.
    moves = [_m("2026-12-10", 1_000_000, "sale", "pedido_proveedor"), _m("2027-01-15", 1_400_000, "entra"),
             _m("2027-01-20", 100_000, "sale", "iva")]
    p = pronostico(TODAY, moves)
    assert p["capital"] == {"amount": 1_000_000, "needed_by": "2026-12-10", "low_on": "2026-12-10",
                            "recovers_on": "2027-01-15"}
    dec, jan, feb, mar = p["months"]
    assert (dec["sale_proveedores"], dec["saldo"], dec["acumulado"], dec["capital"]) == (1_000_000, -1_000_000, -1_000_000, 1_000_000)
    assert (jan["entra"], jan["iva"], jan["saldo"], jan["acumulado"], jan["capital"]) == (1_400_000, 100_000, 1_300_000, 300_000, 0)
    assert (feb["acumulado"], mar["acumulado"]) == (300_000, 300_000)


def test_pronostico_without_a_deficit_needs_no_capital_and_overdue_counts_today() -> None:
    p = pronostico(TODAY, [_m("2026-11-01", 500, "entra"), _m("2026-12-05", 200, "sale", "pedido_proveedor")])
    assert p["capital"] == {"amount": 0, "needed_by": None, "low_on": None, "recovers_on": None}
    assert p["months"][0]["acumulado"] == 300


def test_pronostico_that_never_recovers_has_no_return_date() -> None:
    p = pronostico(TODAY, [_m("2026-12-10", 700, "sale", "pedido_proveedor")])
    assert p["capital"]["amount"] == 700 and p["capital"]["recovers_on"] is None


def test_an_unpaid_december_still_goes_out_in_january() -> None:
    from origenlab_api.v2.finance.iva import iva_months
    rows = iva_months(date(2027, 1, 4), {date(2026, 12, 1): 190_000}, {}, {}, from_year=2026)
    dec = next(r for r in rows if r["period"] == "2026-12")
    assert dec["to_pay"] == 190_000 and dec["due_on"] == "2027-01-20"


def test_covered_through_is_the_last_period_already_due_on_the_day_of_the_giros_read() -> None:
    from origenlab_api.v2.finance.iva import covered_through
    assert covered_through(date(2026, 12, 7)) == date(2026, 10, 1)   # November is due on 20 Dec: not covered yet
    assert covered_through(date(2026, 12, 20)) == date(2026, 10, 1)
    assert covered_through(date(2026, 12, 21)) == date(2026, 11, 1)
    assert covered_through(date(2027, 1, 5)) == date(2026, 11, 1)


def test_an_empty_giros_read_silences_the_estimates_of_the_periods_already_due_but_not_later_ones() -> None:
    from origenlab_api.v2.finance.iva import covered_through
    rows = [*_iva_rows(debit=40_000, period="2026-10"), *_iva_rows(debit=70_000, period="2026-11")]
    rows[0]["due_on"], rows[1]["due_on"] = "2026-11-20", "2026-12-20"
    rows[1]["status"] = "por_pagar"
    out = iva_movements(TODAY, rows, [], [], set(), 120, [], covered_through(TODAY))
    assert [(m["date"], m["amount_clp"]) for m in out] == [("2026-12-20", 70_000)]  # October is gone, November stays


def test_a_received_advance_is_not_also_expected_from_the_factura_of_the_same_sale() -> None:
    # Sale 1.190.000, advance 595.000 in the bank, a factura for the other 595.000 still open. The advance is in
    # the account (en_cuenta), the factura is the rest, and the won remainder (what is not invoiced) is the advance:
    # the three sources must add up to the sale, not to 1.785.000.
    cash = [{"case_id": "c2", "title": "Balanza", "org_name": None, "advance_received_on": date(2026, 12, 2),
             "advance_received_clp": 595_000}]
    factura = _inv(date(2026, 12, 1), 595_000, terms="anticipo_50_factura_30") | {"case_id": "c2"}
    won = _won("anticipo_50_factura_30", delivery=date(2026, 12, 20), amount=595_000) | {
        "invoiced": 595_000, "advance_received_clp": 595_000}
    moves = [*expected_movements(TODAY, net_of_advances([factura], cash), [won], []), *en_cuenta_movements(TODAY, cash)]
    assert sum(m["amount_clp"] for m in moves) == 1_190_000
    # A factura for the FULL amount, issued after the advance, expects only what the advance did not cover.
    full = _inv(date(2026, 12, 3), 1_190_000) | {"case_id": "c2"}
    assert [i["balance"] for i in net_of_advances([full], cash)] == [595_000]
    # What the client paid ON the factura is other money: with half of it paid (balance 595.000) the advance still comes off, and nothing is left to expect.
    assert net_of_advances([full | {"balance": 595_000}], cash) == []
    # Another case's factura is untouched, and so is a factura with no case.
    other = _inv(date(2026, 12, 3), 50_000) | {"case_id": "c9"}
    assert [i["balance"] for i in net_of_advances([other], cash)] == [50_000]


def test_an_advance_larger_than_the_open_factura_is_not_counted_again_on_the_remainder() -> None:
    # Sale 1.000 (IVA incl.), advance 500 in the bank, one open factura of 300: the factura is covered by the
    # advance, the 200 left over also comes off the 700 not yet invoiced. The sources add up to the sale.
    cash = [{"case_id": "c2", "title": "Balanza", "org_name": None, "advance_received_on": date(2026, 12, 2),
             "advance_received_clp": 500}]
    factura = _inv(date(2026, 12, 1), 300) | {"case_id": "c2"}
    won = _won("anticipo_50_factura_30", delivery=date(2026, 12, 20), amount=700) | {
        "invoiced": 300, "advance_received_clp": 500}
    data = {"invoices": [factura], "won": [won], "orders": [], "en_cuenta": cash, "cost_cases": [],
            "iva_rows": [], "paid_months": set(), "giros": [], "giro_cutoff": None}
    moves, _ = all_movements(TODAY, data, 120)
    assert sum(m["amount_clp"] for m in moves) == 1_000


def test_an_exempt_won_case_projects_no_iva_debit() -> None:
    won = [_won(delivery=date(2027, 1, 10), amount=1_000) | {"tax_rate": Decimal("0")}]
    assert iva_movements(TODAY, _iva_rows(), won, [], set(), 120) == []


def test_a_partly_paid_month_still_owes_the_rest_in_the_calendar() -> None:
    row = _iva_rows(debit=800, period="2026-11")[0] | {"status": "por_pagar", "due_on": "2026-12-21",
                                                       "recorded": {"paid_on": "2026-12-01", "paid_amount": 300}}
    [m] = iva_movements(TODAY, [row], [], [], set(), 120)
    assert m["amount_clp"] == 500


def test_the_calendar_counts_a_f29_payment_net_of_its_ppm() -> None:
    row = _iva_rows(debit=1_000, period="2026-11")[0] | {"status": "vencido", "due_on": "2026-12-21",
        "recorded": {"paid_on": "2026-12-01", "paid_amount": 600, "ppm_amount": 300}}
    [m] = iva_movements(TODAY, [row], [], [], set(), 120)
    assert m["amount_clp"] == 700  # IVA 1.000 + PPM 300 owed, 600 paid


def test_a_foreign_currency_order_is_marked_estimado_and_carries_its_original_amount() -> None:
    orders = [{"order_id": "o1", "supplier_name": "Proveedor Uno", "ordered_on": date(2026, 12, 10), "amount_clp": 3_000_000, "amount_original": 3_054,
               "currency": "USD", "case_id": None},
              {"order_id": "o2", "supplier_name": "Proveedor Dos", "ordered_on": date(2026, 12, 10), "amount_clp": 100_000, "amount_original": 100_000,
               "currency": "CLP", "case_id": None}]
    moves = {m["label"]: m for m in expected_movements(TODAY, [], [], orders, 60)}
    assert moves["Proveedor Uno · pedido a proveedor"]["estimado"] is True
    assert moves["Proveedor Uno · pedido a proveedor"]["original"] == {"amount": 3_054.0, "currency": "USD"}
    assert "estimado" not in moves["Proveedor Dos · pedido a proveedor"]


def test_every_past_due_giro_is_a_calendar_movement_so_it_adds_up_to_what_impuestos_and_hoy_say() -> None:
    giros = [{**_giro(900401, 240_000, date(2026, 5, 1), date(2026, 8, 20)), "convenio": "300001, 300002"},
             {**_giro(900402, 550_000, date(2026, 7, 1), date(2026, 10, 20)), "convenio": "300003"},
             _giro(900403, 1_210_000, date(2026, 8, 1), date(2026, 11, 20))]
    moves = iva_movements(TODAY, [], [], [], set(), 120, giros=giros, giro_cutoff=date(2026, 8, 1))
    assert sum(m["amount_clp"] for m in moves if m["overdue"]) == 2_000_000


def test_an_assumed_payment_day_never_sits_on_a_weekend_or_a_holiday() -> None:
    from origenlab_api.v2.finance._util import business_day
    from origenlab_api.v2.finance.iva import iva_due_on

    assert business_day(date(2027, 1, 30)) == date(2027, 2, 1)  # a Saturday goes to Monday
    assert business_day(date(2026, 12, 27)) == date(2026, 12, 28)  # a Sunday too
    assert business_day(date(2027, 1, 1)) == date(2027, 1, 4)  # New Year's Day (Friday) goes to Monday
    assert business_day(date(2026, 12, 24)) == date(2026, 12, 24)  # an ordinary Thursday stays
    assert iva_due_on(date(2026, 11, 1)) == date(2026, 12, 21)  # the F29 of November: the 20th was a Sunday
    assert iva_due_on(date(2027, 1, 1)) == date(2027, 2, 22)  # the F29 of January: the 20th of February is a Saturday
    won = _won("anticipo_50_factura_30", delivery=date(2026, 12, 20))
    assert all(date.fromisoformat(m["date"]).weekday() < 5 for m in expected_movements(TODAY, [], [won], []) if m["estimated"])
