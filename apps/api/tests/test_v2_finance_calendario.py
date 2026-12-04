"""«Calendario»: the dated expected cobros and pagos. The rule is pure (`expected_movements`); one test
runs the three SQL statements against a disposable database (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Every name and amount is fictitious."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from origenlab_api.v2.finance.calendario import expected_movements

TODAY = date(2026, 12, 4)


def _inv(issued_on, balance, paid=0, terms=None, delivery=None, won_on=None):
    return {"issued_on": issued_on, "balance": balance, "paid": paid, "payment_terms": terms, "folio": 101,
            "client_name": "Cliente Ficticio", "case_id": "c1", "expected_delivery_on": delivery, "won_on": won_on}


def _won(terms=None, delivery=None, won_on=date(2026, 12, 1), amount=1_190_000):
    return {"case_id": "c2", "title": "Balanza", "org_name": "Instituto Ficticio", "won_on": won_on, "amount": amount,
            "payment_terms": terms, "expected_delivery_on": delivery}


def _dates(moves):
    return [(m["date"], m["amount_clp"], m["kind"], m["estimated"], m["overdue"]) for m in moves]


def test_an_open_factura_is_due_30_days_after_issue_and_overdue_when_past() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 1), 119_000), _inv(date(2026, 10, 1), 50_000)], [], [])
    assert _dates(moves) == [("2026-10-31", 50_000, "factura", False, True), ("2026-12-31", 119_000, "factura", False, False)]


def test_a_factura_with_an_advance_term_and_nothing_paid_splits_in_two() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 1), 101, terms="anticipo_50_factura_30")], [], [])
    assert _dates(moves) == [("2026-12-01", 50, "anticipo", False, True), ("2026-12-31", 51, "saldo", False, False)]


def test_a_factura_with_something_paid_owes_its_balance_at_30_days() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 1), 60_000, paid=60_000, terms="anticipo_50_entrega")], [], [])
    assert _dates(moves) == [("2026-12-31", 60_000, "factura", False, False)]


def test_a_won_case_without_factura_uses_delivery_then_30_days() -> None:
    moves = expected_movements(TODAY, [], [_won(delivery=date(2026, 12, 20))], [])
    assert _dates(moves) == [("2027-01-19", 1_190_000, "factura", True, False)]
    # No delivery day: the win plus 30 days is the assumed delivery.
    assert _dates(expected_movements(TODAY, [], [_won()], [])) == [("2027-01-30", 1_190_000, "factura", True, False)]


def test_a_won_case_with_an_advance_asks_half_at_the_oc_and_the_rest_by_term() -> None:
    moves = expected_movements(TODAY, [], [_won("anticipo_50_factura_30", delivery=date(2026, 12, 20))], [])
    assert _dates(moves) == [("2026-12-01", 595_000, "anticipo", False, True), ("2027-01-19", 595_000, "saldo", True, False)]
    moves = expected_movements(TODAY, [], [_won("anticipo_50_entrega", delivery=date(2026, 12, 20))], [])
    assert _dates(moves) == [("2026-12-01", 595_000, "anticipo", False, True), ("2026-12-20", 595_000, "saldo", True, False)]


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
    assert [(m["date"], m["kind"], m["case_id"] == str(case_id)) for m in mine if m["direction"] == "entra"] == [
        ("2026-12-01", "anticipo", True), ("2026-12-31", "saldo", True)]
    assert any(m["direction"] == "sale" and m["amount_clp"] == 400000 for m in mine)


def test_an_invoiced_advance_stays_on_the_win_day_and_the_rest_is_due_on_delivery() -> None:
    moves = expected_movements(TODAY, [_inv(date(2026, 12, 4), 100, terms="anticipo_50_entrega",
                                            delivery=date(2026, 12, 10), won_on=date(2026, 12, 1))], [], [])
    assert _dates(moves) == [("2026-12-01", 50, "anticipo", False, True), ("2026-12-10", 50, "saldo", False, False)]
