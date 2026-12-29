"""«Finanzas» commands and reads against PostgreSQL, as `origenlab_api` (opt-in: `ORIGENLAB_V2_TEST_DSN`).

The four commands run end to end through `FinanceCommandRepository` — receipt, row and event in one
transaction — in a disposable database migrated to head (`tests/v2_command_harness.py`): until
migration 20261122100000 every one of them failed the `crm.domain_event` checks. An update writes
only at the version it was read at. The reads take a fixed Santiago day (`clock`), never the real
one. Every name, RUT and amount is fictitious.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest

from origenlab_api.v2.commands import CommandRefused, request_digest
from origenlab_api.v2.finance.commands import (
    ALLOCATE_PURCHASE,
    IMPORT_SII_GIROS,
    REMOVE_PURCHASE_ALLOCATION,
    RECLASSIFY_PURCHASE,
    AllocatePurchaseBody,
    ReclassifyPurchaseBody,
    ImportSiiGirosBody,
    RemovePurchaseAllocationBody,
    RECORD_TAX_PERIOD,
    REMOVE_EXPENSE,
    SET_MONTHLY_TARGET,
    SET_PARTNER_RULE,
    UPSERT_EXPENSE,
    UPSERT_SUPPLIER_ORDER,
    RecordTaxPeriodBody,
    RemoveExpenseBody,
    SetMonthlyTargetBody,
    SetPartnerRuleBody,
    UpsertExpenseBody,
    UpsertSupplierOrderBody,
    validated_finance,
)
from origenlab_api.v2.identity import OperatorIdentity

from v2_command_harness import build_disposable_database, needs_db, runtime_dsn  # noqa: E402

TODAY = date(2026, 11, 20)  # the Santiago day every read here is asked about
_FOLIOS = iter(range(50_000, 1_000_000))
_KEYS = iter(range(1, 1_000_000))
SANTIAGO_NOON = timezone(timedelta(hours=-3))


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
    """An admin operator, and empty finance and invoice tables (each test counts its own rows)."""
    for table, trigger in (("crm.invoice_payment", "invoice_payment_never_deleted"),
                           ("crm.invoice", "invoice_never_deleted")):
        _owner(db, f"alter table {table} disable trigger {trigger}")
        _owner(db, f"delete from {table}")
        _owner(db, f"alter table {table} enable trigger {trigger}")
    _owner(db, "alter table crm.purchase_allocation disable trigger purchase_allocation_never_deleted")
    _owner(db, "delete from crm.purchase_allocation")
    _owner(db, "alter table crm.purchase_allocation enable trigger purchase_allocation_never_deleted")
    _owner(db, "alter table crm.purchase_document disable trigger purchase_document_never_deleted")
    _owner(db, "delete from crm.purchase_document")
    _owner(db, "alter table crm.purchase_document enable trigger purchase_document_never_deleted")
    _owner(db, "alter table crm.tax_giro disable trigger tax_giro_never_deleted")
    _owner(db, "delete from crm.tax_giro")
    _owner(db, "alter table crm.tax_giro enable trigger tax_giro_never_deleted")
    _owner(db, "delete from crm.tax_period")
    _owner(db, "delete from crm.supplier_order")
    _owner(db, "delete from crm.expense")
    tag = uuid.uuid4().hex[:10]
    [(operator_id,)] = _owner(db, "insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                                  "values (gen_random_uuid(), %s, 'Administradora Ficticia', 'admin', 'active') "
                                  "returning id::text", f"admin-{tag}@example.test")
    return {"db": db, "operator_id": operator_id, "tag": tag}


def _operator(world) -> OperatorIdentity:
    return OperatorIdentity(operator_id=world["operator_id"], email_norm="admin@example.test",
                            display_name="Administradora Ficticia", role="admin", status="active")


def _run(world, name, body):
    import psycopg

    from origenlab_api.v2.finance.repository import FinanceCommandRepository

    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    return repo.execute(command_name=name, operator=_operator(world), fields=validated_finance(name, body),
                        idempotency_key=f"pytest-finance-{next(_KEYS)}", digest=request_digest(name, body))


def _reads(world):
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    return FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)


def _events(world, kind, aggregate_id):
    return _owner(world["db"], "select event_type, payload from crm.domain_event "
                               "where aggregate_kind = %s and aggregate_id = %s order by seq", kind, aggregate_id)


# ------------------------------------------------------------------ the four commands


def test_the_register_month_comes_from_the_file_name_and_only_from_a_real_rcv_name() -> None:
    from origenlab_api.v2.finance.sii_compras import register_period

    assert register_period("RCV_COMPRA_REGISTRO_76000000-0_202610.csv") == "2026-10-01"
    assert register_period("compras.csv") is None and register_period("RCV_COMPRA_202613.csv") is None and register_period(None) is None


@needs_db
def test_an_upload_stores_the_register_month_and_a_second_upload_fills_in_the_one_that_was_missing(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.commands import IMPORT_SII_PURCHASES
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.finance.sii_compras import parse_purchase_register

    csv = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;Monto IVA Recuperable;Monto Iva No Recuperable;Monto Total\n"
           "1;33;Del Giro;76.543.211-8;Equipos Cientificos Periodo SpA;55001;28/09/2026;0;100000;19000;0;119000\n").encode()
    parsed = parse_purchase_register(csv)
    base = {"expenses": [e.as_fields() for e in parsed.expenses], "skipped": parsed.skipped,
            "documents": [d.as_fields() for d in parsed.documents], "sha256": "1" * 64, "note": "prueba"}
    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))

    def upload(period, digest):
        return repo.execute(command_name=IMPORT_SII_PURCHASES, operator=_operator(world), fields={**base, "register_period": period},
                            idempotency_key=f"pytest-finance-{next(_KEYS)}", digest=digest * 64)

    def stored():
        return _owner(world["db"], "select sii_period::text from crm.purchase_document where folio = 55001")

    upload(None, "a")
    assert stored() == [(None,)]  # dated September, register month unknown: the IVA read falls back to September
    upload("2026-10-01", "b")
    assert stored() == [("2026-10-01",)]  # filed in October's register
    upload("2026-11-01", "c")
    assert stored() == [("2026-10-01",)]  # a known register month is never rewritten


@needs_db
def test_a_fee_expense_keeps_its_withholding_and_sin_iva_and_the_withholding_never_passes_the_amount(world) -> None:
    created = _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        month=date(2026, 11, 1), category="honorarios", amount_clp=100_000, retencion_clp=15_250, sin_iva=True, note="boleta de honorarios"))
    assert _owner(world["db"], "select retencion_clp, sin_iva from crm.expense where id = %s", created["expense_id"]) == [(15_250, True)]
    with pytest.raises(CommandRefused) as refused:
        validated_finance(UPSERT_EXPENSE, UpsertExpenseBody(month=date(2026, 11, 1), category="honorarios", amount_clp=100_000, retencion_clp=100_001, note="x"))
    assert refused.value.code == "expense_retencion_above_amount"


@needs_db
def test_an_expense_is_recorded_and_updated_only_at_the_version_read(world) -> None:
    created = _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        month=date(2026, 11, 1), category="servidores", amount_clp=45000, paid_by=None, note="hosting"))
    assert (created["event_type"], created["version"]) == ("expense.created", 1)
    [(event, payload)] = _events(world, "expense", created["expense_id"])
    assert (event, payload["amount_clp"]) == ("expense.created", 45000)

    updated = _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        expense_id=created["expense_id"], expected_version=1, month=date(2026, 11, 1), category="servidores",
        amount_clp=50000, note="subió"))
    assert (updated["event_type"], updated["version"]) == ("expense.updated", 2)

    # A form opened before that save is stale: it writes nothing.
    with pytest.raises(CommandRefused) as stale:
        _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
            expense_id=created["expense_id"], expected_version=1, month=date(2026, 11, 1), category="otros",
            amount_clp=1000, note="formulario viejo"))
    assert (stale.value.status_code, stale.value.code) == (409, "stale_version")
    [(amount, category, version)] = _owner(world["db"], "select amount_clp, category, version from crm.expense "
                                                        "where id = %s", created["expense_id"])
    assert (amount, category, version) == (50000, "servidores", 2)

    with pytest.raises(CommandRefused) as unversioned:
        validated_finance(UPSERT_EXPENSE, UpsertExpenseBody(
            expense_id=created["expense_id"], month=date(2026, 11, 1), category="otros", amount_clp=1, note="x"))
    assert (unversioned.value.status_code, unversioned.value.code) == (422, "expected_version_required")


@needs_db
def test_a_removed_expense_stays_but_counts_nowhere_and_an_upload_does_not_bring_it_back(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.commands import IMPORT_SII_PURCHASES
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.finance.sii_compras import parse_purchase_register

    csv = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Total\n"
           "1;33;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;98765;09/11/2026;450000\n").encode()
    parsed = parse_purchase_register(csv)
    fields = {"expenses": [e.as_fields() for e in parsed.expenses], "skipped": parsed.skipped,
              "documents": [d.as_fields() for d in parsed.documents], "sha256": "0" * 64, "note": "prueba"}
    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))

    def upload():
        return repo.execute(command_name=IMPORT_SII_PURCHASES, operator=_operator(world), fields=dict(fields),
                            idempotency_key=f"pytest-finance-{next(_KEYS)}", digest="e" * 64)

    assert upload()["added"] == 1
    [(expense_id,)] = _owner(world["db"], "select id::text from crm.expense where external_ref = %s",
                             "33:76543210-K:98765")
    assert [e["expense_id"] for e in _reads(world).expenses(month="2026-11-01")["items"]] == [expense_id]

    with pytest.raises(CommandRefused) as stale:
        _run(world, REMOVE_EXPENSE, RemoveExpenseBody(expense_id=expense_id, expected_version=7, reason="x", note="x"))
    assert (stale.value.status_code, stale.value.code) == (409, "stale_version")

    removed = _run(world, REMOVE_EXPENSE, RemoveExpenseBody(
        expense_id=expense_id, expected_version=1, reason="Mercadería para reventa", note="x"))
    assert (removed["event_type"], removed["version"]) == ("expense.removed", 2)
    assert _reads(world).expenses(month="2026-11-01")["items"] == []
    [(reason, who)] = _owner(world["db"], "select remove_reason, removed_by_operator_id from crm.expense where id = %s",
                             expense_id)
    assert (reason, str(who)) == ("Mercadería para reventa", str(world["operator_id"]))
    assert [e for e, _ in _events(world, "expense", expense_id)][-1] == "expense.removed"

    for name, body in (
        (REMOVE_EXPENSE, RemoveExpenseBody(expense_id=expense_id, expected_version=2, reason="otra vez", note="x")),
        (UPSERT_EXPENSE, UpsertExpenseBody(expense_id=expense_id, expected_version=2, month=date(2026, 11, 1),
                                           category="otros", amount_clp=1, note="x")),
    ):
        with pytest.raises(CommandRefused) as again:
            _run(world, name, body)
        assert (again.value.status_code, again.value.code) == (409, "expense_removed")

    assert upload()["already_on_record"] == 1
    assert _owner(world["db"], "select count(*) from crm.expense where external_ref = %s", "33:76543210-K:98765") == [(1,)]


@needs_db
def test_a_sii_purchase_register_adds_each_document_once(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.commands import IMPORT_SII_PURCHASES
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.finance.sii_compras import parse_purchase_register

    csv = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;"
           "Monto IVA Recuperable;Monto Iva No Recuperable;Monto Total\n"
           "1;33;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;98765;09/10/2026;0;378151;71849;0;450000\n"
           "2;33;Del Giro;76543211-8;Distribuidora de Equipos Ficticia;12;10/10/2026;0;67227;12773;0;80000\n"
           "3;61;Del Giro;76543211-8;Distribuidora de Equipos Ficticia;13;11/10/2026;0;4202;798;0;5000\n").encode()
    parsed = parse_purchase_register(csv)
    fields = {"expenses": [e.as_fields() for e in parsed.expenses], "skipped": parsed.skipped,
              "documents": [d.as_fields() for d in parsed.documents], "sha256": "0" * 64, "note": "prueba"}
    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))

    def run():
        return repo.execute(command_name=IMPORT_SII_PURCHASES, operator=_operator(world), fields=dict(fields),
                            idempotency_key=f"pytest-finance-{next(_KEYS)}", digest="d" * 64)

    first, second = run(), run()
    assert (first["added"], first["already_on_record"]) == (1, 0)
    assert (second["added"], second["already_on_record"]) == (0, 1)
    assert [s["reason"] for s in first["skipped"]] == ["mercaderia_o_flete", "nota_de_credito"]
    rows = _owner(world["db"], "select external_ref, category, amount_clp, month, source, supplier_rut "
                               "from crm.expense order by external_ref")
    assert rows == [("33:76543210-K:98765", "arriendo", 378151, date(2026, 10, 1), "sii_purchase", "76543210-K")]  # the neto: the recoverable IVA is no cost
    # Every document is kept, with its IVA; the nota de crédito stays positive; re-uploading adds nothing.
    assert (first["documents_stored"], second["documents_stored"], second["documents_already_on_record"]) == (3, 0, 3)
    docs = _owner(world["db"], "select doc_type, folio, classification, vat_recoverable, expense_id is not null "
                               "from crm.purchase_document order by folio")
    assert docs == [(33, 12, "mercaderia", 12773, False), (61, 13, "nota_credito", 798, False),
                    (33, 98765, "gasto", 71849, True)]


_SII_HEAD = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;"
             "Monto IVA Recuperable;Monto Iva No Recuperable;Monto Total\n")
_SII_GASTO = "1;33;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;98765;09/10/2026;0;378151;71849;0;450000\n"
_SII_KEYS = iter(range(10_000))


def _sii_upload(world, rows: str):
    import psycopg

    from origenlab_api.v2.finance.commands import IMPORT_SII_PURCHASES
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.finance.sii_compras import parse_purchase_register

    sha = f"{next(_SII_KEYS):x}".rjust(64, "0")
    parsed = parse_purchase_register((_SII_HEAD + rows).encode())
    fields = {"expenses": [e.as_fields() for e in parsed.expenses], "skipped": parsed.skipped,
              "documents": [d.as_fields() for d in parsed.documents], "sha256": sha, "note": "prueba"}
    return FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"])).execute(
        command_name=IMPORT_SII_PURCHASES, operator=_operator(world), fields=fields,
        idempotency_key=f"pytest-finance-{next(_KEYS)}", digest=sha)


def _gasto_state(world, folio=98765):
    return _owner(world["db"], "select amount_clp, removed_at is not null, remove_reason from crm.expense "
                               "where external_ref = %s", f"33:76543210-K:{folio}")


@needs_db
def test_a_credit_note_for_exactly_the_gasto_of_its_month_removes_it_softly_once(world) -> None:
    exact = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;55;21/10/2026;0;378151;71849;0;450000\n"
    _sii_upload(world, _SII_GASTO)
    _sii_upload(world, _SII_GASTO + exact)
    assert _gasto_state(world) == [(378151, True, "nota de crédito")]  # soft: the row, its amount and the reason stay
    [(expense_id,)] = _owner(world["db"], "select id::text from crm.expense where external_ref = '33:76543210-K:98765'")
    assert [e for e, p in _events(world, "expense", expense_id)][-1] == "expense.removed"
    _sii_upload(world, _SII_GASTO + exact)  # re-upload: nothing is applied twice
    assert len(_events(world, "expense", expense_id)) == 2
    assert _reads(world).expenses(month="2026-10-01")["credit_notes_sin_gasto"] == []


@needs_db
def test_a_credit_note_that_matches_no_gasto_exactly_changes_nothing_and_is_flagged(world) -> None:
    partial = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;56;11/10/2026;0;100000;19000;0;119000\n"
    _sii_upload(world, _SII_GASTO + partial)
    assert _gasto_state(world) == [(378151, False, None)]
    flagged = _reads(world).expenses(month="2026-10-01")["credit_notes_sin_gasto"]
    assert [(n["folio"], n["amount_clp"]) for n in flagged] == [(56, 100000)]


@needs_db
def test_credit_notes_without_a_gasto_are_listed_only_for_the_requested_month(world) -> None:
    partial = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;61;11/10/2026;0;100000;19000;0;119000\n"
    _sii_upload(world, _SII_GASTO + partial)
    assert [n["folio"] for n in _reads(world).expenses(month="2026-10-01")["credit_notes_sin_gasto"]] == [61]
    assert _reads(world).expenses(month="2026-11-01")["credit_notes_sin_gasto"] == []


@needs_db
def test_a_credit_note_whose_amount_repeats_in_the_previous_month_touches_nothing(world) -> None:
    september = "7;33;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;98764;09/09/2026;0;378151;71849;0;450000\n"
    exact = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;62;21/10/2026;0;378151;71849;0;450000\n"
    _sii_upload(world, september + _SII_GASTO + exact)
    assert _gasto_state(world) == [(378151, False, None)] and _gasto_state(world, 98764) == [(378151, False, None)]


@needs_db
def test_a_credit_note_that_arrives_before_its_factura_nets_it_when_the_factura_comes(world) -> None:
    exact = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;57;21/10/2026;0;378151;71849;0;450000\n"
    _sii_upload(world, exact)
    assert [n["folio"] for n in _reads(world).expenses(month="2026-10-01")["credit_notes_sin_gasto"]] == [57]
    _sii_upload(world, _SII_GASTO)
    assert _gasto_state(world) == [(378151, True, "nota de crédito")]
    assert _reads(world).expenses(month="2026-10-01")["credit_notes_sin_gasto"] == []


@needs_db
def test_a_credit_note_with_two_possible_gastos_touches_neither(world) -> None:
    twin = "5;33;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;98766;10/10/2026;0;378151;71849;0;450000\n"
    exact = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;58;21/10/2026;0;378151;71849;0;450000\n"
    _sii_upload(world, _SII_GASTO + twin + exact)
    assert _gasto_state(world) == [(378151, False, None)] and _gasto_state(world, 98766) == [(378151, False, None)]


@needs_db
def test_a_credit_note_never_touches_a_gasto_of_a_month_already_shared_out(world) -> None:
    import psycopg

    case = _case(world, "Reparto cerrado de octubre")

    def share_out(day):
        ids = str(uuid.uuid4()) if day else None  # replica role: foreign keys are not checked, the shape checks are
        with psycopg.connect(world["db"], autocommit=True) as conn, conn.cursor() as cur:
            cur.execute("set session_replication_role = replica")
            cur.execute("set role origenlab_owner")
            cur.execute("update crm.opportunity set organization_id = %s, won_quote_id = %s, won_revision_no = %s, stage = %s, closed_at = case when %s::date is null then null else now() end, distributed_on = %s, distributed_sebastian = %s, distributed_tatiana = %s "
                        "where id = %s", (ids, ids, 1 if day else None, "won" if day else "lead", day, day, 1 if day else None, 1 if day else None, case))

    share_out(date(2026, 10, 30))
    try:
        exact = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;59;21/10/2026;0;378151;71849;0;450000\n"
        _sii_upload(world, _SII_GASTO + exact)
        assert _gasto_state(world) == [(378151, False, None)]
        assert [n["folio"] for n in _reads(world).expenses(month="2026-10-01")["credit_notes_sin_gasto"]] == [59]
    finally:
        share_out(None)  # other tests of the file work in October too


@needs_db
def test_reclassifying_to_gasto_does_not_bring_back_a_gasto_a_credit_note_removed(world) -> None:
    exact = "2;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;60;21/10/2026;0;378151;71849;0;450000\n"
    _sii_upload(world, _SII_GASTO + exact)
    [(doc,)] = _owner(world["db"], "select id::text from crm.purchase_document where folio = 98765")
    _reclassify(world, doc, "mercaderia")
    with pytest.raises(CommandRefused) as refused:
        _reclassify(world, doc, "gasto")
    assert refused.value.code == "purchase_document_credited"
    assert _gasto_state(world)[0][1] is True


@needs_db
def test_a_partner_payer_is_stored_generically_and_read_back_in_the_dashboards_name(world) -> None:
    out = _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        month=date(2026, 11, 1), category="arriendo", amount_clp=300000, paid_by="tatiana", note="arriendo"))
    [(stored,)] = _owner(world["db"], "select paid_by from crm.expense where id = %s", out["expense_id"])
    assert stored == "partner_a"
    _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        month=date(2026, 11, 1), category="otros", amount_clp=1000, paid_by="partner_b", note="genérico"))
    listing = _reads(world).expenses()
    assert listing["month"] == "2026-11-01"
    assert sorted(i["paid_by"] for i in listing["items"]) == ["sebastian", "tatiana"]
    assert {i["version"] for i in listing["items"]} == {1}


@needs_db
def test_a_supplier_order_is_recorded_and_updated_only_at_the_version_read(world) -> None:
    created = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Ficticio Ltda", ordered_on=date(2026, 11, 2), amount_original=500000,
        currency="CLP", note="pedido"))
    assert (created["event_type"], created["version"]) == ("supplier_order.created", 1)
    [(amount_clp,)] = _owner(world["db"], "select amount_clp from crm.supplier_order where id = %s",
                             created["order_id"])
    assert amount_clp == 500000  # a CLP order states its pesos
    updated = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        order_id=created["order_id"], expected_version=1, supplier_name="Proveedor Ficticio Ltda",
        ordered_on=date(2026, 11, 2), amount_original=500000, currency="CLP", received_on=date(2026, 11, 10),
        note="llegó"))
    assert (updated["event_type"], updated["version"]) == ("supplier_order.updated", 2)
    with pytest.raises(CommandRefused) as stale:
        _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
            order_id=created["order_id"], expected_version=1, supplier_name="Proveedor Ficticio Ltda",
            ordered_on=date(2026, 11, 2), amount_original=1, currency="CLP", note="formulario viejo"))
    assert (stale.value.status_code, stale.value.code) == (409, "stale_version")
    [(received, version)] = _owner(world["db"], "select received_on, version from crm.supplier_order where id = %s",
                                   created["order_id"])
    assert (received, version) == (date(2026, 11, 10), 2)
    assert [e for e, _ in _events(world, "supplier_order", created["order_id"])] == [
        "supplier_order.created", "supplier_order.updated"]


@needs_db
def test_a_monthly_target_is_set_under_its_uuid_aggregate(world) -> None:
    month = date(2026, 12, 1)
    first = _run(world, SET_MONTHLY_TARGET, SetMonthlyTargetBody(month=month, sales_target_net=7_000_000, note="meta"))
    _run(world, SET_MONTHLY_TARGET, SetMonthlyTargetBody(month=month, sales_target_net=8_000_000, note="sube"))
    assert first["month"] == "2026-12-01"
    [(aggregate_id, target)] = _owner(world["db"], "select aggregate_id::text, sales_target_net from crm.monthly_target "
                                                   "where month = %s", month)
    assert target == 8_000_000
    assert [p["sales_target_net"] for _, p in _events(world, "monthly_target", aggregate_id)] == [7_000_000, 8_000_000]


@needs_db
def test_a_partner_rule_takes_the_dashboards_names_and_reads_back_both(world) -> None:
    body = SetPartnerRuleBody.model_validate({
        "valid_from": "2026-11-15", "rule_name": "opcion_d", "arriendo_clp": 300000, "sueldo_tatiana": 100000,
        "tasa_sebastian": 0.015, "split_pct": 0.5, "anticipo_min_net": 2_500_000, "note": "nueva regla"})
    out = _run(world, SET_PARTNER_RULE, body)
    [(aggregate_id, salary, rate)] = _owner(world["db"], "select aggregate_id::text, partner_a_salary, partner_b_rate "
                                                         "from crm.partner_rule where id = %s", out["rule_id"])
    assert (salary, float(rate)) == (100000, 0.015)
    assert [e for e, _ in _events(world, "partner_rule", aggregate_id)] == ["partner_rule.set"]
    rule = _reads(world).settings()["partner_rule"]
    assert (rule["partner_a_salary"], rule["partner_b_rate"]) == (100000, 0.015)
    assert (rule["sueldo_tatiana"], rule["tasa_sebastian"]) == (100000, 0.015)  # the dashboard's names
    assert rule["anticipo_min_net"] == 2_500_000  # the advance threshold of the contador, set with the rule
    assert SetPartnerRuleBody.model_validate({"valid_from": "2027-01-01", "rule_name": "actual_50_50", "arriendo_clp": 1,
                                              "note": "x"}).anticipo_min_net == 1_000_000  # left out: the owner's rule
    with pytest.raises(ValueError):
        SetPartnerRuleBody.model_validate({"valid_from": "2027-01-01", "rule_name": "actual_50_50", "arriendo_clp": 1,
                                           "anticipo_min_net": 0, "note": "x"})
    with pytest.raises(ValueError):  # the rent is an input: no default amount
        SetPartnerRuleBody.model_validate({"valid_from": "2027-01-01", "rule_name": "actual_50_50", "note": "x"})


# ------------------------------------------------------------------ the reads

def _invoice(world, *, doc_type=33, issued_on, total, ref=None, paid_on=None):
    folio = next(_FOLIOS)
    net = round(total / 1.19) if doc_type != 34 else total
    [(invoice_id,)] = _owner(
        world["db"],
        "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, "
        "total_amount, reference_doc_type, reference_folio, paid_on) values (%s, %s, %s, '76000000-1', "
        "'CLIENTE FICTICIO SPA', %s, %s, %s, %s, %s, %s) returning id::text",
        doc_type, folio, issued_on, net, total - net, total, ref[0] if ref else None, ref[1] if ref else None, paid_on)
    return invoice_id, folio


@needs_db
def test_the_sales_chart_keeps_the_first_of_the_month_in_its_month(world) -> None:
    _invoice(world, issued_on=date(2026, 10, 1), total=119000)
    _invoice(world, issued_on=date(2026, 11, 1), total=238000)
    history = {h["month"]: h["neto"] for h in _reads(world).mes()["monthly_history"]}
    assert history == {"2026-10-01": 100000, "2026-11-01": 200000}


@needs_db
def test_a_debit_note_after_pagada_is_owed_again_everywhere(world) -> None:
    import psycopg

    from origenlab_api.v2.invoices.commands import IMPORT_INVOICES, MARK_INVOICE_PAID, MarkInvoicePaidBody, validated_invoice
    from origenlab_api.v2.invoices.reads import InvoiceReadRepository
    from origenlab_api.v2.invoices.repository import V2InvoiceCommandRepository

    repo = V2InvoiceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    invoice_id, folio = _invoice(world, issued_on=date(2026, 11, 3), total=119000)
    body = MarkInvoicePaidBody(invoice_id=invoice_id, invoice_version=1, paid_on=date(2026, 11, 10), note="pagó")
    repo.execute(command_name=MARK_INVOICE_PAID, operator=_operator(world),
                 fields=validated_invoice(MARK_INVOICE_PAID, body, today=TODAY),
                 idempotency_key=f"pytest-finance-{next(_KEYS)}", digest=request_digest(MARK_INVOICE_PAID, body))
    assert _reads(world).mes()["por_cobrar"]["total"] == 0

    nota = {"doc_type": 56, "folio": next(_FOLIOS), "issued_on": "2026-11-12", "client_rut": "76000000-1",
            "client_name": "CLIENTE FICTICIO SPA", "exempt_amount": 0, "net_amount": 10000, "vat_amount": 1900,
            "total_amount": 11900, "reference_doc_type": 33, "reference_folio": folio}
    repo.execute(command_name=IMPORT_INVOICES, operator=_operator(world),
                 fields={"documents": [nota], "skipped_types": {}, "sha256": "c" * 64, "filename": "RCV.csv",
                         "note": "nota de débito"},
                 idempotency_key=f"pytest-finance-{next(_KEYS)}", digest="c" * 64)
    [(paid_on, version)] = _owner(world["db"], "select paid_on, version from crm.invoice where id = %s", invoice_id)
    assert paid_on is None  # «Pagada» no more: 11.900 are owed
    assert _events(world, "invoice", invoice_id)[-1][0] == "invoice.unpaid"

    mes = _reads(world).mes()
    assert (mes["por_cobrar"]["total"], mes["por_cobrar"]["count"]) == (11900, 1)
    assert mes["por_cobrar"]["by_age"]["0-30"] == 11900
    assert [c["balance_iva"] for c in _reads(world).resumen()["cobrar_hoy"]] == [11900]
    item = next(i for i in InvoiceReadRepository(psycopg.connect, runtime_dsn(world["db"])).list()["items"]
                if i["invoice_id"] == invoice_id)
    assert (item["status"], item["billed"], item["paid_amount"], item["balance"]) == ("unpaid", 130900, 119000, 11900)

    # The rest is paid like any other balance.
    rest = MarkInvoicePaidBody(invoice_id=invoice_id, invoice_version=version, paid_on=date(2026, 11, 15), note="resto")
    out = repo.execute(command_name=MARK_INVOICE_PAID, operator=_operator(world),
                       fields=validated_invoice(MARK_INVOICE_PAID, rest, today=TODAY),
                       idempotency_key=f"pytest-finance-{next(_KEYS)}", digest=request_digest(MARK_INVOICE_PAID, rest))
    assert out["left"] == 0
    assert _reads(world).mes()["por_cobrar"]["total"] == 0


@needs_db
def test_the_cash_forecast_does_not_count_a_prepaid_order_as_outflow(world) -> None:
    _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Pagado SpA", ordered_on=date(2026, 11, 2), paid_on=date(2026, 11, 2),
        amount_original=400000, currency="CLP", note="pagado por adelantado"))
    _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Por Pagar SpA", ordered_on=date(2026, 11, 2), amount_original=150000,
        currency="CLP", note="por pagar"))
    caja = _reads(world).resumen()["caja"]
    assert {c["sale_confirmado"] for c in caja} == {150000}
    # Capital atado still counts both: the money is tied up until the goods arrive.
    assert _reads(world).mes()["capital_atado"]["total"] == 550000


@needs_db
def test_the_month_margin_is_the_engines_and_counts_logistics_or_refuses(world) -> None:
    db = world["db"]

    def won_case(lines, *, closed_at):
        import psycopg

        [(org,)] = _owner(db, "insert into crm.organization (kind, name, confirmation) values ('company', %s, "
                              "'confirmed') returning id::text", f"Instituto Margen {uuid.uuid4().hex[:8]}")
        with psycopg.connect(db) as conn, conn.cursor() as cur:  # one transaction: the institution check is deferred
            cur.execute("set role origenlab_owner")
            cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values "
                        "('Caso margen ficticio', 'lead', %s, %s) returning id::text", (world["operator_id"], org))
            case = cur.fetchone()[0]
            cur.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, "
                        "confirmation, confirmed_by_operator_id) values (%s, %s, 'requesting_institution', "
                        "current_date, 'confirmed', %s)", (case, org, world["operator_id"]))
        [(quote,)] = _owner(db, "insert into crm.quote (opportunity_id, quote_number) values (%s, %s) returning id::text",
                            case, f"Q-M{uuid.uuid4().hex[:8]}")
        [(rev,)] = _owner(db, "insert into crm.quote_revision (quote_id, revision_no, status, quote_currency, "
                              "price_decimals, tax_rate, expense_allocation_mode) values (%s, 1, 'draft', 'CLP', 0, "
                              "0.19, 'principal') returning id::text", quote)
        for no, (kind, cost, price) in enumerate(lines, start=1):
            # A cost is stored with its rate snapshot (all five columns or none); a peso is a peso.
            snapshot = ("CLP", cost, 1, date(2026, 11, 1), "manual") if cost is not None else (None,) * 5
            if kind == "item":
                _owner(db, "insert into crm.quote_line (quote_revision_id, line_no, line_kind, description, quantity, "
                           "cost_currency, unit_cost, fx_rate, fx_as_of, fx_source, margin_mode, unit_price_qc, "
                           "line_total_qc, item_type, is_principal) values (%s, %s, 'item', 'Equipo ficticio', 1, "
                           "%s, %s, %s, %s, %s, 'none', %s, %s, 'equipment', %s)",
                       rev, no, *snapshot, price, price, no == 1)
            else:
                _owner(db, "insert into crm.quote_line (quote_revision_id, line_no, line_kind, description, quantity, "
                           "cost_currency, unit_cost, fx_rate, fx_as_of, fx_source, expense_method) values (%s, %s, "
                           "'logistics', 'Flete', 1, %s, %s, %s, %s, %s, 'manual')", rev, no, *snapshot)
        _owner(db, "update crm.quote_revision set status = 'approved', approved_at = now(), approved_by_operator_id = %s, "
                   "party_snapshot = '{\"sold_to\": {}}', party_snapshot_version = 1, subtotal = 0, discount_total = 0, "
                   "tax_base = 0, tax_total = 0, grand_total = 0, totals_computed_at = now() where id = %s",
               world["operator_id"], rev)
        for step in ("qualifying", "qualified", "quoting", "negotiating"):
            _owner(db, "update crm.opportunity set stage = %s where id = %s", step, case)
        _owner(db, "update crm.opportunity set stage = 'won', closed_at = %s, won_quote_id = %s, won_revision_no = 1 "
                   "where id = %s", closed_at, quote, case)
        return case

    in_month = datetime(2026, 11, 12, 12, 0, tzinfo=SANTIAGO_NOON)
    # Sale 1.000.000 with a typed price; item cost 500.000 and freight 100.000: margin 40 %, not 50 %.
    won_case([("item", 500000, 1000000), ("logistics", 100000, None)], closed_at=in_month)
    ind = _reads(world).resumen()["indicadores"]
    assert (ind["margen_mes_known"], ind["margen_mes_subtotal"], ind["margen_mes_costo"], ind["margen_mes_pct"]) == (
        True, 1000000, 600000, 40.0)

    # A won quote with a costless line makes the month's margin unknown, not a partial figure.
    won_case([("item", None, 200000)], closed_at=in_month)
    ind = _reads(world).resumen()["indicadores"]
    assert (ind["margen_mes_known"], ind["margen_mes_subtotal"], ind["margen_mes_pct"]) == (False, 0, 0.0)
    assert (ind["margen_mes_revisions"], ind["margen_mes_incomplete"]) == (2, 1)


@needs_db
def test_the_month_goal_counts_net_won_in_santiago_month_not_invoiced(world) -> None:
    db = world["db"]

    def won(net, closed_at, currency="CLP"):
        [(org,)] = _owner(db, "insert into crm.organization (kind, name, confirmation) values ('company', %s, "
                              "'confirmed') returning id::text", f"Instituto Meta {uuid.uuid4().hex[:8]}")
        import psycopg

        with psycopg.connect(db) as conn, conn.cursor() as cur:
            cur.execute("set role origenlab_owner")
            cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values "
                        "(%s, 'lead', %s, %s) returning id::text", (f"Caso meta {world['tag']}", world["operator_id"], org))
            case = cur.fetchone()[0]
            cur.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, "
                        "confirmation, confirmed_by_operator_id) values (%s, %s, 'requesting_institution', "
                        "current_date, 'confirmed', %s)", (case, org, world["operator_id"]))
        [(quote,)] = _owner(db, "insert into crm.quote (opportunity_id, quote_number) values (%s, %s) returning id::text",
                            case, f"Q-G{uuid.uuid4().hex[:8]}")
        _owner(db, "insert into crm.quote_revision (quote_id, revision_no, status, quote_currency, price_decimals, "
                   "tax_rate, expense_allocation_mode) values (%s, 1, 'draft', %s, 0, 0.19, 'principal')", quote, currency)
        _owner(db, "update crm.quote_revision set status = 'approved', approved_at = now(), approved_by_operator_id = %s, "
                   "party_snapshot = '{\"sold_to\": {}}', party_snapshot_version = 1, subtotal = 0, discount_total = 0, "
                   "tax_base = %s, tax_total = 0, grand_total = 0, totals_computed_at = now() where quote_id = %s",
               world["operator_id"], net, quote)
        for step in ("qualifying", "qualified", "quoting", "negotiating"):
            _owner(db, "update crm.opportunity set stage = %s where id = %s", step, case)
        _owner(db, "update crm.opportunity set stage = 'won', closed_at = %s, won_quote_id = %s, won_revision_no = 1 "
                   "where id = %s", closed_at, quote, case)

    # TODAY is in November 2026; Santiago is UTC-3 then, so SANTIAGO_NOON is its wall clock.
    won(1_000_000, datetime(2026, 11, 1, 0, 30, tzinfo=SANTIAGO_NOON))      # first minutes of the month: in
    won(2_000_000, datetime(2026, 11, 30, 23, 30, tzinfo=SANTIAGO_NOON))    # last minutes of the month: in
    won(4_000_000, datetime(2026, 12, 1, 0, 30, tzinfo=SANTIAGO_NOON))      # December: out
    won(8_000_000, datetime(2026, 10, 31, 23, 30, tzinfo=SANTIAGO_NOON))    # October: out
    won(16_000_000, datetime(2026, 11, 10, 12, 0, tzinfo=SANTIAGO_NOON), currency="USD")  # not CLP: out
    _invoice(world, doc_type=33, issued_on=date(2026, 11, 3), total=119_000)  # facturado: separate figure
    out = _reads(world).resumen()
    mine = [g for g in out["ganado_mes"] if g["title"] == f"Caso meta {world['tag']}"]  # other tests leave won cases
    assert out["meta"]["ganado_mes_neto"] >= 3_000_000 and [g["net"] for g in mine] == [2_000_000, 1_000_000]
    assert [g["closed_on"] for g in mine] == ["2026-11-30", "2026-11-01"]
    assert out["meta"]["facturado_net"] == 100_000

def test_a_tax_period_is_recorded_once_per_month_and_updated_only_at_its_version(world) -> None:
    body = dict(period="2026-11", ppm_rate=0.0025, ppm_amount=2500, f29_total=52500, note="F29 de noviembre")
    created = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(**body))
    assert (created["version"], created["period"]) == (1, "2026-11-01")
    [(event, payload)] = _events(world, "tax_period", created["tax_period_id"])
    assert (event, payload["f29_total"]) == ("tax_period.recorded", 52500)
    [(source,)] = _owner(world["db"], "select source from crm.tax_period where id = %s", created["tax_period_id"])
    assert source == "f29"  # a typed F29 total makes it the official figure

    with pytest.raises(CommandRefused) as unversioned:
        _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(**body))
    assert (unversioned.value.status_code, unversioned.value.code) == (409, "tax_period_exists")

    paid = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(
        **body, expected_version=1, paid_on=date(2026, 12, 12), paid_amount=52500))
    assert paid["version"] == 2
    with pytest.raises(CommandRefused) as stale:
        _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(**body, expected_version=1))
    assert (stale.value.status_code, stale.value.code) == (409, "stale_version")
    with pytest.raises(CommandRefused) as half:
        validated_finance(RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2026-11", paid_on=date(2026, 12, 10), note="x"))
    assert half.value.code == "tax_period_payment_incomplete"


@needs_db
def test_the_iva_read_chains_the_remanente_and_shows_the_recorded_f29(world) -> None:
    from origenlab_api.v2.finance.iva import read_iva

    import psycopg

    # October: débito 19, crédito 100 (a goods purchase) -> 81 of remanente. November: débito 190, crédito 19.
    for doc_type, folio, day, vat in ((33, 920001, "2026-10-05", 19), (33, 920002, "2026-11-05", 190)):
        _owner(world["db"], "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, "
                            "vat_amount, total_amount) values (%s, %s, %s, '76000000-1', 'CLIENTE FICTICIO SPA', 1, %s, 1)",
               doc_type, folio, day, vat)
    for folio, day, vat in ((930001, "2026-10-07", 100), (930002, "2026-11-07", 19)):
        _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, "
                            "vat_recoverable, total_amount, classification, source_file_sha256) "
                            "values (33, '76543210-K', 'Proveedor Ficticio SpA', %s, %s, %s, 1, 'mercaderia', %s)",
               folio, day, vat, "0" * 64)
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2026-10", ppm_amount=500, note="F29 octubre"))
    out = read_iva(_reads(world))
    by = {m["period"]: m for m in out["months"]}
    assert (by["2026-10"]["difference"], by["2026-10"]["to_pay"], by["2026-10"]["leftover_credit"]) == (-81, 0, 81)
    assert (by["2026-11"]["carried_credit"], by["2026-11"]["to_pay"], by["2026-11"]["due_on"]) == (81, 90, "2026-12-21")
    assert by["2026-11"]["status"] == "por_pagar" and by["2026-10"]["status"] == "a_favor"
    assert by["2026-10"]["recorded"]["ppm_amount"] == 500 and by["2026-10"]["official"] is None


def _doc(world, folio, classification, day, net, vat):
    [(doc_id,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, "
                         "net_amount, vat_recoverable, total_amount, classification, source_file_sha256) "
                         "values (%s, '76543210-K', 'Proveedor Ficticio SpA', %s, %s, %s, %s, %s, %s, %s) returning id::text",
                         914 if classification == "importacion" else 33, folio, day, net, vat, net + vat, classification, "0" * 64)
    return doc_id


def _case(world, title, stage="lead"):
    import psycopg

    with psycopg.connect(world["db"], autocommit=True) as conn, conn.cursor() as cur:
        cur.execute("set session_replication_role = replica")  # the stage walk is not under test
        cur.execute("set role origenlab_owner")
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id) values (%s, %s, %s) returning id::text",
                    (title, "lead" if stage == "lost" else stage, world["operator_id"]))
        [case] = cur.fetchone()
        if stage == "lost":
            cur.execute("update crm.opportunity set stage = 'lost', closed_at = now(), close_reason = 'sin respuesta' where id = %s", (case,))
        return case


def test_shares_that_only_miss_the_whole_by_rounding_are_closed_by_the_last_one() -> None:
    ids = ["00000000-0000-4000-8000-00000000000%d" % i for i in (1, 2, 3)]
    fields = validated_finance(ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=ids[0], note="x", allocations=[{"opportunity_id": i, "share": 0.3333} for i in ids]))
    assert sum(fields["allocations"].values()) == 1
    assert fields["share_adjusted"] == {ids[2]: "0.00010"}  # what the last one was moved by is reported
    typo = validated_finance(ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=ids[0], note="x", allocations=[{"opportunity_id": ids[1], "share": 0.5}, {"opportunity_id": ids[2], "share": 0.4999}]))
    assert typo["allocations"][ids[2]] == Decimal("0.4999") and typo["share_adjusted"] == {}  # unequal shares are never touched
    half = validated_finance(ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=ids[0], note="x", allocations=[{"opportunity_id": ids[1], "share": 0.5}]))
    assert sum(half["allocations"].values()) == Decimal("0.5")  # a real partial allocation stays partial


@needs_db
def test_a_purchase_document_is_allocated_replaced_and_removed_and_the_importaciones_read_shows_it(world) -> None:
    from origenlab_api.v2.finance.importaciones import read_importaciones

    din = _doc(world, 1001, "importacion", "2026-10-20", 4_000_000, 760_000)
    flete = _doc(world, 1002, "flete", "2026-10-25", 100_000, 19_000)
    a, b = _case(world, "Balanza A"), _case(world, "Balanza B")
    lost = _case(world, "Perdido", "lost")

    first = _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=flete, allocations=[{"opportunity_id": a, "share": 0.5}, {"opportunity_id": b, "share": 0.25}], note="x"))
    assert len(first["allocation_ids"]) == 2
    out = {e["id"]: e for e in read_importaciones(_reads(world))["envios"]}[din]
    assert [d["assigned_share"] for d in out["documents"]] == [0.0, 0.75] and out["unassigned"] == 1
    assert sorted(c["title"] for c in out["cases"]) == ["Balanza A", "Balanza B"]

    # The list REPLACES: A goes to 25 %, B stays, the old A row is removed with a reason.
    _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=flete, allocations=[{"opportunity_id": a, "share": 0.25}, {"opportunity_id": b, "share": 0.25}], note="x"))
    [(live,)] = _owner(world["db"], "select count(*) from crm.purchase_allocation where purchase_document_id = %s and removed_at is null", flete)
    [(removed, reason)] = _owner(world["db"], "select count(*), min(remove_reason) from crm.purchase_allocation "
                                              "where purchase_document_id = %s and removed_at is not null", flete)
    assert (live, removed, reason) == (2, 1, "reasignada")
    kinds = [e[0] for e in _owner(world["db"], "select event_type from crm.domain_event where aggregate_kind = 'purchase_allocation'")]
    assert kinds.count("purchase_allocation.added") == 3 and kinds.count("purchase_allocation.removed") == 1

    for bad, code in (([{"opportunity_id": a, "share": 0.6}, {"opportunity_id": b, "share": 0.5}], "allocation_shares_over_one"),
                      ([{"opportunity_id": a, "share": 0.5}, {"opportunity_id": a, "share": 0.5}], "allocation_case_repeated")):
        with pytest.raises(CommandRefused) as refused:
            validated_finance(ALLOCATE_PURCHASE, AllocatePurchaseBody(purchase_document_id=flete, allocations=bad, note="x"))
        assert refused.value.code == code
    with pytest.raises(CommandRefused) as closed:
        _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(
            purchase_document_id=flete, allocations=[{"opportunity_id": lost, "share": 0.5}], note="x"))
    assert (closed.value.status_code, closed.value.code) == (409, "case_closed")

    [(alloc_id,)] = _owner(world["db"], "select id::text from crm.purchase_allocation where purchase_document_id = %s "
                                        "and opportunity_id = %s and removed_at is null", flete, a)
    _run(world, REMOVE_PURCHASE_ALLOCATION, RemovePurchaseAllocationBody(allocation_id=alloc_id, reason="error", note="x"))
    with pytest.raises(CommandRefused) as twice:
        _run(world, REMOVE_PURCHASE_ALLOCATION, RemovePurchaseAllocationBody(allocation_id=alloc_id, reason="otra vez", note="x"))
    assert (twice.value.status_code, twice.value.code) == (409, "purchase_allocation_removed")
    out = {e["id"]: e for e in read_importaciones(_reads(world))["envios"]}[din]
    assert [c["title"] for c in out["cases"]] == ["Balanza B"]


def _giro(folio, balance=100_000, period="2026-10", due_on="2026-11-20"):
    return {"folio": folio, "period": period, "form": 29, "issued_on": "2026-11-02", "due_on": due_on,
            "balance": balance}


@needs_db
def test_the_sii_giros_are_upserted_closed_when_unlisted_and_an_older_read_is_refused(world) -> None:
    def post(read_on, *giros):
        return _run(world, IMPORT_SII_GIROS, ImportSiiGirosBody(read_on=read_on, giros=list(giros), note="lectura de prueba"))

    def rows():
        return _owner(world["db"], "select folio, balance, status, first_seen_on, last_seen_on, closed_seen_on "
                                   "from crm.tax_giro order by folio")

    first = post(date(2026, 11, 10), _giro(900101), _giro(900102, 50_000, "2026-09", "2026-10-20"))
    assert (first["recorded"], first["updated"], first["closed"]) == (2, 0, [])
    assert rows()[0] == (900101, 100_000, "vigente", date(2026, 11, 10), date(2026, 11, 10), None)

    # The same list again changes nothing but last_seen_on and writes no event.
    again = post(date(2026, 11, 11), _giro(900101), _giro(900102, 50_000, "2026-09", "2026-10-20"))
    assert (again["recorded"], again["updated"], again["event_ids"]) == (0, 0, [])
    assert rows()[0][3:5] == (date(2026, 11, 10), date(2026, 11, 11))

    # 900102 left the list (paid or annulled): it is closed, not deleted; 900101's balance changed: updated.
    third = post(date(2026, 11, 12), _giro(900101, 90_000))
    assert (third["updated"], third["closed"]) == (1, [900102])
    got = {r[0]: r for r in rows()}
    assert got[900101][1:3] == (90_000, "vigente") and got[900102][2] == "cerrado" and got[900102][5] == date(2026, 11, 12)
    kinds = [e[0] for e in _owner(world["db"], "select event_type from crm.domain_event where aggregate_kind = 'tax_giro'")]
    assert sorted(kinds) == ["tax_giro.closed", "tax_giro.recorded", "tax_giro.recorded", "tax_giro.recorded"]

    # The convenio: omitted keeps what is stored, text sets it (trimmed, one event), "" clears it (one event).
    def convenio():
        return _owner(world["db"], "select convenio from crm.tax_giro where folio = 900101")[0][0]

    def events():
        return len(_owner(world["db"], "select 1 from crm.domain_event where aggregate_kind = 'tax_giro'"))

    assert convenio() is None
    before = events()
    assert post(date(2026, 11, 12), _giro(900101, 90_000) | {"convenio": " 300001, 300002 "})["updated"] == 1
    assert (convenio(), events()) == ("300001, 300002", before + 1)
    assert post(date(2026, 11, 12), _giro(900101, 90_000))["event_ids"] == [] and convenio() == "300001, 300002"
    assert post(date(2026, 11, 12), _giro(900101, 90_000) | {"convenio": ""})["updated"] == 1
    assert (convenio(), events()) == (None, before + 2)

    with pytest.raises(CommandRefused) as older:
        post(date(2026, 11, 11), _giro(900101))
    assert (older.value.status_code, older.value.code) == (409, "giros_read_older")
    assert {r[0]: r[1:3] for r in rows()}[900101] == (90_000, "vigente")

    # An empty list is valid: everything vigente closes. Repeating the same day is accepted.
    last = post(date(2026, 11, 13))
    assert (last["closed"], last["recorded"]) == ([900101], 0)
    assert all(r[2] == "cerrado" for r in rows())
    post(date(2026, 11, 13))

    # A giro seen again after closing is vigente again.
    assert post(date(2026, 11, 14), _giro(900101, 90_000))["updated"] == 1
    assert {r[0]: r[2] for r in rows()}[900101] == "vigente"

    with pytest.raises(CommandRefused) as repeated:
        validated_finance(IMPORT_SII_GIROS, ImportSiiGirosBody(
            read_on=date(2026, 11, 15), giros=[_giro(900103), _giro(900103)], note="x"))
    assert repeated.value.code == "giro_folio_repeated"
    with pytest.raises(CommandRefused) as bad_period:
        validated_finance(IMPORT_SII_GIROS, ImportSiiGirosBody(
            read_on=date(2026, 11, 15), giros=[_giro(900104, period="0000-01")], note="x"))
    assert bad_period.value.code == "giro_period_invalid"


@needs_db
def test_the_ficha_counts_an_allocated_share_of_the_documents_and_a_usd_order_at_the_dolar_of_its_paid_day(world) -> None:
    from origenlab_api.v2.finance.venta import read_venta

    case = _case(world, "Balanza won")
    [(quote_id,)] = _owner(world["db"], "insert into crm.quote (opportunity_id, quote_number, number_origin) "
                                        "values (%s, '09902-26', 'printed_historical') returning id::text", case)
    [(mail,)] = _owner(world["db"], "insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                                    "('gmail_message', %s, '{}'::jsonb, 'pending') returning id::text", f"gmail_message:imp-{world['tag']}")
    _owner(world["db"], "insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, "
                        "origin_source_record_id, quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', 'historical_import', "
                        "%s, now(), %s, 'CLP', 0.19, 10000000)", quote_id, "b" * 64, mail)
    import psycopg

    with psycopg.connect(world["db"], autocommit=True) as conn, conn.cursor() as cur:
        cur.execute("set session_replication_role = replica")  # the stage walk is not under test
        cur.execute("set role origenlab_owner")
        cur.execute("insert into crm.organization (kind, name, confirmation) values ('customer', 'Instituto Ficticio', 'confirmed') returning id")
        [(org,)] = cur.fetchall()
        cur.execute("update crm.opportunity set stage = 'won', closed_at = '2026-11-10 15:00+00', won_quote_id = %s, "
                    "won_revision_no = 1, organization_id = %s where id = %s", (quote_id, org, case))
    _owner(world["db"], "insert into catalog.fx_rate (rate_date, currency, clp_per_unit, source, provider) values "
                        "('2026-10-02', 'USD', 950.5, 'bcentral', 'mindicador'), ('2026-10-03', 'USD', 960.25, 'bcentral', 'mindicador')")
    _owner(world["db"], "insert into crm.supplier_order (opportunity_id, supplier_name, ordered_on, paid_on, amount_original, currency) "
                        "values (%s, 'OHAUS ficticio', '2026-09-20', '2026-10-03', 4000, 'USD')", case)
    din = _doc(world, 2001, "importacion", "2026-10-20", 3_000_000, 570_000)
    flete = _doc(world, 2002, "flete", "2026-10-25", 200_000, 38_000)
    for doc in (din, flete):
        _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(purchase_document_id=doc, allocations=[{"opportunity_id": case, "share": 0.5}], note="x"))
    f = read_venta(_reads(world), case)
    # The DIN is allocated half to this case: it does not prove it covers the order (4000 × 960,25 = 3.841.000), so both
    # stay as cost and the ficha says so; the DIN's half is 1.500.000 (IVA 285.000); flete 100.000 + IVA 19.000.
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (3_841_000 + 1_500_000 + 100_000, 285_000 + 19_000)
    assert f["cost"]["lines"][0]["fx"]["kind"] == "dolar_del_dia" and f["cost"]["kind"] == "real"
    assert "revisar: pedido y aduana pueden estar contando lo mismo" in f["warnings"]


# ------------------------------------------------------------------ «Monto según la OC»

@needs_db
def test_one_won_amount_goal_calendario_ficha_hoy_and_margin_agree_after_an_override(world) -> None:
    import psycopg

    from origenlab_api.v2.case_command_repository import V2CaseCommandRepository
    from origenlab_api.v2.case_commands import SET_WON_AMOUNT, SetWonAmountBody, validated_case
    from origenlab_api.v2.finance.calendario import _load
    from origenlab_api.v2.finance.hoy import read_hoy
    from origenlab_api.v2.finance.ocs import read_ocs
    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.venta import read_venta

    db = world["db"]
    day = date(2027, 3, 15)  # a month no other test uses: the month's figures are this case's alone
    [(org,)] = _owner(db, "insert into crm.organization (kind, name, confirmation) values ('company', "
                          "'Instituto OC Ficticio', 'confirmed') returning id::text")
    with psycopg.connect(db) as conn, conn.cursor() as cur:  # one transaction: the institution check is deferred
        cur.execute("set role origenlab_owner")
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values "
                    "('Caso OC ficticio', 'lead', %s, %s) returning id::text", (world["operator_id"], org))
        case = cur.fetchone()[0]
        cur.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, "
                    "confirmation, confirmed_by_operator_id) values (%s, %s, 'requesting_institution', "
                    "current_date, 'confirmed', %s)", (case, org, world["operator_id"]))
    [(quote,)] = _owner(db, "insert into crm.quote (opportunity_id, quote_number) values (%s, %s) returning id::text",
                        case, f"Q-O{uuid.uuid4().hex[:8]}")
    [(rev,)] = _owner(db, "insert into crm.quote_revision (quote_id, revision_no, status, quote_currency, price_decimals, "
                          "tax_rate, expense_allocation_mode) values (%s, 1, 'draft', 'CLP', 0, 0.19, 'principal') "
                          "returning id::text", quote)
    snap = ("CLP", date(2027, 3, 1), "manual")
    # A unit-price quote: one balanza sold at 1.000.000 net, costing 400.000 + 100.000 of freight.
    _owner(db, "insert into crm.quote_line (quote_revision_id, line_no, line_kind, description, quantity, cost_currency, "
               "unit_cost, fx_rate, fx_as_of, fx_source, margin_mode, unit_price_qc, line_total_qc, item_type, is_principal) "
               "values (%s, 1, 'item', 'Balanza ficticia', 1, 'CLP', 400000, 1, %s, 'manual', 'none', 1000000, 1000000, "
               "'equipment', true)", rev, snap[1])
    _owner(db, "insert into crm.quote_line (quote_revision_id, line_no, line_kind, description, quantity, cost_currency, "
               "unit_cost, fx_rate, fx_as_of, fx_source, expense_method) values (%s, 2, 'logistics', 'Flete', 1, 'CLP', "
               "100000, 1, %s, 'manual', 'manual')", rev, snap[1])
    _owner(db, "update crm.quote_revision set status = 'approved', approved_at = now(), approved_by_operator_id = %s, "
               "party_snapshot = '{\"sold_to\": {}}', party_snapshot_version = 1, subtotal = 1000000, discount_total = 0, "
               "tax_base = 1000000, tax_total = 190000, grand_total = 1190000, totals_computed_at = now() where id = %s",
           world["operator_id"], rev)
    for step in ("qualifying", "qualified", "quoting", "negotiating"):
        _owner(db, "update crm.opportunity set stage = %s where id = %s", step, case)
    _owner(db, "update crm.opportunity set stage = 'won', closed_at = %s, won_quote_id = %s, won_revision_no = 1 "
               "where id = %s", datetime(2027, 3, 10, 12, 0, tzinfo=SANTIAGO_NOON), quote, case)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: day)

    def everything():
        _, data = _load(repo)
        rest = [w["amount"] for w in data["won"] if w["case_id"] == case]
        resumen = repo.resumen()
        goal_row = [g["net"] for g in resumen["ganado_mes"] if g["opportunity_id"] == case]
        ficha = read_venta(repo, case)
        hoy = read_hoy(repo)
        hoy_row = [s["net"] for s in hoy["money"]["meta"]["sales"] if s["case_id"] == case]
        ocs = next(i for i in read_ocs(repo)["items"] if i["opportunity_id"] == case)
        return {"ocs": (ocs["total_con_iva"], ocs["won_amount"]["oc_net"]), "calendario": rest, "meta": goal_row, "sale": ficha["sale"], "cost": ficha["cost"],
                "warnings": ficha["warnings"], "won_amount": ficha["won_amount"], "hoy": hoy_row,
                "gsf": resumen["meta"]["ganado_sin_facturar_net"], "margin": resumen["indicadores"]}

    before = everything()
    assert (before["calendario"], before["meta"], before["hoy"]) == ([1_190_000], [1_000_000], [1_000_000])
    assert before["sale"]["neto"] == 1_000_000 and before["cost"]["neto"] == 500_000
    # The Ventas list carries what is collected and what is left from the same balance as the ficha (an advance counts as collected),
    # for a sale of any age: the screen no longer joins the 90-day /ventas read.
    def ocs_row():
        item = next(i for i in read_ocs(repo)["items"] if i["opportunity_id"] == case)
        return item["cobrado"], item["por_cobrar"]

    assert ocs_row() == (0, 1_190_000)
    _owner(db, "update crm.opportunity set advance_received_on = %s, advance_received_clp = 500000 where id = %s", date(2027, 3, 12), case)
    assert ocs_row() == (500_000, 690_000) == (read_venta(repo, case)["cobrado"], read_venta(repo, case)["por_cobrar"])
    _owner(db, "update crm.opportunity set advance_received_on = null, advance_received_clp = null where id = %s", case)

    version = _owner(db, "select version from crm.opportunity where id = %s", case)[0][0]
    cases = V2CaseCommandRepository(psycopg.connect, runtime_dsn(db))
    body = SetWonAmountBody(opportunity_id=case, opportunity_version=version, won_net=3_000_000, note="la OC pide 3 balanzas")
    cases.execute(command_name=SET_WON_AMOUNT, operator=_operator(world), fields=validated_case(SET_WON_AMOUNT, body),
                  idempotency_key=f"pytest-oc-{next(_KEYS)}", digest=request_digest(SET_WON_AMOUNT, body))

    after = everything()
    # Every reader says 3.000.000 net / 3.570.000 with IVA: the quote's 1.000.000 is nowhere.
    assert after["calendario"] == [3_570_000]
    assert before["ocs"] == (1_190_000, None) and after["ocs"] == (3_570_000, 3_000_000)  # the Ventas list total and its «Cotizado · OC»
    assert after["meta"] == after["hoy"] == [3_000_000]
    assert after["gsf"] == before["gsf"] + 2_000_000
    assert after["sale"] == {"neto": 3_000_000, "iva": 570_000, "total": 3_570_000}
    assert after["won_amount"]["quoted_net"] == 1_000_000 and after["won_amount"]["oc_net"] == 3_000_000
    # The quote's cost estimate is for ONE balanza: it scales with the OC (×3), flagged estimated, with a warning.
    assert (after["cost"]["kind"], after["cost"]["neto"]) == ("estimado", 1_500_000)
    assert any("se escaló al monto de la OC" in w for w in after["warnings"])
    # The month's margin: sale 3.000.000, cost 1.500.000.
    ind = after["margin"]
    assert (ind["margen_mes_known"], ind["margen_mes_subtotal"], ind["margen_mes_costo"], ind["margen_mes_pct"]) == (
        True, 3_000_000, 1_500_000, 50.0)
    # Hoy's profit row is the ficha's: 3.000.000 - 1.500.000 - the PPM reserve (none stored: 0).
    row = next(r for r in read_hoy(repo)["money"]["ganancia"]["rows"] if r["case_id"] == case)
    assert (row["venta_net"], row["costo_net"], row["ganancia_net"]) == (3_000_000, 1_500_000, 1_500_000)
    # An invoiced net above the won net is the contador's signal that an override is missing.
    cleared = SetWonAmountBody(opportunity_id=case, opportunity_version=version + 1, won_net=None, note="era un error")
    cases.execute(command_name=SET_WON_AMOUNT, operator=_operator(world), fields=validated_case(SET_WON_AMOUNT, cleared),
                  idempotency_key=f"pytest-oc-{next(_KEYS)}", digest=request_digest(SET_WON_AMOUNT, cleared))
    assert everything()["calendario"] == [1_190_000]
    _owner(db, "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, "
               "total_amount, opportunity_id, case_link) values (33, %s, '2027-03-11', '76000000-1', 'CLIENTE OC SPA', "
               "3000000, 570000, 3570000, %s, 'operator')", next(_FOLIOS), case)
    found = [f for f in read_hoy(repo)["contador"]["findings"] if f["rule"] == "facturas_sobre_lo_ganado"]
    assert found and "Caso OC ficticio" in found[0]["labels"][0] and found[0]["amount_clp"] == 2_000_000


# ------------------------------------------------------------------ reclassify a purchase document

def _import_one_document(world, name, folio, net=1_000_000):
    """One SII document through the real importer (a gasto gets its expense), as the dashboard uploads it."""
    import psycopg

    from origenlab_api.v2.finance.commands import IMPORT_SII_PURCHASES
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.finance.sii_compras import parse_purchase_register

    csv = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;"
           "Monto IVA Recuperable;Monto IVA no Recuperable;Monto Total\n"
           f"1;33;Del Giro;76.543.210-K;{name};{folio};09/11/2026;0;{net};{round(net * 0.19)};0;{round(net * 1.19)}\n").encode()
    parsed = parse_purchase_register(csv)
    fields = {"expenses": [e.as_fields() for e in parsed.expenses], "skipped": parsed.skipped,
              "documents": [d.as_fields() for d in parsed.documents], "sha256": "0" * 64, "note": "prueba"}
    FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"])).execute(
        command_name=IMPORT_SII_PURCHASES, operator=_operator(world), fields=fields,
        idempotency_key=f"pytest-finance-{next(_KEYS)}", digest="d" * 64)
    [(doc,)] = _owner(world["db"], "select id::text from crm.purchase_document where folio = %s", folio)
    return doc


def _reclassify(world, doc, classification):
    return _run(world, RECLASSIFY_PURCHASE, ReclassifyPurchaseBody(
        purchase_document_id=doc, classification=classification, note="es mercadería para reventa"))


@needs_db
def test_a_gasto_that_is_goods_leaves_the_expenses_and_comes_back_without_being_counted_twice(world) -> None:
    from origenlab_api.v2.finance.importaciones import read_importaciones

    folio = next(_FOLIOS)
    doc = _import_one_document(world, "Maquinaria Ficticia SpA", folio)  # no keyword: the importer says gasto
    assert _owner(world["db"], "select classification, expense_id is not null from crm.purchase_document where id = %s", doc) == [("gasto", True)]
    [(expense_id,)] = _owner(world["db"], "select id::text from crm.expense where external_ref = %s", f"33:76543210-K:{folio}")
    assert [e["expense_id"] for e in _reads(world).expenses(month="2026-11-01")["items"]] == [expense_id]

    assert doc in [g["document_id"] for g in read_importaciones(_reads(world))["gasto_documents"]]
    done = _reclassify(world, doc, "mercaderia")
    assert doc not in [g["document_id"] for g in read_importaciones(_reads(world))["gasto_documents"]]
    assert (done["classification"], done["previous_classification"], done["expense_id"]) == ("mercaderia", "gasto", None)
    # Counted once: the expense is out of the month (soft-removed, with the note), the document is goods.
    assert _reads(world).expenses(month="2026-11-01")["items"] == []
    assert _owner(world["db"], "select removed_at is not null, remove_reason, version from crm.expense where id = %s", expense_id) == [
        (True, "es mercadería para reventa", 2)]
    assert _owner(world["db"], "select classification, expense_id from crm.purchase_document where id = %s", doc) == [("mercaderia", None)]
    assert [e for e, _ in _events(world, "purchase_document", doc)][-1] == "purchase_document.reclassified"
    assert [e for e, _ in _events(world, "expense", expense_id)][-1] == "expense.removed"
    # Goods can be assigned to a sale now.
    shown = [d for e in read_importaciones(_reads(world))["envios"] for d in e["documents"] if d["document_id"] == doc]
    assert len(shown) == 1

    for again, code in (("mercaderia", "purchase_classification_unchanged"),):
        with pytest.raises(CommandRefused) as refused:
            _reclassify(world, doc, again)
        assert (refused.value.status_code, refused.value.code) == (409, code)
    _reclassify(world, doc, "flete")  # goods <-> freight changes no expense

    # With a live allocation it cannot go back to gasto.
    case = _case(world, "Balanza reclasificada")
    _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(purchase_document_id=doc, allocations=[{"opportunity_id": case, "share": 0.5}], note="x"))
    with pytest.raises(CommandRefused) as assigned:
        _reclassify(world, doc, "gasto")
    assert (assigned.value.status_code, assigned.value.code) == (409, "purchase_document_has_allocations")
    [(alloc,)] = _owner(world["db"], "select id::text from crm.purchase_allocation where purchase_document_id = %s and removed_at is null", doc)
    _run(world, REMOVE_PURCHASE_ALLOCATION, RemovePurchaseAllocationBody(allocation_id=alloc, reason="error", note="x"))

    back = _reclassify(world, doc, "gasto")
    assert back["expense_id"] == expense_id  # the same expense is restored, not a second one
    assert [e["expense_id"] for e in _reads(world).expenses(month="2026-11-01")["items"]] == [expense_id]
    assert _owner(world["db"], "select count(*) from crm.expense where external_ref = %s", f"33:76543210-K:{folio}") == [(1,)]
    assert _owner(world["db"], "select removed_at is null, version from crm.expense where id = %s", expense_id) == [(True, 3)]


@needs_db
def test_goods_that_become_a_gasto_get_an_expense_and_customs_and_credit_notes_are_not_reclassifiable(world) -> None:
    folio = next(_FOLIOS)
    # A document with no expense on record (a goods import) becomes a gasto: one is created as the importer does.
    doc = _doc(world, folio, "mercaderia", "2026-11-09", 500_000, 95_000)
    done = _reclassify(world, doc, "gasto")
    assert done["classification"] == "gasto" and done["expense_id"]
    assert _owner(world["db"], "select amount_clp, category, source from crm.expense where id = %s", done["expense_id"]) == [
        (500_000, "otros", "sii_purchase")]  # the neto, not the total

    din = _doc(world, next(_FOLIOS), "importacion", "2026-10-20", 4_000_000, 760_000)
    credit = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, "
                    "net_amount, vat_recoverable, total_amount, classification, source_file_sha256) values (61, '76543210-K', "
                    "'Proveedor Ficticio SpA', %s, '2026-11-02', 1000, 190, 1190, 'nota_credito', %s) returning id::text",
                    next(_FOLIOS), "0" * 64)[0][0]
    for fixed in (din, credit):
        with pytest.raises(CommandRefused) as refused:
            _reclassify(world, fixed, "mercaderia")
        assert (refused.value.status_code, refused.value.code) == (409, "purchase_document_not_reclassifiable")
    with pytest.raises(CommandRefused) as missing:
        _reclassify(world, "00000000-0000-4000-8000-000000000000", "gasto")
    assert missing.value.status_code == 404


@needs_db
def test_a_historical_import_sale_is_a_clp_sale_once_it_has_an_amount_and_is_flagged_until_then(world) -> None:
    """A won quote written outside the app has no currency and no net: the OC's amount makes it a CLP sale with its real costs."""
    import psycopg

    from origenlab_api.v2.case_command_repository import V2CaseCommandRepository
    from origenlab_api.v2.case_commands import SET_WON_AMOUNT, SetWonAmountBody, validated_case
    from origenlab_api.v2.finance.calendario import _load
    from origenlab_api.v2.finance.hoy import read_hoy
    from origenlab_api.v2.finance.ocs import read_ocs
    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.venta import read_venta

    db = world["db"]
    day = date(2027, 4, 15)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: day)

    def historical(title):
        with psycopg.connect(db, autocommit=True) as conn, conn.cursor() as cur:
            cur.execute("set session_replication_role = replica")  # the stage walk is not under test
            cur.execute("set role origenlab_owner")
            cur.execute("insert into crm.organization (kind, name, confirmation) values ('company', %s, 'confirmed') returning id::text",
                        (f"Instituto Histórico {uuid.uuid4().hex[:6]}",))
            org = cur.fetchone()[0]
            cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values (%s, 'lead', %s, %s) returning id::text",
                        (title, world["operator_id"], org))
            case = cur.fetchone()[0]
            cur.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, confirmation, "
                        "confirmed_by_operator_id) values (%s, %s, 'requesting_institution', current_date, 'confirmed', %s)",
                        (case, org, world["operator_id"]))
            cur.execute("insert into crm.quote (opportunity_id, quote_number, number_origin) values (%s, %s, 'printed_historical') returning id::text",
                        (case, f"0{uuid.uuid4().hex[:5]}-27"))
            quote = cur.fetchone()[0]
            cur.execute("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                        "('gmail_message', %s, '{}'::jsonb, 'pending') returning id", (f"gmail_message:hist-{uuid.uuid4().hex}",))
            mail = cur.fetchone()[0]
            cur.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, origin_source_record_id) "
                        "values (%s, 1, 'sent', 'historical_import', %s, now(), %s)", (quote, uuid.uuid4().hex * 2, mail))
            cur.execute("update crm.opportunity set stage = 'won', closed_at = %s, won_quote_id = %s, won_revision_no = 1 where id = %s",
                        (datetime(2027, 4, 10, 12, 0, tzinfo=SANTIAGO_NOON), quote, case))
        return case

    with_amount, without = historical("Venta histórica con monto"), historical("Venta histórica sin monto")
    doc = _doc(world, next(_FOLIOS), "mercaderia", "2027-04-08", 500_000, 95_000)
    _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=doc, allocations=[{"opportunity_id": with_amount, "share": 1.0}], note="x"))

    def flagged(rule):
        return next((f for f in read_hoy(repo)["contador"]["findings"] if f["rule"] == rule), None)

    # No amount yet: no total, flagged, and the allocation already tells the pipeline the purchase was made.
    items = {i["opportunity_id"]: i for i in read_ocs(repo)["items"]}
    assert items[without]["total_con_iva"] is None and items[without]["sin_monto"] is True
    assert items[with_amount]["total_con_iva"] is None and items[with_amount]["sin_monto"] is True
    assert items[with_amount]["steps"][1]["state"] == "hecho" and items[with_amount]["steps"][1]["note"] == "compra en el SII"
    sin_monto = flagged("ventas_sin_monto")
    assert sin_monto["count"] >= 2 and "Venta histórica sin monto" in "".join(sin_monto["labels"] + [str(sin_monto)])
    assert not [g for g in repo.resumen()["ganado_mes"] if g["opportunity_id"] in (with_amount, without)]

    version = _owner(db, "select version from crm.opportunity where id = %s", with_amount)[0][0]
    body = SetWonAmountBody(opportunity_id=with_amount, opportunity_version=version, won_net=2_000_000, note="neto facturado")
    V2CaseCommandRepository(psycopg.connect, runtime_dsn(db)).execute(
        command_name=SET_WON_AMOUNT, operator=_operator(world), fields=validated_case(SET_WON_AMOUNT, body),
        idempotency_key=f"pytest-hist-{next(_KEYS)}", digest=request_digest(SET_WON_AMOUNT, body))

    ficha = read_venta(repo, with_amount)
    assert ficha["sale"] == {"neto": 2_000_000, "iva": 380_000, "total": 2_380_000}
    assert (ficha["cost"]["kind"], ficha["cost"]["neto"]) == ("real", 500_000)  # real costs only: nothing estimated, nothing scaled
    assert not any("escaló" in w for w in ficha["warnings"])
    assert ficha["ganancia_real"] == 1_500_000
    items = {i["opportunity_id"]: i for i in read_ocs(repo)["items"]}
    assert (items[with_amount]["total_con_iva"], items[with_amount]["sin_monto"]) == (2_380_000, False)
    assert items[with_amount]["steps"][1]["note"] == "compra en el SII"
    assert items[without]["sin_monto"] is True  # the other one still has none
    assert [g["net"] for g in repo.resumen()["ganado_mes"] if g["opportunity_id"] == with_amount] == [2_000_000]
    _, data = _load(repo)
    assert [w["amount"] for w in data["won"] if w["case_id"] == with_amount] == [2_380_000]
    labels = lambda f: " ".join(f["labels"]) if f else ""  # noqa: E731
    assert "Venta histórica con monto" not in labels(flagged("ventas_sin_monto"))
    assert "Venta histórica con monto" not in labels(flagged("ventas_sin_costo"))
    assert "Venta histórica con monto" not in labels(flagged("facturas_sobre_lo_ganado"))


@needs_db
def test_updating_an_f29_without_the_figures_it_does_not_show_keeps_the_stored_ones(world) -> None:
    first = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(
        period="2026-10", vat_debit=190_000, vat_credit=90_000, carried_credit=40_000, ppm_amount=2500, note="x"))
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(
        period="2026-10", expected_version=first["version"], ppm_amount=3000, note="x"))
    rows = _owner(world["db"], "select vat_debit, vat_credit, carried_credit, ppm_amount from crm.tax_period "
                               "where period = '2026-10-01'")
    assert rows == [(190_000, 90_000, 40_000, 3000)]


@needs_db
def test_a_partner_rule_dated_in_the_future_does_not_apply_before_its_day(world) -> None:
    from origenlab_api.v2.finance.hoy import _ANTICIPO_SQL
    from origenlab_api.v2.finance.reparto import _RULE_SQL, read_reparto
    from origenlab_api.v2.finance.venta import _PPM_SQL, _SPLIT_SQL

    for valid_from, name, split in (("2026-12-01", "opcion_a", 0.45), ("2099-01-01", "opcion_b", 0.4)):
        _run(world, SET_PARTNER_RULE, SetPartnerRuleBody.model_validate({
            "valid_from": valid_from, "rule_name": name, "arriendo_clp": 1, "sueldo_tatiana": 1, "tasa_sebastian": 0.01,
            "split_pct": split, "anticipo_min_net": 2_000_000 if split == 0.45 else 9_000_000, "note": "x"}))
    _owner(world["db"], "delete from crm.tax_period")
    for period, rate in (("2026-10-01", 0.0025), ("2099-03-01", 0.9)):
        _owner(world["db"], "insert into crm.tax_period (period, ppm_rate, source) values (%s, %s, 'estimado')", period, rate)
    reads = _reads(world)
    assert reads.settings()["partner_rule"]["rule_name"] == "opcion_a"
    assert read_reparto(reads, "2026-12")["split_pct"] == 0.45
    day = {"end": date(2027, 1, 1)}
    for sql, expected in ((_SPLIT_SQL, 0.45), (_RULE_SQL, 0.45), (_ANTICIPO_SQL, 2_000_000), (_PPM_SQL, 0.0025)):
        [row] = _run_sql(world, sql, day)
        assert float(row[-1] if sql is _RULE_SQL else row[0]) == expected, sql


def _run_sql(world, sql, params):
    import psycopg

    with psycopg.connect(world["db"]) as conn, conn.cursor() as cur:
        cur.execute("set role origenlab_owner")
        cur.execute(sql, params)
        return cur.fetchall()


@needs_db
def test_a_document_linked_directly_to_a_case_is_not_allocated_away_from_it_and_a_partial_split_is_flagged(world) -> None:
    flete = _doc(world, 1003, "flete", "2026-10-25", 100_000, 19_000)
    a, b = _case(world, "Balanza A"), _case(world, "Balanza B")
    _owner(world["db"], "update crm.purchase_document set opportunity_id = %s where id = %s", a, flete)
    with pytest.raises(CommandRefused) as refused:
        _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(
            purchase_document_id=flete, allocations=[{"opportunity_id": b, "share": 1}], note="x"))
    assert (refused.value.status_code, refused.value.code) == (409, "purchase_document_linked_to_case")
    out = _run(world, ALLOCATE_PURCHASE, AllocatePurchaseBody(
        purchase_document_id=flete, allocations=[{"opportunity_id": a, "share": 0.4}], note="x"))
    assert out["unassigned_share"] == "0.60000"


@needs_db
def test_a_won_usd_quote_with_an_oc_amount_gets_its_estimated_cost_unscaled_by_the_dollar_net(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.calendario import _COST_CASES_SQL, _load
    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.won_amount import estimate_factor_sql

    db = world["db"]
    day = date(2027, 4, 15)
    [(org,)] = _owner(db, "insert into crm.organization (kind, name, confirmation) values ('company', "
                          "'Instituto USD Ficticio', 'confirmed') returning id::text")
    with psycopg.connect(db) as conn, conn.cursor() as cur:
        cur.execute("set role origenlab_owner")
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values "
                    "('Caso USD ficticio', 'lead', %s, %s) returning id::text", (world["operator_id"], org))
        case = cur.fetchone()[0]
        cur.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, "
                    "confirmation, confirmed_by_operator_id) values (%s, %s, 'requesting_institution', "
                    "current_date, 'confirmed', %s)", (case, org, world["operator_id"]))
    [(quote,)] = _owner(db, "insert into crm.quote (opportunity_id, quote_number) values (%s, %s) returning id::text",
                        case, f"Q-U{uuid.uuid4().hex[:8]}")
    [(rev,)] = _owner(db, "insert into crm.quote_revision (quote_id, revision_no, status, quote_currency, price_decimals, "
                          "tax_rate, expense_allocation_mode, quote_fx_rate, quote_fx_as_of, quote_fx_source) "
                          "values (%s, 1, 'draft', 'USD', 2, 0, 'principal', 950, '2027-03-01', 'manual') "
                          "returning id::text", quote)
    _owner(db, "insert into crm.quote_line (quote_revision_id, line_no, line_kind, description, quantity, cost_currency, "
               "unit_cost, fx_rate, fx_as_of, fx_source, margin_mode, unit_price_qc, line_total_qc, item_type, is_principal) "
               "values (%s, 1, 'item', 'Balanza ficticia', 1, 'CLP', 2000000, 1, '2027-03-01', 'manual', 'none', 4000, 4000, "
               "'equipment', true)", rev)
    _owner(db, "update crm.quote_revision set status = 'approved', approved_at = now(), approved_by_operator_id = %s, "
               "party_snapshot = '{\"sold_to\": {}}', party_snapshot_version = 1, subtotal = 4000, discount_total = 0, "
               "tax_base = 4000, tax_total = 0, grand_total = 4000, totals_computed_at = now() where id = %s",
           world["operator_id"], rev)
    for step in ("qualifying", "qualified", "quoting", "negotiating"):
        _owner(db, "update crm.opportunity set stage = %s where id = %s", step, case)
    _owner(db, "update crm.opportunity set stage = 'won', closed_at = %s, won_quote_id = %s, won_revision_no = 1, "
               "won_net_override = 5000000 where id = %s", datetime(2027, 4, 10, 12, 0, tzinfo=SANTIAGO_NOON), quote, case)
    # D1: the factor is override CLP / USD net (1250 times) unless the quote is in CLP.
    [(factor,)] = _owner(db, f"select {estimate_factor_sql()} from crm.opportunity o join crm.quote_revision qr "
                             "on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no where o.id = %s", case)
    assert factor == 1
    # A5: its revenue is forecast (the override), so its cost is too, once, at the quote's own estimate.
    _, data = _load(FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: day))
    [c] = [c for c in data["cost_cases"] if c["case_id"] == case]
    assert (c["product_cost"], c["coverage"]) == (2_000_000, "full")


@needs_db
def test_the_expenses_of_a_mid_month_date_are_the_whole_months(world) -> None:
    _run(world, UPSERT_EXPENSE, UpsertExpenseBody(
        month=date(2025, 5, 1), category="servidores", amount_clp=12000, paid_by=None, note="hosting"))
    out = _reads(world).expenses(month="2025-05-15")
    assert (out["month"], out["total_clp"]) == ("2025-05-01", 12000)


@needs_db
def test_a_giros_read_or_a_tax_payment_dated_in_the_future_is_refused_and_so_is_a_ppm_rate_above_ten_percent(world) -> None:
    with pytest.raises(CommandRefused) as future_read:
        _run(world, IMPORT_SII_GIROS, ImportSiiGirosBody(read_on=date(2099, 1, 1), giros=[], note="x"))
    assert (future_read.value.status_code, future_read.value.code) == (422, "date_in_future")
    with pytest.raises(CommandRefused) as future_payment:
        _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody.model_construct(period="2027-06", paid_on=date(2099, 1, 1), paid_amount=100, note="x"))
    assert future_payment.value.code == "date_in_future"
    with pytest.raises(ValueError):  # pydantic's ValidationError: typing 25 in the PPM % form became 0,25
        RecordTaxPeriodBody(period="2027-06", ppm_rate=0.25, note="x")


@needs_db
def test_pedidos_estimados_skips_a_won_case_whose_cost_is_a_purchase_document(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    db = world["db"]
    [(org,)] = _owner(db, "insert into crm.organization (kind, name, confirmation) values ('company', "
                          "'Instituto PE Ficticio', 'confirmed') returning id::text")
    with psycopg.connect(db) as conn, conn.cursor() as cur:
        cur.execute("set role origenlab_owner")
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values "
                    "('Caso PE ficticio', 'lead', %s, %s) returning id::text", (world["operator_id"], org))
        case = cur.fetchone()[0]
        cur.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, "
                    "confirmation, confirmed_by_operator_id) values (%s, %s, 'requesting_institution', "
                    "current_date, 'confirmed', %s)", (case, org, world["operator_id"]))
    [(quote,)] = _owner(db, "insert into crm.quote (opportunity_id, quote_number) values (%s, %s) returning id::text",
                        case, f"Q-P{uuid.uuid4().hex[:8]}")
    [(rev,)] = _owner(db, "insert into crm.quote_revision (quote_id, revision_no, status, quote_currency, price_decimals, "
                          "tax_rate, expense_allocation_mode) values (%s, 1, 'draft', 'CLP', 0, 0.19, 'principal') "
                          "returning id::text", quote)
    _owner(db, "insert into crm.quote_line (quote_revision_id, line_no, line_kind, description, quantity, cost_currency, "
               "unit_cost, fx_rate, fx_as_of, fx_source, margin_mode, unit_price_qc, line_total_qc, item_type, is_principal) "
               "values (%s, 1, 'item', 'Balanza ficticia', 1, 'CLP', 400000, 1, '2027-03-01', 'manual', 'none', 1000000, 1000000, "
               "'equipment', true)", rev)
    _owner(db, "update crm.quote_revision set status = 'approved', approved_at = now(), approved_by_operator_id = %s, "
               "party_snapshot = '{\"sold_to\": {}}', party_snapshot_version = 1, subtotal = 1000000, discount_total = 0, "
               "tax_base = 1000000, tax_total = 190000, grand_total = 1190000, totals_computed_at = now() where id = %s",
           world["operator_id"], rev)
    for step in ("qualifying", "qualified", "quoting", "negotiating"):
        _owner(db, "update crm.opportunity set stage = %s where id = %s", step, case)
    _owner(db, "update crm.opportunity set stage = 'won', closed_at = now(), won_quote_id = %s, won_revision_no = 1 "
               "where id = %s", quote, case)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY)
    assert case in [p["opportunity_id"] for p in repo.resumen()["pedidos_estimados"]]  # no cost on record yet
    freight = _doc(world, 4002, "flete", "2026-11-10", 50_000, 9_500)
    _owner(db, "update crm.purchase_document set opportunity_id = %s where id = %s", case, freight)
    assert case in [p["opportunity_id"] for p in repo.resumen()["pedidos_estimados"]]  # freight alone is not the goods' cost
    doc = _doc(world, 4001, "mercaderia", "2026-11-10", 400_000, 76_000)
    _owner(db, "update crm.purchase_document set opportunity_id = %s where id = %s", case, doc)
    assert case not in [p["opportunity_id"] for p in repo.resumen()["pedidos_estimados"]]  # its cost is real now


@needs_db
def test_saving_only_the_payment_of_an_f29_keeps_its_ppm_total_and_official_source(world) -> None:
    first = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(
        period="2026-09", ppm_rate=0.0025, ppm_amount=2500, f29_total=52500, note="x"))
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(
        period="2026-09", expected_version=first["version"], paid_on=date(2026, 10, 12), paid_amount=52500, note="x"))
    rows = _owner(world["db"], "select ppm_rate::float8, ppm_amount, f29_total, source, paid_amount from crm.tax_period "
                               "where period = '2026-09-01'")
    assert rows == [(0.0025, 2500, 52500, "f29", 52500)]


@needs_db
def test_re_saving_an_f29_without_payment_fields_keeps_the_stored_payment(world) -> None:
    first = _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(
        period="2026-10", f29_total=52500, paid_on=date(2026, 11, 18), paid_amount=52500, note="x"))
    _run(world, RECORD_TAX_PERIOD, RecordTaxPeriodBody(period="2026-10", expected_version=first["version"], note="solo la nota"))
    rows = _owner(world["db"], "select paid_on, paid_amount from crm.tax_period where period = '2026-10-01'")
    assert rows == [(date(2026, 11, 18), 52500)]


@needs_db
def test_a_credit_note_does_not_remove_a_gasto_that_holds_a_split_of_an_entrega(world) -> None:
    held = "7;33;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;98770;09/08/2026;0;378151;71849;0;450000\n"
    note = "8;61;Del Giro;76.543.210-K;Inmobiliaria Ficticia SpA;71;21/08/2026;0;378151;71849;0;450000\n"
    _sii_upload(world, held)
    [(expense_id,)] = _owner(world["db"], "select id::text from crm.expense where external_ref = '33:76543210-K:98770'")
    [(op,)] = _owner(world["db"], "select id::text from platform.operator limit 1")
    [(t,)] = _owner(world["db"], "insert into crm.partner_transfer (partner, direction, transferred_on, amount_clp, registered_by_operator_id) "
                                 "values ('partner_b', 'in', date '2026-08-10', 100000, %s) returning id::text", op)
    _owner(world["db"], "insert into crm.partner_transfer_allocation (transfer_id, amount_clp, expense_id, created_by_operator_id) values (%s, 50000, %s, %s)",
           t, expense_id, op)
    _sii_upload(world, held + note)
    assert _gasto_state(world, 98770) == [(378151, False, None)]  # its split keeps it; the note stays «sin gasto asociado»

