"""Findings of the adversarial review of «Finanzas desde cero», against PostgreSQL (opt-in: `ORIGENLAB_V2_TEST_DSN`).

Three operators, because a transfer is confirmed by someone who neither registered it nor last edited it. Every name,
folio and amount is fictitious.
"""

from __future__ import annotations

import uuid
from datetime import date

import pytest

from origenlab_api.v2.commands import CommandRefused, request_digest
from origenlab_api.v2.finance.commands import (
    ALLOCATE_PARTNER_TRANSFER,
    ATTACH_FINANCE_DOCUMENT,
    CONFIRM_PARTNER_TRANSFER,
    LINK_ORDER_DOCUMENT,
    REMOVE_EXPENSE,
    REMOVE_PARTNER_TRANSFER,
    UPSERT_EXPENSE,
    UPSERT_PARTNER_TRANSFER,
    UPSERT_SUPPLIER_ORDER,
    AllocatePartnerTransferBody,
    ConfirmPartnerTransferBody,
    LinkOrderDocumentBody,
    RemoveExpenseBody,
    RemovePartnerTransferBody,
    UpsertExpenseBody,
    UpsertPartnerTransferBody,
    UpsertSupplierOrderBody,
    validated_finance,
)
from origenlab_api.v2.identity import OperatorIdentity

from v2_command_harness import build_disposable_database, needs_db, runtime_dsn  # noqa: E402

_KEYS = iter(range(1, 1_000_000))
TODAY = date.today()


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
    ids = {}
    for who, name in (("one", "Operadora Uno"), ("two", "Operador Dos"), ("three", "Operadora Tres")):
        [(op,)] = _owner(db, "insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                             "values (gen_random_uuid(), %s, %s, 'admin', 'active') returning id::text", f"{who}-{tag}@example.test", name)
        ids[who] = op
    return {"db": db, **ids}


def _op(world, who="one") -> OperatorIdentity:
    return OperatorIdentity(operator_id=world[who], email_norm=f"{who}@example.test", display_name=who, role="admin", status="active")


def _exec(world, name, fields, digest, who="one"):
    import psycopg

    from origenlab_api.v2.finance.repository import FinanceCommandRepository

    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    return repo.execute(command_name=name, operator=_op(world, who), fields=fields, idempotency_key=f"pytest-review-{next(_KEYS)}", digest=digest)


def _run(world, name, body, who="one"):
    return _exec(world, name, validated_finance(name, body), request_digest(name, body), who)


def _refused(world, name, body, who="one"):
    with pytest.raises(CommandRefused) as exc:
        _run(world, name, body, who)
    return exc.value


def _entrega(world, amount=100_000, who="one", **kw):
    body = dict(partner="sebastian", direction="in", transferred_on=date(2026, 11, 10), amount_clp=amount, note="entrega")
    return _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(**{**body, **kw}), who)


def _edit(world, t, who, version, **kw):
    body = dict(transfer_id=t["transfer_id"], expected_version=version, partner="sebastian", direction="in",
                transferred_on=date(2026, 11, 10), amount_clp=100_000, note="edito")
    return _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(**{**body, **kw}), who)


def _expense(world, amount=40_000):
    return _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), category="servidores", amount_clp=amount, note="gasto"))


def _split(world, t, version, **target):
    return _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=version, note="separo", allocations=[{"amount_clp": 10_000, **target}]))


# ------------------------------------------------------------------ 5. money on rows that are gone

@needs_db
def test_a_split_to_a_removed_expense_is_refused(world) -> None:
    e = _expense(world)
    _run(world, REMOVE_EXPENSE, RemoveExpenseBody(expense_id=e["expense_id"], expected_version=1, reason="duplicado", note="x"))
    t = _entrega(world)
    err = _refused(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=1, note="x", allocations=[{"amount_clp": 10_000, "expense_id": e["expense_id"]}]))
    assert (err.status_code, err.code) == (409, "allocation_target_removed")


@needs_db
def test_an_expense_that_holds_a_split_is_not_removed_and_the_refusal_names_the_entrega(world) -> None:
    e, t = _expense(world), _entrega(world)
    _split(world, t, 1, expense_id=e["expense_id"])
    err = _refused(world, REMOVE_EXPENSE, RemoveExpenseBody(expense_id=e["expense_id"], expected_version=1, reason="no va", note="x"))
    assert (err.status_code, err.code) == (409, "expense_holds_allocation") and t["transfer_id"] in str(err)
    _run(world, ALLOCATE_PARTNER_TRANSFER, AllocatePartnerTransferBody(transfer_id=t["transfer_id"], expected_version=2, note="vacío", allocations=[]))
    assert _run(world, REMOVE_EXPENSE, RemoveExpenseBody(expense_id=e["expense_id"], expected_version=1, reason="no va", note="x"))["version"] == 2


@needs_db
def test_the_partner_of_a_transfer_that_holds_a_split_does_not_change(world) -> None:
    t = _entrega(world)
    _split(world, t, 1, is_retiro=True)
    err = _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, partner="tatiana", direction="in", transferred_on=date(2026, 11, 10),
        amount_clp=100_000, note="x"))
    assert (err.status_code, err.code) == (409, "partner_transfer_has_allocations")


@needs_db
def test_a_document_is_not_attached_to_a_removed_row(world) -> None:
    t = _entrega(world)
    _run(world, REMOVE_PARTNER_TRANSFER, RemovePartnerTransferBody(transfer_id=t["transfer_id"], expected_version=1, reason="dup", note="x"))
    fields = {"subject_kind": "partner_transfer", "subject_id": t["transfer_id"], "kind": "comprobante", "note": "c", "storage_path": f"finance/{'a' * 64}.pdf",
              "sha256": "a" * 64, "content_type": "application/pdf", "byte_size": 9, "original_filename": "c.pdf"}
    with pytest.raises(CommandRefused) as exc:
        _exec(world, ATTACH_FINANCE_DOCUMENT, fields, uuid.uuid4().hex * 2)
    assert (exc.value.status_code, exc.value.code) == (409, "subject_removed")


# ------------------------------------------------------------------ 6. decision 15: neither the registrant nor the last editor confirms

@needs_db
def test_the_last_editor_cannot_confirm_what_he_typed_and_an_edit_clears_the_confirmation(world) -> None:
    t = _entrega(world, who="one")
    edited = _edit(world, t, "two", 1, amount_clp=120_000)
    confirm = lambda who, v: ConfirmPartnerTransferBody(transfer_id=t["transfer_id"], expected_version=v, note="vi el abono")  # noqa: E731
    assert _refused(world, CONFIRM_PARTNER_TRANSFER, confirm("one", 2), "one").code == "confirmation_by_registrant"
    assert _refused(world, CONFIRM_PARTNER_TRANSFER, confirm("two", 2), "two").code == "confirmation_by_registrant"
    done = _run(world, CONFIRM_PARTNER_TRANSFER, confirm("three", edited["version"]), "three")
    assert done["event_type"] == "partner_transfer.confirmed"
    again = _edit(world, t, "one", done["version"], amount_clp=120_000, transfer_notes="solo la nota")
    [(conf, by)] = _owner(world["db"], "select confirmed_at, updated_by_operator_id::text from crm.partner_transfer where id = %s", t["transfer_id"])
    assert conf is None and by == world["one"] and again["version"] == done["version"] + 1  # any edit, even a note, clears it


# ------------------------------------------------------------------ 11. a double click with two keys

@needs_db
def test_an_identical_transfer_a_moment_later_is_refused_with_the_existing_one_unless_confirmed(world) -> None:
    first = _entrega(world, 77_777)
    err = _refused(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(
        partner="sebastian", direction="in", transferred_on=date(2026, 11, 10), amount_clp=77_777, note="entrega"))
    assert (err.status_code, err.code) == (409, "possible_duplicate_transfer") and err.details["transfer_id"] == first["transfer_id"]
    other = _entrega(world, 77_778)  # another amount: not a duplicate
    again = _entrega(world, 77_777, confirm_duplicate=True)
    assert len({first["transfer_id"], other["transfer_id"], again["transfer_id"]}) == 3
    by_two = _entrega(world, 77_777, who="two")  # another person registering the same figure is not the same click
    assert by_two["transfer_id"] != first["transfer_id"]


# ------------------------------------------------------------------ 10. links

def _doc(world, folio, doc_type=33, supplier="Proveedor Enlace", neto=100_000, iva=19_000):
    [(i,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, "
                                 "vat_recoverable, total_amount, classification, source_file_sha256) "
                                 "values (%s, '76111111-1', %s, %s, date '2026-11-05', %s, %s, %s, 'mercaderia', repeat('0', 64)) returning id::text",
                    doc_type, supplier, folio, neto, iva, neto + iva)
    return i


def _order(world, amount=119_000, supplier="Proveedor Enlace"):
    return _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name=supplier, ordered_on=date(2026, 11, 2), amount_original=amount, currency="CLP", note="pedido"))["order_id"]


def _link(world, o, d, **kw):
    return LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind=kw.pop("kind", "factura"), note="es su factura", **kw)


@needs_db
def test_a_credit_note_a_stranger_or_a_total_that_differs_is_not_linked_as_the_invoice_of_an_order(world) -> None:
    o = _order(world)
    credit = _refused(world, LINK_ORDER_DOCUMENT, _link(world, o, _doc(world, 8101, doc_type=61)))
    assert (credit.status_code, credit.code) == (409, "link_document_is_credit_note")
    stranger = _refused(world, LINK_ORDER_DOCUMENT, _link(world, o, _doc(world, 8102, supplier="Otra Empresa")))
    assert (stranger.status_code, stranger.code) == (409, "link_supplier_differs")
    small = _doc(world, 8103, neto=10_000, iva=1_900)
    differs = _refused(world, LINK_ORDER_DOCUMENT, _link(world, o, small))
    assert (differs.status_code, differs.code) == (409, "link_total_differs")
    assert _run(world, LINK_ORDER_DOCUMENT, _link(world, o, small, partial=True))["kind"] == "factura"
    assert _run(world, LINK_ORDER_DOCUMENT, _link(world, o, _doc(world, 8104)))["kind"] == "factura"  # the same total: no flag needed
    assert _refused(world, LINK_ORDER_DOCUMENT, _link(world, o, _doc(world, 8105, doc_type=61), kind="aduana")).code == "link_document_is_credit_note"


# ------------------------------------------------------------------ the same file on two rows

def _attach_fields(kind, subject_id, sha="a" * 64, note="comprobante"):
    return {"subject_kind": kind, "subject_id": subject_id, "kind": "factura", "note": note, "storage_path": f"finance/{sha}.pdf", "sha256": sha,
            "content_type": "application/pdf", "byte_size": 9, "original_filename": "f.pdf"}


@needs_db
def test_one_file_attaches_to_several_rows_and_only_twice_on_the_same_row_is_refused(world) -> None:
    e1, e2 = _expense(world)["expense_id"], _expense(world)["expense_id"]
    first = _exec(world, ATTACH_FINANCE_DOCUMENT, _attach_fields("expense", e1), "1" * 64)
    second = _exec(world, ATTACH_FINANCE_DOCUMENT, _attach_fields("expense", e2), "2" * 64)  # another row, same bytes
    assert first["document"]["document_id"] != second["document"]["document_id"]
    with pytest.raises(CommandRefused) as same:
        _exec(world, ATTACH_FINANCE_DOCUMENT, _attach_fields("expense", e1), "3" * 64)
    assert (same.value.status_code, same.value.code) == (409, "document_already_attached")
    assert _exec(world, ATTACH_FINANCE_DOCUMENT, _attach_fields("expense", e2, "b" * 64, note=None), "4" * 64)["document"]["kind"] == "factura"


@needs_db
def test_what_the_409_of_a_second_attach_really_is_a_reused_idempotency_key(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.repository import FinanceCommandRepository

    e1, e2 = _expense(world)["expense_id"], _expense(world)["expense_id"]
    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    key = "pytest-same-file-key"  # a screen that derives its key from the file hash sends the same key for the same bytes
    repo.execute(command_name=ATTACH_FINANCE_DOCUMENT, operator=_op(world), fields=_attach_fields("expense", e1), idempotency_key=key, digest="1" * 64)
    with pytest.raises(CommandRefused) as exc:
        repo.execute(command_name=ATTACH_FINANCE_DOCUMENT, operator=_op(world), fields=_attach_fields("expense", e2), idempotency_key=key, digest="2" * 64)
    assert exc.value.code == "idempotency_key_reused"


@needs_db
def test_a_company_expense_read_from_the_sii_costs_its_neto_not_the_total_with_recoverable_iva(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.reparto import reparto_total

    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    before = reparto_total(repo)["gastos"]
    ref = f"33:76111111-1:{uuid.uuid4().int % 10**6}"
    [(eid,)] = _owner(world["db"], "insert into crm.expense (month, category, amount_clp, paid_by, source, external_ref, supplier_rut) "
                                   "values (date '2026-11-01', 'otros', 119000, null, 'sii_purchase', %s, '76111111-1') returning id::text", ref)  # an old row: total WITH IVA
    _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, "
                        "total_amount, classification, expense_id, source_file_sha256) values (33, '76111111-1', 'Proveedor Gasto', %s, date '2026-11-05', "
                        "100000, 19000, 119000, 'gasto', %s, repeat('0', 64))", int(ref.split(":")[2]), eid)
    assert reparto_total(repo)["gastos"] - before == 100_000


@needs_db
def test_gastos_and_mi_plata_follow_a_document_to_its_case_through_its_allocation(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.gastos import read_gastos
    from origenlab_api.v2.finance.mi_plata import read_mi_plata
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    tag = uuid.uuid4().hex[:6]
    [(case,)] = _owner(world["db"], "insert into crm.opportunity (title, stage, owner_operator_id) values (%s, 'lead', %s) returning id::text",
                       f"Caso asignado {tag}", world["one"])
    order = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name=f"Proveedor {tag}", ordered_on=date(2026, 11, 2), amount_original=119_000, currency="CLP", note="pedido", opportunity_id=case))["order_id"]
    [(doc,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, "
                                   "total_amount, classification, source_file_sha256) values (33, '76333333-3', %s, 9901, date '2026-11-05', 100000, 19000, "
                                   "119000, 'mercaderia', repeat('0', 64)) returning id::text", f"Proveedor {tag}")
    _owner(world["db"], "insert into crm.purchase_allocation (purchase_document_id, opportunity_id, share, allocated_by_operator_id) values (%s, %s, 1, %s)",
           doc, case, world["one"])
    t = _entrega(world, 500_000, transferred_on=TODAY)
    _split(world, t, 1, purchase_document_id=doc)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    mine = [r for r in read_gastos(repo, None)["rows"] if r["case"] and r["case"]["id"] == case]
    assert len(mine) == 1 and mine[0]["refs"] == {**mine[0]["refs"], "supplier_order_id": order, "purchase_document_ids": [doc]}  # one purchase, one row
    assert mine[0]["total"] == 119_000 and mine[0]["allocated_clp"] == 10_000
    assert {c["case_id"]: c["gastado_clp"] for c in read_mi_plata(repo)["por_caso"]}[case] == 10_000


@needs_db
def test_there_is_no_company_payer_empresa_is_refused_by_every_command(world) -> None:
    from origenlab_api.v2.finance.commands import SET_PAID_BY, SetPaidByBody, UPSERT_EXPENSE, UpsertExpenseBody

    expense = _expense(world)["expense_id"]
    with pytest.raises(CommandRefused) as a:
        _run(world, SET_PAID_BY, SetPaidByBody(subject_kind="expense", subject_id=expense, expected_version=1, paid_by="empresa", note="x"))
    with pytest.raises(CommandRefused) as b:
        _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), category="otros", amount_clp=5, paid_by="empresa", note="x"))
    assert (a.value.status_code, a.value.code) == (422, "paid_by_invalid") and (b.value.status_code, b.value.code) == (422, "expense_paid_by_invalid")
    assert _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), category="otros", amount_clp=5, note="sin pagador"))["expense_id"]


@needs_db
def test_an_expense_keeps_the_day_it_was_paid_and_a_future_day_is_refused(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.gastos import read_gastos
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    made = _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), spent_on=date(2026, 11, 12), category="otros", amount_clp=119_000, note="dia"))
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    mine = [r for r in read_gastos(repo, None)["rows"] if r["refs"]["expense_id"] == made["expense_id"]]
    assert [r["date"] for r in mine] == ["2026-11-12"]
    with pytest.raises(CommandRefused) as late:
        _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=date(2099, 1, 1), spent_on=date(2099, 1, 15), category="otros", amount_clp=1, note="futuro"))
    assert (late.value.status_code, late.value.code) == (422, "expense_in_future")


@needs_db
def test_the_registro_filters_by_operator_kind_and_date_and_pages(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.registro import read_registro

    _expense(world, 41_001)
    _entrega(world, 77_000, transferred_on=TODAY)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    everything = read_registro(repo, None, None, 1000)["items"]
    only_expenses = read_registro(repo, None, None, 1000, event_kind="expense")["items"]
    assert only_expenses and {i["subject"]["kind"] for i in only_expenses} == {"expense"} and len(only_expenses) < len(everything)
    who = only_expenses[0]["who"]
    assert read_registro(repo, None, None, 1000, operator=who[:4].lower())["items"]
    assert read_registro(repo, None, None, 1000, operator="nadie-así")["items"] == []
    assert read_registro(repo, None, None, 1000, date_from=date(2099, 1, 1))["items"] == []
    page1 = read_registro(repo, None, None, 2)
    page2 = read_registro(repo, None, None, 2, offset=2)
    assert len(page1["items"]) == 2 and page1["has_more"] and not {i["at"] + i["event_type"] for i in page1["items"]} & {i["at"] + i["event_type"] for i in page2["items"]}
