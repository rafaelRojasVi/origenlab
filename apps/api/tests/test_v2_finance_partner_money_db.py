"""A purchase document paid with Sebastián's money counts in what he put in, like an order paid by him (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date

import psycopg

from origenlab_api.v2.finance.commands import (
    ADD_ROW_PAYMENT,
    ALLOCATE_PARTNER_TRANSFER,
    REMOVE_ROW_PAYMENT,
    RESTORE_ROW_PAYMENT,
    AddRowPaymentBody,
    AllocatePartnerTransferBody,
    RemoveRowPaymentBody,
    RestoreRowPaymentBody,
)
from origenlab_api.v2.finance.panel import read_panel
from origenlab_api.v2.finance.reads import FinanceReadRepository

from test_v2_finance_review_db import _doc, _entrega, _expense, _owner, _refused, _run, _split, db, needs_db, runtime_dsn, world  # noqa: F401

PAID = date(2026, 12, 10)


def _puso(world) -> int:
    p = read_panel(FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: date(2026, 12, 28)))
    return p["socios"]["sebastian"]["puso_menos_le_volvio"]["clp"]


def _pay(world, doc, amount, **kw):
    body = dict(paid_on=PAID, paid_by="sebastian", with_partner_entrega=True, note="pago",
                lines=[{"subject_kind": "purchase_document", "subject_id": doc, "amount_clp": amount}])
    return _run(world, ADD_ROW_PAYMENT, AddRowPaymentBody(**{**body, **kw}))


def _live_entregas(world, doc):
    return _owner(world["db"], "select t.amount_clp, t.paid_to, t.partner, t.direction, t.confirmed_at is null, a.amount_clp, t.removed_at is not null "
                               "from crm.partner_transfer_allocation a join crm.partner_transfer t on t.id = a.transfer_id "
                               "where a.purchase_document_id = %s and a.removed_at is null order by t.created_at", doc)


@needs_db
def test_paying_a_purchase_document_with_his_money_records_his_entrega_por_confirmar_and_removing_the_payment_takes_it_back(world) -> None:
    doc = _doc(world, 9101, neto=100_000, iva=19_000)  # 119.000 con IVA
    before = _puso(world)
    out = _pay(world, doc, 119_000)
    assert _live_entregas(world, doc) == [(119_000, "proveedor", "partner_b", "in", True, 119_000, False)]  # por confirmar, paid to the supplier
    assert out["partner_transfer_id"] and out["entrega_clp"] == 119_000
    assert _puso(world) == before + 119_000
    gone = _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=out["payment_group"], note="mal anotado"))
    assert gone["removed"] == 1 and _live_entregas(world, doc) == [] and _puso(world) == before
    assert _owner(world["db"], "select removed_at is not null from crm.partner_transfer where id = %s", out["partner_transfer_id"]) == [(True,)]
    _run(world, RESTORE_ROW_PAYMENT, RestoreRowPaymentBody(payment_group=out["payment_group"], note="era buena"))
    assert _live_entregas(world, doc) == [(119_000, "proveedor", "partner_b", "in", True, 119_000, False)] and _puso(world) == before + 119_000


@needs_db
def test_an_entrega_already_split_onto_the_document_is_not_counted_twice(world) -> None:
    doc = _doc(world, 9102, neto=100_000, iva=19_000)
    t = _entrega(world, 80_000)
    _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="separo", allocations=[{"amount_clp": 80_000, "purchase_document_id": doc}]))
    before = _puso(world)  # his 80.000 already counts
    out = _pay(world, doc, 119_000)
    assert out["entrega_clp"] == 39_000 and _puso(world) == before + 39_000  # only what was not yet put in
    assert sorted(x[5] for x in _live_entregas(world, doc)) == [39_000, 80_000]
    _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=out["payment_group"], note="mal"))
    assert [x[5] for x in _live_entregas(world, doc)] == [80_000] and _puso(world) == before  # his own entrega stays
    again = _pay(world, doc, 119_000)  # and a fully covered document adds nothing
    _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=again["payment_group"], note="otra vez"))
    covered = _doc(world, 9103, neto=100_000, iva=19_000)
    t2 = _entrega(world, 119_000)
    _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t2["transfer_id"], expected_version=1, note="separo", allocations=[{"amount_clp": 119_000, "purchase_document_id": covered}]))
    mid = _puso(world)
    none = _pay(world, covered, 119_000)
    assert none["entrega_clp"] == 0 and none["partner_transfer_id"] is None and _puso(world) == mid


@needs_db
def test_the_entrega_is_only_for_his_money_and_only_for_purchase_documents(world) -> None:
    doc = _doc(world, 9104)
    assert _refused(world, ADD_ROW_PAYMENT, AddRowPaymentBody(
        paid_on=PAID, paid_by="tatiana", with_partner_entrega=True, note="x",
        lines=[{"subject_kind": "purchase_document", "subject_id": doc, "amount_clp": 1_000}])).code == "entrega_needs_sebastian"
    gasto = _expense(world)["expense_id"]
    assert _refused(world, ADD_ROW_PAYMENT, AddRowPaymentBody(
        paid_on=PAID, paid_by="sebastian", with_partner_entrega=True, note="x",
        lines=[{"subject_kind": "expense", "subject_id": gasto, "amount_clp": 1_000}])).code == "entrega_needs_purchase_document"
    plain = _run(world, ADD_ROW_PAYMENT, AddRowPaymentBody(  # without the flag the command is what it was: a label
        paid_on=PAID, paid_by="sebastian", note="x", lines=[{"subject_kind": "purchase_document", "subject_id": doc, "amount_clp": 1_000}]))
    assert "partner_transfer_id" not in plain or plain["partner_transfer_id"] is None


@needs_db
def test_a_payment_whose_entrega_was_split_elsewhere_is_not_removed_until_that_is_undone(world) -> None:
    doc = _doc(world, 9105)
    other = _doc(world, 9106)
    out = _pay(world, doc, 50_000)
    t = _owner(world["db"], "select version from crm.partner_transfer where id = %s", out["partner_transfer_id"])[0][0]
    _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=out["partner_transfer_id"], expected_version=t, note="la repartí a otra", allocations=[{"amount_clp": 50_000, "purchase_document_id": other}]))
    assert _refused(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=out["payment_group"], note="x")).code == "payment_entrega_changed"
