"""Round 11: the answers to the CodeRabbit questions that were real, and the proofs for the ones about the three migrations (opt-in: `ORIGENLAB_V2_TEST_DSN`)."""

from __future__ import annotations

import threading
from datetime import date

import psycopg

from origenlab_api.v2.finance.commands import (
    ADD_ROW_PAYMENT,
    ALLOCATE_PARTNER_TRANSFER,
    ATTACH_FINANCE_DOCUMENT,
    CEDE_INVOICE,
    LINK_ORDER_DOCUMENT,
    RECORD_CESSION_PAYOUT,
    RECORD_CESSION_RELEASE,
    REMOVE_CESSION_PAYOUT,
    REMOVE_ROW_PAYMENT,
    REMOVE_SUPPLIER_ORDER,
    UPSERT_EXPENSE,
    UPSERT_PARTNER_TRANSFER,
    AddRowPaymentBody,
    AllocatePartnerTransferBody,
    CedeInvoiceBody,
    LinkOrderDocumentBody,
    RecordCessionPayoutBody,
    RecordCessionReleaseBody,
    RemoveCessionPayoutBody,
    RemoveRowPaymentBody,
    RemoveSupplierOrderBody,
    UpsertExpenseBody,
    UpsertPartnerTransferBody,
)

from test_v2_finance_cession_db import _cede, _invoice, _refused as _cession_refused, _run as _cession_run  # noqa: F401
from test_v2_finance_review_db import (  # noqa: F401
    _attach_fields, _doc, _entrega, _exec, _expense, _order, _owner, _refused, _run, db, needs_db, runtime_dsn,
)
from test_v2_finance_review_db import world as _review_world  # noqa: F401

import pytest


@pytest.fixture
def world(_review_world):  # both helper families: `one` for the review helpers, `op` / `tag` for the cession ones
    return {**_review_world, "op": _review_world["one"], "tag": _review_world["one"][:8]}


DAY = date(2026, 11, 6)


def _expense_row(world, expense_id):
    [row] = _owner(world["db"], "select spent_on, paid_by, amount_clp, version from crm.expense where id = %s", expense_id)
    return row


# ---- Q7, Q14: editing only the amount keeps the recorded day and the payer, and the event does not say the payer was cleared
@needs_db
def test_an_amount_only_edit_of_an_expense_keeps_its_day_and_its_payer(world) -> None:
    e = _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), spent_on=date(2026, 11, 18), category="servidores", amount_clp=40_000, paid_by="sebastian", note="gasto"))
    _run(world, UPSERT_EXPENSE, UpsertExpenseBody(expense_id=e["expense_id"], expected_version=1, month=date(2026, 11, 1), category="servidores", amount_clp=45_000, note="monto"))
    spent_on, paid_by, amount, _v = _expense_row(world, e["expense_id"])
    assert (spent_on, paid_by, amount) == (date(2026, 11, 18), "partner_b", 45_000)
    [(payload,)] = _owner(world["db"], "select payload from crm.domain_event where aggregate_id = %s and event_type = 'expense.updated'", e["expense_id"])
    assert payload["after"]["paid_by"] == "partner_b" == payload["before"]["paid_by"]


# ---- Q10: Tatiana's aporte is not split into expenses (it would be credited to Sebastián)
@needs_db
def test_only_sebastians_entrega_is_split_not_tatianas_aporte(world) -> None:
    t = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(partner="tatiana", direction="in", transferred_on=DAY, amount_clp=100_000, note="aporte"))
    e = _expense(world)
    err = _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="x", allocations=[{"amount_clp": 10_000, "expense_id": e["expense_id"]}]))
    assert (err.status_code, err.code) == (409, "allocation_not_sebastian")


# ---- Q16: a removed supplier order takes neither a split nor a document link
@needs_db
def test_a_removed_supplier_order_takes_no_split_and_no_link(world) -> None:
    o = _order(world)
    _run(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=1, note="duplicado"))
    t = _entrega(world)
    err = _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="x", allocations=[{"amount_clp": 10_000, "supplier_order_id": o}]))
    assert (err.status_code, err.code) == (409, "allocation_target_removed")
    err = _refused(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=_doc(world, 8801), kind="distinta", note="x"))
    assert (err.status_code, err.code) == (409, "supplier_order_removed")


# ---- Q19: two lines of one row in one payment are not two payments that each "fit"
@needs_db
def test_one_payment_cannot_carry_the_same_row_twice(world) -> None:
    e = _expense(world, amount=100_000)["expense_id"]
    lines = [{"subject_kind": "expense", "subject_id": e, "amount_clp": 60_000}, {"subject_kind": "expense", "subject_id": e.upper(), "amount_clp": 60_000}]
    err = _refused(world, ADD_ROW_PAYMENT, AddRowPaymentBody(paid_on=DAY, lines=lines, note="doble"))
    assert err.code in ("duplicate_payment_line", "validation_error") or err.status_code == 422
    assert _owner(world["db"], "select count(*) from crm.row_payment where subject_id = %s", e) == [(0,)]


# ---- Q39: removing a payment removes every row of its group (the group is the payment); the two rows then owe again
@needs_db
def test_removing_a_payment_that_paid_two_rows_removes_both_lines(world) -> None:
    a, b = _expense(world, amount=30_000)["expense_id"], _expense(world, amount=20_000)["expense_id"]
    paid = _run(world, ADD_ROW_PAYMENT, AddRowPaymentBody(paid_on=DAY, note="una transferencia", lines=[
        {"subject_kind": "expense", "subject_id": a, "amount_clp": 30_000}, {"subject_kind": "expense", "subject_id": b, "amount_clp": 20_000}]))
    out = _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=paid["payment_group"], note="mal"))
    assert out["removed"] == 2
    assert _owner(world["db"], "select count(*) from crm.row_payment where payment_group = %s and removed_at is null", paid["payment_group"]) == [(0,)]


# ---- Q38: an explicit «empresa» payer is refused with a plain message, and leaving it out stores nobody
@needs_db
def test_the_empresa_payer_is_refused_clearly_and_omitting_it_stores_null(world) -> None:
    err = _refused(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), category="servidores", amount_clp=1_000, paid_by="empresa", note="x"))
    assert (err.status_code, err.code) == (422, "expense_paid_by_invalid") and "Sebastián o Tatiana" in str(err)
    e = _expense(world)
    assert _expense_row(world, e["expense_id"])[1] is None


# ---- Q37: an SII notice kept as text goes in as a comprobante; with any other kind the database refuses it
@needs_db
def test_a_text_notice_attaches_to_a_cession_as_a_comprobante_only(world) -> None:
    inv = _invoice(world, folio=9401)
    c = _cede(world, inv)
    sha = "b" * 64
    fields = {**_attach_fields("invoice_cession", c["cession_id"], sha), "kind": "comprobante", "storage_path": f"finance/{sha}.txt", "content_type": "text/plain", "original_filename": "aviso.txt"}
    done = _exec(world, ATTACH_FINANCE_DOCUMENT, fields, "3" * 64)
    assert done["document"]["content_type"] == "text/plain" and done["document"]["kind"] == "comprobante"
    other = {**fields, "kind": "otro", "sha256": "c" * 64, "storage_path": f"finance/{'c' * 64}.txt"}
    try:
        _exec(world, ATTACH_FINANCE_DOCUMENT, other, "4" * 64)
    except Exception as exc:  # the content-type check of the migration, not a silent store
        assert "content_type" in str(exc) or "check" in str(exc).lower()
    else:
        raise AssertionError("a text notice must only be a comprobante")


# ---- Q35/Q36: the cession amount never exceeds the invoice; two releases never exceed the retention (the cession row is locked)
@needs_db
def test_a_cession_cannot_exceed_the_invoice_and_releases_cannot_exceed_the_retention(world) -> None:
    inv = _invoice(world, folio=9402, total=100)
    err = _cession_refused(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=inv, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="Factoring Ficticio SpA", amount_ceded=101, note="x"))
    assert err == (409, "amount_exceeds_invoice")
    c = _cession_run(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=inv, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="Factoring Ficticio SpA", amount_ceded=100, note="x"))
    _cession_run(world, RECORD_CESSION_PAYOUT, RecordCessionPayoutBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 7), amount_received=60, retained_amount=40, note="liquidación"))
    _cession_run(world, RECORD_CESSION_RELEASE, RecordCessionReleaseBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 8), amount_received=25, note="libera"))
    assert _cession_refused(world, RECORD_CESSION_RELEASE, RecordCessionReleaseBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 8), amount_received=25, note="otra"))[1] == "release_exceeds_retention"


# ---- Q20: removing a payout waits for the cession lock a release holds, so a release never rests on a payout that is going away
@needs_db
def test_removing_a_payout_takes_the_cession_lock(world) -> None:
    inv = _invoice(world, folio=9403, total=100)
    c = _cession_run(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=inv, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="Factoring Ficticio SpA", note="x"))
    p = _cession_run(world, RECORD_CESSION_PAYOUT, RecordCessionPayoutBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 7), amount_received=60, retained_amount=40, note="liquidación"))
    holder = psycopg.connect(runtime_dsn(world["db"]), autocommit=False)
    try:
        holder.execute("select 1 from crm.invoice_cession where id = %s for update", (c["cession_id"],))  # a release in flight
        done = threading.Event()

        def remove() -> None:
            _cession_run(world, REMOVE_CESSION_PAYOUT, RemoveCessionPayoutBody(payout_id=p["payout_id"], note="mal"))
            done.set()

        th = threading.Thread(target=remove, daemon=True)
        th.start()
        assert not done.wait(1.0), "the removal must wait for the cession lock"
        holder.rollback()
        assert done.wait(10.0)
    finally:
        holder.close()


# ---- Q1/Q8: every statement of one read sees one snapshot
@needs_db
def test_the_statements_of_one_read_share_one_snapshot(world) -> None:
    from origenlab_api.v2.connection_pool import read_only_transaction

    writer = psycopg.connect(runtime_dsn(world["db"]), autocommit=True)
    reader = psycopg.connect(runtime_dsn(world["db"]), autocommit=False)
    try:
        with read_only_transaction(reader, 5_000) as cur:
            cur.execute("select count(*) from crm.expense")
            before = cur.fetchone()[0]
            _owner(world["db"], "insert into crm.expense (month, category, amount_clp, source, created_by_operator_id) values (date '2026-11-01', 'servidores', 1, 'manual', %s)", world["one"])
            cur.execute("select count(*) from crm.expense")
            assert cur.fetchone()[0] == before
    finally:
        writer.close()
        reader.close()


# ---- Q23: a credit note on a ceded invoice does not ask the seller to give back a client payment the ledger ignores
@needs_db
def test_a_credit_note_on_a_ceded_invoice_returns_nothing_from_an_ignored_client_payment(world) -> None:
    from test_v2_finance_cession_db import _row

    inv = _invoice(world, folio=9404, total=119_000)
    _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, date '2026-11-20', 119000, %s)", inv, world["op"])
    _cede(world, inv)
    _invoice(world, folio=9405, total=119_000, doc_type=61, ref=(33, 9404))
    note = _row(world, 9405)
    assert note["devuelve_clp"] == 0 and "nota_sobre_factura_cedida" in note["alertas"]
