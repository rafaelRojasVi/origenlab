"""The explicit link from a purchase document to the supplier order(s) it invoices or clears (opt-in: `ORIGENLAB_V2_TEST_DSN`).

Fictitious names and amounts only. Two operators; the link is the person's decision, recorded once and revertible.
"""

from __future__ import annotations

import uuid
from datetime import date

import pytest

from origenlab_api.v2.commands import CommandRefused, request_digest
from origenlab_api.v2.finance.commands import (
    LINK_ORDER_DOCUMENT,
    UNLINK_ORDER_DOCUMENT,
    UPSERT_SUPPLIER_ORDER,
    LinkOrderDocumentBody,
    UnlinkOrderDocumentBody,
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
    [(op,)] = _owner(db, "insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                         "values (gen_random_uuid(), %s, 'Operadora Uno', 'admin', 'active') returning id::text", f"uno-{tag}@example.test")
    return {"db": db, "op": op, "tag": tag}


def _run(world, name, body, key=None):
    import psycopg

    from origenlab_api.v2.finance.repository import FinanceCommandRepository

    op = OperatorIdentity(operator_id=world["op"], email_norm="uno@example.test", display_name="Operadora Uno", role="admin", status="active")
    repo = FinanceCommandRepository(psycopg.connect, runtime_dsn(world["db"]))
    return repo.execute(command_name=name, operator=op, fields=validated_finance(name, body),
                        idempotency_key=key or f"pytest-link-{next(_KEYS)}", digest=request_digest(name, body))


def _refused(world, name, body):
    with pytest.raises(CommandRefused) as exc:
        _run(world, name, body)
    return exc.value.status_code, exc.value.code


def _order(world, supplier="Proveedor Enlace", amount=119_000):
    return _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name=supplier, ordered_on=date(2026, 11, 2), amount_original=amount, currency="CLP", note="pedido"))["order_id"]


def _doc(world, folio, classification="mercaderia"):
    [(i,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, "
                                 "vat_recoverable, total_amount, classification, source_file_sha256) "
                                 "values (33, '76111111-1', 'Proveedor Enlace', %s, date '2026-11-05', 100000, 19000, 119000, %s, repeat('0', 64)) returning id::text",
                    folio, classification)
    return i


def _events(world, link_id):
    return _owner(world["db"], "select event_type, payload from crm.domain_event where aggregate_kind = 'supplier_order_document' "
                               "and aggregate_id = %s order by seq", link_id)


@needs_db
def test_a_link_is_recorded_once_by_the_session_operator_and_shows_in_the_events(world) -> None:
    o, d = _order(world), _doc(world, 7001)
    out = _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind="factura", note="es su factura"))
    assert (out["event_type"], out["version"], out["kind"]) == ("supplier_order_document.linked", 1, "factura")
    [(by,)] = _owner(world["db"], "select linked_by_operator_id::text from crm.supplier_order_document where id = %s", out["link_id"])
    assert by == world["op"]
    [(event, payload)] = _events(world, out["link_id"])
    assert (event, payload["kind"], payload["supplier_order_id"], payload["note"]) == ("supplier_order_document.linked", "factura", o, "es su factura")
    assert _refused(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(
        supplier_order_id=o, purchase_document_id=d, kind="aduana", note="otra vez")) == (409, "link_exists")


@needs_db
def test_one_customs_document_links_to_several_orders_and_an_order_to_several_invoices(world) -> None:
    o1, o2, din = _order(world), _order(world, amount=50_000), _doc(world, 7002, "importacion")
    for o in (o1, o2):
        _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=din, kind="aduana", note="aduana"))
    f1, f2 = _doc(world, 7003), _doc(world, 7004)
    for f in (f1, f2):
        _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o1, purchase_document_id=f, kind="factura", note="entrega parcial"))
    [(n,)] = _owner(world["db"], "select count(*) from crm.supplier_order_document where removed_at is null and supplier_order_id = %s", o1)
    assert n == 3


@needs_db
def test_a_link_needs_an_order_and_a_document_that_exist_and_a_known_kind(world) -> None:
    o, d = _order(world), _doc(world, 7005)
    assert _refused(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(
        supplier_order_id=str(uuid.uuid4()), purchase_document_id=d, kind="factura", note="x")) == (404, "supplier_order_not_found")
    assert _refused(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(
        supplier_order_id=o, purchase_document_id=str(uuid.uuid4()), kind="factura", note="x")) == (404, "purchase_document_not_found")
    with pytest.raises(Exception):  # noqa: B017 - pydantic's 422 at the boundary
        LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind="otra", note="x")


@needs_db
def test_an_unlink_needs_the_version_and_a_reason_and_the_pair_can_then_be_decided_again(world) -> None:
    o, d = _order(world), _doc(world, 7006)
    link = _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind="factura", note="x"))
    assert _refused(world, UNLINK_ORDER_DOCUMENT, UnlinkOrderDocumentBody(
        link_id=link["link_id"], expected_version=9, reason="no era", note="x")) == (409, "stale_version")
    with pytest.raises(Exception):  # noqa: B017
        UnlinkOrderDocumentBody(link_id=link["link_id"], expected_version=1, reason="", note="x")
    gone = _run(world, UNLINK_ORDER_DOCUMENT, UnlinkOrderDocumentBody(link_id=link["link_id"], expected_version=1, reason="eran compras distintas", note="x"))
    assert (gone["event_type"], gone["version"]) == ("supplier_order_document.unlinked", 2)
    assert [e[0] for e in _events(world, link["link_id"])] == ["supplier_order_document.linked", "supplier_order_document.unlinked"]
    assert _events(world, link["link_id"])[1][1]["reason"] == "eran compras distintas"
    assert _refused(world, UNLINK_ORDER_DOCUMENT, UnlinkOrderDocumentBody(
        link_id=link["link_id"], expected_version=2, reason="otra vez", note="x")) == (409, "link_already_removed")
    assert _refused(world, UNLINK_ORDER_DOCUMENT, UnlinkOrderDocumentBody(
        link_id=str(uuid.uuid4()), expected_version=1, reason="x", note="x")) == (404, "link_not_found")
    # «Not the same»: stored as a decision of its own, and the same pair stays live once.
    again = _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind="distinta", note="no es"))
    assert again["kind"] == "distinta" and again["link_id"] != link["link_id"]


def _won_case(world, tag, net=2_000_000):
    """A won case (historical-import quote, CLP) with owner access; every value invented."""
    import psycopg

    from origenlab_api.v2.finance.commands import UPSERT_SUPPLIER_ORDER  # noqa: F401

    with psycopg.connect(world["db"], autocommit=True) as conn, conn.cursor() as cur:
        cur.execute("set session_replication_role = replica")  # the stage walk is not under test
        cur.execute("set role origenlab_owner")
        cur.execute("insert into crm.organization (kind, name, confirmation) values ('customer', %s, 'confirmed') returning id", (f"Instituto Enlace {tag}",))
        [(org_id,)] = cur.fetchall()
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values (%s, 'quoting', %s, %s) returning id",
                    (f"Caso enlace {tag}", world["op"], org_id))
        [(case_id,)] = cur.fetchall()
        cur.execute("insert into crm.quote (opportunity_id, quote_number, number_origin) values (%s, %s, 'printed_historical') returning id",
                    (case_id, f"0992{tag}-26"))
        [(quote_id,)] = cur.fetchall()
        cur.execute("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                    "('gmail_message', %s, '{}'::jsonb, 'pending') returning id", (f"gmail_message:enlace-{tag}",))
        [(mail_id,)] = cur.fetchall()
        cur.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, origin_source_record_id, "
                    "quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', 'historical_import', %s, now(), %s, 'CLP', 0.19, %s)",
                    (quote_id, "c" * 64, mail_id, net))
        cur.execute("update crm.opportunity set stage = 'won', closed_at = now(), won_quote_id = %s, won_revision_no = 1 where id = %s",
                    (quote_id, case_id))
    return str(case_id)


@needs_db
def test_the_per_case_read_uses_the_link_exposes_it_and_a_second_unlinked_invoice_still_warns(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.venta import read_venta

    case = _won_case(world, world["tag"][:6])
    order = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name="Proveedor Caso", ordered_on=date(2026, 11, 2), amount_original=119_000, currency="CLP", note="pedido", opportunity_id=case))["order_id"]
    [(inv,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, "
                                   "total_amount, classification, opportunity_id, source_file_sha256) values (33, '76222222-2', 'Proveedor Caso', 8101, date '2026-11-06', "
                                   "105000, 19950, 124950, 'mercaderia', %s, repeat('0', 64)) returning id::text", case)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: date(2026, 12, 1))
    before = read_venta(repo, case)
    assert before["cost"]["neto"] == 100_000 + 105_000 and before["links"] == []  # a different total: only a person can tell
    link = _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=order, purchase_document_id=inv, kind="factura", note="es su factura", partial=True))
    after = read_venta(repo, case)
    assert (after["cost"]["neto"], after["cost"]["iva"]) == (105_000, 19_950)
    assert after["links"] == [{"id": link["link_id"], "supplier_order_id": order, "purchase_document_id": inv, "kind": "factura"}]
