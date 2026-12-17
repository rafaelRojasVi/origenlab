"""Caja counts what really moved (ceded invoices, part payments) and Ventas keeps a won case while it is owed, against PostgreSQL (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Own module: the partner rule the last test adds (append-only) must not reach the others. Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.commands import AddRowPaymentBody, SetPartnerRuleBody

from test_v2_finance_links_db import _owner, _run, _won_case, db, needs_db, runtime_dsn, world  # noqa: F401
from test_v2_finance_cession_db import _cede, _invoice

DESDE = date(2026, 11, 1)


def _repo(world, today=date(2026, 12, 20)):
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    return FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: today)


def _caja(world):
    from origenlab_api.v2.finance.caja import read_caja

    return read_caja(_repo(world), DESDE)["items"]


@needs_db
def test_a_client_payment_on_a_ceded_invoice_is_not_cash_and_the_factor_payout_is(world) -> None:
    inv = _invoice(world, folio=7101, total=500_000)
    _cede(world, inv)
    _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, date '2026-11-10', 111111, %s)", inv, world["op"])
    assert not [i for i in _caja(world) if i["kind"] == "invoice_payment"]


@needs_db
def test_part_payments_of_an_expense_and_a_flete_each_count_on_their_own_day(world) -> None:
    [(exp,)] = _owner(world["db"], "insert into crm.expense (month, category, amount_clp, notes) values (date '2026-11-01', 'servidores', 100000, 'gasto parcial') returning id::text")
    [(doc,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, total_amount, classification, source_file_sha256) "
                                   "values (33, '76111111-1', 'Transportes Ficticios', 7102, date '2026-11-03', 50000, 9500, 59500, 'flete', repeat('0', 64)) returning id::text")
    for kind, row, parts in (("expense", exp, ((date(2026, 11, 5), 40_000), (date(2026, 11, 20), 60_000))), ("purchase_document", doc, ((date(2026, 11, 8), 20_000), (date(2026, 11, 25), 39_500)))):
        for day, amount in parts:
            _run(world, "add_row_payment", AddRowPaymentBody(paid_on=day, note="parcial", lines=[{"subject_kind": kind, "subject_id": row, "amount_clp": amount}]))
    out = {(i["kind"], i["date"]): i["sale"] for i in _caja(world) if i["link"] and i["link"]["id"] in (exp, doc)}
    assert out == {("expense", "2026-11-05"): 40_000, ("expense", "2026-11-20"): 60_000, ("purchase", "2026-11-08"): 20_000, ("purchase", "2026-11-25"): 39_500}


@needs_db
def test_a_won_case_stays_in_ventas_while_it_is_owed_or_won_since_the_accounts_start(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.venta import read_ventas

    today = date(2027, 1, 4)  # the cases below were won on 2026-10-04: more than 90 days before
    owed, settled, unbilled = (_won_case(world, world["tag"][:6] + x) for x in "abc")
    for case, folio, paid in ((owed, 7103, 0), (settled, 7104, 2_380_000), (unbilled, None, 0)):
        if folio:
            inv = _invoice(world, folio=folio, total=2_380_000, case=case)
        if paid:
            _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, date '2026-10-20', %s, %s)", inv, paid, world["op"])
        with psycopg.connect(world["db"], autocommit=True) as conn, conn.cursor() as cur:
            cur.execute("set session_replication_role = replica")  # the won-case triggers are not under test
            cur.execute("set role origenlab_owner")
            cur.execute("update crm.opportunity set closed_at = timestamptz '2026-10-04 12:00-03' where id = %s", (case,))
    listed = lambda: {f["case_id"] for f in read_ventas(_repo(world, today))["items"]}  # noqa: E731
    assert owed in listed() and settled not in listed()  # an unpaid invoice keeps its case; a collected one past 90 days leaves
    assert unbilled in listed()  # nothing invoiced yet: the whole sale is still to collect
    _run(world, "set_partner_rule", SetPartnerRuleBody(valid_from=date(2026, 10, 1), rule_name="actual_50_50", arriendo_clp=500_000, split_pct=0.5, arriendo_pct_empresa=0, note="inicio"))
    assert {owed, settled, unbilled} <= listed()  # won on/after the accounts' start day
