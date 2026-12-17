"""«Finanzas desde cero» commands against PostgreSQL, as `origenlab_api` (opt-in: `ORIGENLAB_V2_TEST_DSN`).

Partner transfers (an entrega, a payment back, a retiro), their split into allocations, who paid an order or an
expense, and the document on a finance row. Two operators, because a transfer is confirmed by someone other than
the person who typed it. Every name and amount is fictitious.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest

from origenlab_api.v2.commands import CommandRefused, request_digest
from origenlab_api.v2.finance.commands import (
    ALLOCATE_PARTNER_TRANSFER,
    CONFIRM_PARTNER_TRANSFER,
    REMOVE_FINANCE_DOCUMENT,
    REMOVE_PARTNER_TRANSFER,
    RESTORE_PARTNER_TRANSFER,
    SET_PAID_BY,
    UPSERT_EXPENSE,
    UPSERT_PARTNER_TRANSFER,
    UPSERT_SUPPLIER_ORDER,
    AllocatePartnerTransferBody,
    ConfirmPartnerTransferBody,
    RemoveFinanceDocumentBody,
    RemovePartnerTransferBody,
    RestorePartnerTransferBody,
    SetPaidByBody,
    UpsertExpenseBody,
    UpsertPartnerTransferBody,
    UpsertSupplierOrderBody,
    validated_finance,
)
from origenlab_api.v2.identity import OperatorIdentity

from v2_command_harness import build_disposable_database, needs_db, runtime_dsn  # noqa: E402

_KEYS = iter(range(1, 1_000_000))


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


def _owner(dsn, sql, *params):
    import psycopg

    with psycopg.connect(dsn, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute("set role origenlab_owner")
        cur.execute(sql, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture
def world(db):
    tag = uuid.uuid4().hex[:10]
    ids = []
    for name in ("Operadora Uno", "Operador Dos"):
        [(op,)] = _owner(db, "insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                             "values (gen_random_uuid(), %s, %s, 'admin', 'active') returning id::text",
                         f"{name[-3:].strip().lower()}-{tag}@example.test", name)
        ids.append(op)
    return {"db": db, "one": ids[0], "two": ids[1]}


def _op(world, who="one") -> OperatorIdentity:
    return OperatorIdentity(operator_id=world[who], email_norm=f"{who}@example.test",
                            display_name="Operadora Uno" if who == "one" else "Operador Dos", role="admin", status="active")


def _run(world, name, body, who="one", key=None):
    import psycopg

    from origenlab_api.v2.finance.repository import FinanceCommandRepository

    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    return repo.execute(command_name=name, operator=_op(world, who), fields=validated_finance(name, body),
                        idempotency_key=key or f"pytest-transfer-{next(_KEYS)}", digest=request_digest(name, body))


def _events(world, kind, aggregate_id):
    return _owner(world["db"], "select event_type, payload, actor_operator_id::text from crm.domain_event "
                               "where aggregate_kind = %s and aggregate_id = %s order by seq", kind, aggregate_id)


def _entrega(world, amount=100_000, **kw):
    body = dict(partner="sebastian", direction="in", transferred_on=date(2026, 11, 10), amount_clp=amount, note="entrega")
    return _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(**{**body, **kw}))


def _expense(world, amount=40_000):
    return _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        month=date(2026, 11, 1), category="servidores", amount_clp=amount, note="gasto"))["expense_id"]


def _refused(world, name, body, who="one"):
    with pytest.raises(CommandRefused) as exc:
        _run(world, name, body, who)
    return exc.value.status_code, exc.value.code


# ------------------------------------------------------------------ register, edit, confirm

@needs_db
def test_a_transfer_is_registered_by_the_session_operator_either_direction_and_starts_unconfirmed(world) -> None:
    entrega = _entrega(world)
    assert (entrega["event_type"], entrega["version"]) == ("partner_transfer.registered", 1)
    [(partner, direction, reg, conf)] = _owner(world["db"], "select partner, direction, registered_by_operator_id::text, "
                                               "confirmed_at from crm.partner_transfer where id = %s", entrega["transfer_id"])
    assert (partner, direction, reg, conf) == ("partner_b", "in", world["one"], None)  # Sebastián = partner_b
    back = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        partner="tatiana", direction="out", transferred_on=date(2026, 11, 12), amount_clp=30_000, note="retiro"))
    [(partner,)] = _owner(world["db"], "select partner from crm.partner_transfer where id = %s", back["transfer_id"])
    assert partner == "partner_a"
    [(event, payload, actor)] = _events(world, "partner_transfer", entrega["transfer_id"])
    assert (event, actor, payload["after"]["amount_clp"]) == ("partner_transfer.registered", world["one"], 100_000)


@needs_db
def test_a_transfer_amount_must_be_whole_pesos_above_zero_and_not_in_the_future(world) -> None:
    for amount in (0, -5):
        with pytest.raises(Exception):  # noqa: B017 - pydantic's 422 at the boundary
            UpsertPartnerTransferBody(partner="sebastian", direction="in", transferred_on=date(2026, 11, 10),
                                      amount_clp=amount, note="x")
    with pytest.raises(Exception):  # noqa: B017 - the model refuses a future day (and 1900, a bool or a string for the amount)
        UpsertPartnerTransferBody(partner="sebastian", direction="in", transferred_on=date(2999, 1, 1), amount_clp=10, note="x")
    with pytest.raises(Exception):  # noqa: B017
        UpsertPartnerTransferBody(partner="sebastian", direction="in", transferred_on=date(1900, 1, 1), amount_clp=10, note="x")
    for bad in (True, "100000", 10.5):
        with pytest.raises(Exception):  # noqa: B017
            UpsertPartnerTransferBody(partner="sebastian", direction="in", transferred_on=date(2026, 11, 10), amount_clp=bad, note="x")
    # the database layer still refuses a future day if a body skipped the model
    assert _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody.model_construct(
        partner="sebastian", direction="in", transferred_on=date(2999, 1, 1), amount_clp=10, note="x")) == (422, "date_in_future")


@needs_db
def test_an_edit_needs_the_version_read_and_clears_a_confirmation_it_changes(world) -> None:
    t = _entrega(world)
    _run(world, CONFIRM_PARTNER_TRANSFER, ConfirmPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="vi el comprobante"), who="two")
    edited = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, partner="sebastian", direction="in",
        transferred_on=date(2026, 11, 10), amount_clp=120_000, note="corrijo el monto"))
    assert (edited["event_type"], edited["version"]) == ("partner_transfer.updated", 3)
    [(conf,)] = _owner(world["db"], "select confirmed_at from crm.partner_transfer where id = %s", t["transfer_id"])
    assert conf is None  # what was confirmed is no longer what is stored
    last = _events(world, "partner_transfer", t["transfer_id"])[-1]
    assert (last[0], last[1]["before"]["amount_clp"], last[1]["after"]["amount_clp"]) == ("partner_transfer.updated", 100_000, 120_000)
    assert _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, partner="sebastian", direction="in",
        transferred_on=date(2026, 11, 10), amount_clp=1, note="formulario viejo")) == (409, "stale_version")
    with pytest.raises(CommandRefused) as unversioned:
        validated_finance(UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
            transfer_id=t["transfer_id"], partner="sebastian", direction="in", transferred_on=date(2026, 11, 10),
            amount_clp=1, note="x"))
    assert unversioned.value.code == "expected_version_required"


@needs_db
def test_only_a_different_operator_confirms_and_only_once(world) -> None:
    t = _entrega(world)
    body = ConfirmPartnerTransferBody(transfer_id=t["transfer_id"], expected_version=1, note="ok")
    assert _refused(world, CONFIRM_PARTNER_TRANSFER, body, who="one") == (409, "confirmation_by_registrant")
    done = _run(world, CONFIRM_PARTNER_TRANSFER, body, who="two")
    assert (done["event_type"], done["version"]) == ("partner_transfer.confirmed", 2)
    [(by,)] = _owner(world["db"], "select confirmed_by_operator_id::text from crm.partner_transfer where id = %s", t["transfer_id"])
    assert by == world["two"]
    assert _refused(world, CONFIRM_PARTNER_TRANSFER, ConfirmPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, note="otra vez"), who="two") == (409, "partner_transfer_confirmed")


@needs_db
def test_a_replayed_key_registers_one_transfer(world) -> None:
    body = UpsertPartnerTransferBody(partner="sebastian", direction="in", transferred_on=date(2026, 11, 10),
                                     amount_clp=77_777, note="doble clic")
    first = _run(world, UPSERT_PARTNER_TRANSFER, body, key="pytest-transfer-same")
    again = _run(world, UPSERT_PARTNER_TRANSFER, body, key="pytest-transfer-same")
    assert again["replayed"] is True and again["transfer_id"] == first["transfer_id"]
    assert _owner(world["db"], "select count(*) from crm.partner_transfer where amount_clp = 77777") == [(1,)]


# ------------------------------------------------------------------ remove, restore

@needs_db
def test_a_transfer_is_removed_with_a_reason_and_restored_and_never_lost(world) -> None:
    t = _entrega(world)
    gone = _run(world, REMOVE_PARTNER_TRANSFER, RemovePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, reason="la anoté dos veces", note="x"))
    assert (gone["event_type"], gone["version"]) == ("partner_transfer.removed", 2)
    [(reason, who)] = _owner(world["db"], "select remove_reason, removed_by_operator_id::text from crm.partner_transfer where id = %s", t["transfer_id"])
    assert (reason, who) == ("la anoté dos veces", world["one"])
    assert _refused(world, REMOVE_PARTNER_TRANSFER, RemovePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, reason="otra vez", note="x")) == (409, "partner_transfer_removed")
    assert _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, partner="sebastian", direction="in",
        transferred_on=date(2026, 11, 10), amount_clp=5, note="x")) == (409, "partner_transfer_removed")
    back = _run(world, RESTORE_PARTNER_TRANSFER, RestorePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, note="era buena"))
    assert (back["event_type"], back["version"]) == ("partner_transfer.restored", 3)
    [(removed,)] = _owner(world["db"], "select removed_at from crm.partner_transfer where id = %s", t["transfer_id"])
    assert removed is None
    assert _refused(world, RESTORE_PARTNER_TRANSFER, RestorePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=3, note="x")) == (409, "partner_transfer_not_removed")
    assert [e for e, _p, _a in _events(world, "partner_transfer", t["transfer_id"])] == [
        "partner_transfer.registered", "partner_transfer.removed", "partner_transfer.restored"]


# ------------------------------------------------------------------ the split

def _alloc(**kw):
    return {"amount_clp": 10_000, **kw}


@needs_db
def test_a_split_replaces_the_set_and_refuses_over_allocation(world) -> None:
    t = _entrega(world, 100_000)
    expense = _expense(world)
    order = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Ficticio", ordered_on=date(2026, 11, 2), amount_original=200_000, currency="CLP", note="pedido"))["order_id"]
    first = _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="separo",
        allocations=[_alloc(amount_clp=40_000, expense_id=expense), _alloc(amount_clp=60_000, supplier_order_id=order)]))
    assert (first["event_type"], first["version"], first["allocated_clp"], first["unallocated_clp"]) == (
        "partner_transfer.allocated", 2, 100_000, 0)
    assert _owner(world["db"], "select count(*), sum(amount_clp) from crm.partner_transfer_allocation "
                               "where transfer_id = %s and removed_at is null", t["transfer_id"]) == [(2, 100_000)]
    # A new split replaces the whole set; the old rows stay, removed «reasignada».
    second = _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, note="corrijo", allocations=[_alloc(amount_clp=30_000, is_retiro=True)]))
    assert (second["allocated_clp"], second["unallocated_clp"]) == (30_000, 70_000)
    assert _owner(world["db"], "select count(*) filter (where removed_at is null), count(*) filter (where remove_reason = 'reasignada') "
                               "from crm.partner_transfer_allocation where transfer_id = %s", t["transfer_id"]) == [(1, 2)]
    last = _events(world, "partner_transfer", t["transfer_id"])[-1]
    assert (last[0], len(last[1]["before"]), len(last[1]["after"])) == ("partner_transfer.allocated", 2, 1)
    # Over-allocation: one peso too many.
    assert _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=3, note="x",
        allocations=[_alloc(amount_clp=100_000, expense_id=expense), _alloc(amount_clp=1, is_retiro=True)])) == (422, "allocation_over_transfer")
    assert _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="x", allocations=[])) == (409, "stale_version")
    # Clearing the split is a split too.
    cleared = _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=3, note="vacío", allocations=[]))
    assert cleared["unallocated_clp"] == 100_000


@needs_db
def test_an_allocation_names_exactly_one_target_that_exists_on_a_transfer_that_came_in(world) -> None:
    t = _entrega(world)
    with pytest.raises(CommandRefused) as none:
        validated_finance(ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
            transfer_id=t["transfer_id"], expected_version=1, note="x", allocations=[_alloc()]))
    assert none.value.code == "allocation_target_required"
    with pytest.raises(CommandRefused) as two:
        validated_finance(ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
            transfer_id=t["transfer_id"], expected_version=1, note="x",
            allocations=[_alloc(expense_id=str(uuid.uuid4()), is_retiro=True)]))
    assert two.value.code == "allocation_one_target"
    assert _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="x",
        allocations=[_alloc(expense_id=str(uuid.uuid4()))])) == (404, "allocation_target_not_found")
    out = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        partner="sebastian", direction="out", transferred_on=date(2026, 11, 11), amount_clp=50_000, note="te volvió"))
    assert _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=out["transfer_id"], expected_version=1, note="x", allocations=[_alloc(is_retiro=True)])) == (409, "partner_transfer_not_entrega")


@needs_db
def test_a_transfer_cannot_shrink_below_or_be_removed_while_it_holds_an_allocation(world) -> None:
    t = _entrega(world, 100_000)
    _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="separo", allocations=[_alloc(amount_clp=80_000, is_retiro=True)]))
    assert _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, partner="sebastian", direction="in",
        transferred_on=date(2026, 11, 10), amount_clp=79_999, note="x")) == (409, "transfer_below_allocated")
    assert _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, partner="sebastian", direction="out",
        transferred_on=date(2026, 11, 10), amount_clp=100_000, note="x")) == (409, "partner_transfer_has_allocations")
    ok = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, partner="sebastian", direction="in",
        transferred_on=date(2026, 11, 10), amount_clp=80_000, note="justo lo separado"))
    assert ok["version"] == 3
    assert _refused(world, REMOVE_PARTNER_TRANSFER, RemovePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=3, reason="x", note="x")) == (409, "partner_transfer_has_allocations")


# ------------------------------------------------------------------ who paid

@needs_db
def test_paid_by_is_set_on_an_order_and_on_an_expense_with_before_and_after(world) -> None:
    order = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Ficticio", ordered_on=date(2026, 11, 2), amount_original=90_000, currency="CLP", note="pedido"))
    [(default,)] = _owner(world["db"], "select paid_by from crm.supplier_order where id = %s", order["order_id"])
    assert default is None  # nobody chose yet: the screen says «falta dato», not «empresa»
    done = _run(world, SET_PAID_BY, SetPaidByBody(subject_kind="supplier_order", subject_id=order["order_id"],
                                                  expected_version=1, paid_by="sebastian", note="lo pagó él"))
    assert (done["event_type"], done["version"]) == ("supplier_order.updated", 2)
    [(paid_by,)] = _owner(world["db"], "select paid_by from crm.supplier_order where id = %s", order["order_id"])
    assert paid_by == "partner_b"
    event = _events(world, "supplier_order", order["order_id"])[-1]
    assert (event[1]["before"], event[1]["after"], event[1]["field"]) == (None, "partner_b", "paid_by")
    assert _refused(world, SET_PAID_BY, SetPaidByBody(subject_kind="supplier_order", subject_id=order["order_id"],
                                                      expected_version=1, paid_by="sebastian", note="x")) == (409, "stale_version")
    expense = _expense(world)
    _run(world, SET_PAID_BY, SetPaidByBody(subject_kind="expense", subject_id=expense, expected_version=1,
                                           paid_by="tatiana", note="la pagó ella"))
    [(paid_by,)] = _owner(world["db"], "select paid_by from crm.expense where id = %s", expense)
    assert paid_by == "partner_a"
    assert _refused(world, SET_PAID_BY, SetPaidByBody(subject_kind="expense", subject_id=str(uuid.uuid4()),
                                                      expected_version=1, paid_by="sebastian", note="x")) == (404, "subject_not_found")


# ------------------------------------------------------------------ documents

def _doc_fields(subject_kind, subject_id, sha="a" * 64):
    return {"subject_kind": subject_kind, "subject_id": subject_id, "kind": "comprobante", "note": "comprobante del banco",
            "storage_path": f"finance/{sha}.pdf", "sha256": sha, "content_type": "application/pdf", "byte_size": 1234,
            "original_filename": "comprobante.pdf"}


def _attach(world, fields, who="one"):
    import psycopg

    from origenlab_api.v2.finance.commands import ATTACH_FINANCE_DOCUMENT
    from origenlab_api.v2.finance.repository import FinanceCommandRepository

    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    return repo.execute(command_name=ATTACH_FINANCE_DOCUMENT, operator=_op(world, who), fields=fields,
                        idempotency_key=f"pytest-transfer-{next(_KEYS)}", digest=uuid.uuid4().hex * 2)


@needs_db
def test_a_document_attaches_to_any_finance_row_once_and_is_removed_with_a_reason(world) -> None:
    t = _entrega(world)
    doc = _attach(world, _doc_fields("partner_transfer", t["transfer_id"]))["document"]
    assert doc["subject_kind"] == "partner_transfer" and doc["sha256"] == "a" * 64
    with pytest.raises(CommandRefused) as dup:
        _attach(world, _doc_fields("partner_transfer", t["transfer_id"]))
    assert (dup.value.status_code, dup.value.code) == (409, "document_already_attached")
    with pytest.raises(CommandRefused) as missing:
        _attach(world, _doc_fields("expense", str(uuid.uuid4()), "b" * 64))
    assert (missing.value.status_code, missing.value.code) == (404, "subject_not_found")
    attached = _events(world, "finance_document", doc["document_id"])
    assert (attached[0][0], attached[0][1]["subject_id"]) == ("finance_document.attached", t["transfer_id"])

    gone = _run(world, REMOVE_FINANCE_DOCUMENT, RemoveFinanceDocumentBody(document_id=doc["document_id"], note="era de otro pago"))
    assert gone["document"]["remove_reason"] == "era de otro pago"
    assert _refused(world, REMOVE_FINANCE_DOCUMENT, RemoveFinanceDocumentBody(
        document_id=doc["document_id"], note="otra vez")) == (409, "document_already_removed")
    # The same bytes may be attached again after a removal.
    assert _attach(world, _doc_fields("partner_transfer", t["transfer_id"]))["document"]["document_id"] != doc["document_id"]
    for kind, table in (("expense", "crm.expense"), ("supplier_order", "crm.supplier_order")):
        [(subject,)] = _owner(world["db"], f"select id::text from {table} limit 1") or [(None,)]
        if subject:
            assert _attach(world, _doc_fields(kind, subject, "c" * 64))["document"]["subject_kind"] == kind


# ------------------------------------------------------------------ the reads over the same rows

@needs_db
def test_the_reads_show_a_transfer_its_split_its_document_and_its_history_and_the_workbook_opens(world) -> None:
    import io

    import psycopg
    from openpyxl import load_workbook

    from origenlab_api.v2.finance.export import read_export
    from origenlab_api.v2.finance.gastos import read_compras, read_gastos
    from origenlab_api.v2.finance.mi_plata import read_mi_plata
    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.registro import read_registro

    today = datetime.now(ZoneInfo("America/Santiago")).date()  # the commands judge «future» by Chile's day, not the machine's
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: today)
    order = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Lectura", ordered_on=today, amount_original=119_000, currency="CLP", note="pedido de lectura"))
    expense = _expense(world, 40_000)
    t = _entrega(world, 100_000, transferred_on=today)
    _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="separo", allocations=[
            _alloc(amount_clp=60_000, supplier_order_id=order["order_id"]), _alloc(amount_clp=10_000, expense_id=expense)]))
    _attach(world, _doc_fields("partner_transfer", t["transfer_id"], "d" * 64))
    _attach(world, _doc_fields("supplier_order", order["order_id"], "e" * 64))
    _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        partner="sebastian", direction="out", transferred_on=today, amount_clp=25_000, note="te volvió"))

    mi = read_mi_plata(repo)
    mine = next(x for x in mi["transfers"] if x["id"] == t["transfer_id"])
    assert (mine["allocated_clp"], mine["por_separar_clp"], mine["status"], len(mine["documents"])) == (70_000, 30_000, "por_confirmar", 1)
    assert [a["target"]["kind"] for a in mine["allocations"]] == ["supplier_order", "expense"]
    f = mi["figures"]
    assert f["entregado"] == f["separado"] + f["por_separar"] and f["te_volvio"] >= 25_000
    assert not any(a["expense_id"] == expense for a in mi["alerts"])  # the entrega is still por_confirmar: it counts as money nowhere

    gas = read_gastos(repo, None)
    row = next(r for r in gas["rows"] if r["refs"]["supplier_order_id"] == order["order_id"])
    assert (row["total"], row["neto"], row["iva"], row["allocated_clp"], row["pending_clp"], len(row["documents"])) == (119_000, 100_000, 19_000, 0, 119_000, 1)  # unconfirmed entrega: nothing counted
    exp = next(r for r in gas["rows"] if r["refs"]["expense_id"] == expense)
    assert (exp["kind"], exp["total"], exp["neto"], exp["allocated_clp"]) == ("empresa", 40_000, None, 0)
    assert read_compras(repo, f"{today:%Y}")["totals"]["count"] == len(read_compras(repo, f"{today:%Y}")["rows"])  # answers with no SII documents

    reg = read_registro(repo, "partner_transfer", t["transfer_id"])
    assert [i["what"] for i in reg["items"]][-1] == "Registró una transferencia"
    assert {"Repartió una entrega", "Adjuntó un documento"} <= {i["what"] for i in reg["items"]}
    assert len(read_registro(repo, None, None)["items"]) >= len(reg["items"])

    wb = load_workbook(io.BytesIO(read_export(repo, None)))
    assert "Registro" in wb.sheetnames and wb["Gastos"].max_row >= 3
