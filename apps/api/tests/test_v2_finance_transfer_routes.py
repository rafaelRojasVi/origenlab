"""«Finanzas desde cero» routes without a database: the commands reach the repository with the session's operator
and an Idempotency-Key, a document upload stores `finance/<sha256>.<ext>` before it is recorded, and the signed
link opens a live document only. Every byte and name here is invented.
"""
from __future__ import annotations

import hashlib
import uuid

from fastapi import FastAPI
from fastapi.testclient import TestClient

from origenlab_api.commercial_operator_identity import OPERATOR_EMAIL_HEADER
from origenlab_api.errors import register_exception_handlers
from origenlab_api.v2.catalog.storage import FakeStorage
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.routes import finance_command_router, finance_read_router
from origenlab_api.v2.identity import LocalDevIdentity, OperatorIdentity, OperatorLookup

LOOPBACK = "postgresql://origenlab_api:pw@127.0.0.1:54332/origenlab_dev"
HEADERS = {OPERATOR_EMAIL_HEADER: "op@example.test"}
ROW = "00000000-0000-4000-8000-0000000000aa"
DOC = "00000000-0000-4000-8000-0000000000dd"
GONE = "00000000-0000-4000-8000-0000000000ee"
PDF = b"%PDF-1.7\n% ficticio\n%%EOF\n"


class _Lookup(OperatorLookup):
    def __init__(self, operator):
        self._operator = operator

    def by_email(self, email_norm):
        return self._operator


class _Repo:
    def __init__(self, storage, refusal=None):
        self.calls, self.stored_at_call, self._storage, self._refusal = [], [], storage, refusal

    def execute(self, **kw):
        self.calls.append(kw)
        self.stored_at_call.append(set(self._storage.objects))
        if self._refusal:
            raise self._refusal
        return {"document": {"document_id": DOC}, "replayed": False}


class _Reads:
    def __init__(self, document):
        self._document = document

    def finance_document(self, document_id, subject):
        self.asked = (document_id, subject)
        return self._document if document_id == DOC and subject == ("partner_transfer", ROW) else None

    def check_finance_subject(self, kind, subject_id):
        if subject_id == GONE:
            raise CommandRefused(404, "subject_not_found", "no such row")


def _client(role="admin", *, storage=True, refusal=None, document=None):
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(finance_command_router)
    app.include_router(finance_read_router)
    app.state.case_document_storage = FakeStorage("crm-documents") if storage else None
    app.state.v2_finance_command_repository = _Repo(app.state.case_document_storage or FakeStorage(), refusal)
    app.state.v2_finance_read_repository = _Reads(document)
    operator = OperatorIdentity(operator_id="00000000-0000-4000-8000-000000000001", email_norm="op@example.test",
                                display_name="Op", role=role, status="active")
    app.state.v2_identity = LocalDevIdentity(LOOPBACK, _Lookup(operator))
    return app, TestClient(app)


def _ikey():
    return {**HEADERS, "Idempotency-Key": uuid.uuid4().hex}


def _upload(client, data=PDF, **form):
    fields = {"subject_kind": "partner_transfer", "subject_id": ROW, "kind": "comprobante", "note": "comprobante", **form}
    return client.post("/v2/commands/attach-finance-document", headers=_ikey(), data=fields,
                       files={"file": ("comprobante.pdf", data, "application/octet-stream")})


def test_each_transfer_command_reaches_the_repository_with_the_operator_and_the_key() -> None:
    app, client = _client()
    body = {"partner": "sebastian", "direction": "in", "transferred_on": "2026-11-10", "amount_clp": 100000, "note": "entrega"}
    r = client.post("/v2/commands/upsert-partner-transfer", headers=_ikey(), json=body)
    assert r.status_code == 200, r.text
    call = app.state.v2_finance_command_repository.calls[-1]
    assert call["command_name"] == "upsert_partner_transfer" and call["fields"]["partner"] == "partner_b"
    assert call["operator"].operator_id == "00000000-0000-4000-8000-000000000001"
    for path, extra in (("confirm-partner-transfer", {}), ("remove-partner-transfer", {"reason": "dup"}), ("restore-partner-transfer", {}),
                        ("allocate-partner-transfer", {"allocations": [{"amount_clp": 5, "is_retiro": True}]}),
                        ("remove-finance-document", {"document_id": DOC})):
        payload = {"transfer_id": ROW, "expected_version": 1, "note": "x", **extra} if path != "remove-finance-document" else {"note": "x", **extra}
        assert client.post(f"/v2/commands/{path}", headers=_ikey(), json=payload).status_code == 200, path
    assert client.post("/v2/commands/set-paid-by", headers=_ikey(), json={
        "subject_kind": "expense", "subject_id": ROW, "expected_version": 1, "paid_by": "tatiana", "note": "x"}).status_code == 200


def test_a_viewer_and_a_missing_key_are_refused_and_a_body_cannot_name_the_operator() -> None:
    _, viewer = _client("viewer")
    body = {"partner": "sebastian", "direction": "in", "transferred_on": "2026-11-10", "amount_clp": 100, "note": "x"}
    assert viewer.post("/v2/commands/upsert-partner-transfer", headers=_ikey(), json=body).status_code == 403
    _, admin = _client()
    assert admin.post("/v2/commands/upsert-partner-transfer", headers=HEADERS, json=body).status_code in (400, 422)
    assert admin.post("/v2/commands/upsert-partner-transfer", headers=_ikey(), json={**body, "registered_by_operator_id": ROW}).status_code == 422
    assert admin.post("/v2/commands/upsert-partner-transfer", headers=_ikey(), json={**body, "amount_clp": 0}).status_code == 422


def test_a_refusal_keeps_its_status_and_code() -> None:
    _, client = _client(refusal=CommandRefused(409, "confirmation_by_registrant", "no"))
    r = client.post("/v2/commands/confirm-partner-transfer", headers=_ikey(), json={"transfer_id": ROW, "expected_version": 1, "note": "x"})
    assert r.status_code == 409 and "confirmation_by_registrant" in r.text


def test_an_upload_is_stored_under_finance_first_then_recorded_over_its_hash() -> None:
    app, client = _client()
    r = _upload(client)
    sha = hashlib.sha256(PDF).hexdigest()
    assert r.status_code == 200, r.text
    repo = app.state.v2_finance_command_repository
    assert repo.stored_at_call == [{f"finance/{sha}.pdf"}]  # the object existed when the command ran
    fields = repo.calls[0]["fields"]
    assert (fields["storage_path"], fields["sha256"], fields["content_type"], fields["subject_kind"]) == (
        f"finance/{sha}.pdf", sha, "application/pdf", "partner_transfer")
    assert "_data" not in fields


def test_an_upload_of_the_wrong_type_or_without_storage_or_with_a_bad_subject_is_refused() -> None:
    app, client = _client()
    assert _upload(client, b"MZ not a document", kind="otro").status_code == 415
    assert _upload(client, subject_kind="case").status_code == 422
    assert _upload(client, subject_id="nope").status_code == 422
    assert app.state.v2_finance_command_repository.calls == []
    _, none = _client(storage=False)
    assert _upload(none).status_code == 503


def test_the_signed_link_opens_a_live_document_and_a_removed_one_is_a_404() -> None:
    _, client = _client(document={"storage_path": "finance/" + "a" * 64 + ".pdf", "original_filename": "c.pdf"})
    own = {"subject_kind": "partner_transfer", "subject_id": ROW}
    ok = client.get(f"/v2/workspace/finance/finance-documents/{DOC}/url", headers=HEADERS, params=own)
    assert ok.status_code == 200 and ok.json()["filename"] == "c.pdf" and ok.headers["cache-control"] == "no-store"
    assert client.get(f"/v2/workspace/finance/finance-documents/{ROW}/url", headers=HEADERS, params=own).status_code == 404


def test_the_signed_link_asked_with_a_row_opens_only_that_rows_document() -> None:
    _, client = _client(document={"storage_path": "finance/" + "a" * 64 + ".pdf", "original_filename": "c.pdf"})
    url = f"/v2/workspace/finance/finance-documents/{DOC}/url"
    assert client.get(url, headers=HEADERS, params={"subject_kind": "partner_transfer", "subject_id": ROW}).status_code == 200
    assert client.get(url, headers=HEADERS, params={"subject_kind": "partner_transfer", "subject_id": GONE}).status_code == 404
    assert client.get(url, headers=HEADERS, params={"subject_kind": "partner_transfer"}).status_code == 422  # one half of the pair is no question
    assert client.get(url, headers=HEADERS).status_code == 422  # and neither is none: a link is only asked for with the row the document hangs on
    assert client.get(url, headers=HEADERS, params={"subject_kind": "supplier_order", "subject_id": ROW}).status_code == 404  # the right id under the wrong kind of row


def test_the_read_routes_are_get_only_and_validate_their_query() -> None:
    app, client = _client()

    class Repo:
        def __getattr__(self, name):
            raise AssertionError(name)

    app.state.v2_finance_read_repository = Repo()
    for path in ("mi-plata", "gastos", "compras", "registro", "export.xlsx"):
        assert client.post(f"/v2/workspace/finance/{path}", headers=HEADERS).status_code == 405, path
    assert client.get("/v2/workspace/finance/gastos?period=2026-13", headers=HEADERS).status_code == 422
    assert client.get("/v2/workspace/finance/registro?subject_kind=expense", headers=HEADERS).status_code == 422
    assert client.get("/v2/workspace/finance/registro?subject_kind=nonsense&subject_id=" + ROW, headers=HEADERS).status_code == 422


def test_link_and_unlink_reach_the_repository_with_the_operator_and_validate_their_body() -> None:
    app, client = _client()
    link = {"supplier_order_id": ROW, "purchase_document_id": DOC, "kind": "aduana", "note": "es su aduana"}
    assert client.post("/v2/commands/link-order-document", headers=_ikey(), json=link).status_code == 200
    call = app.state.v2_finance_command_repository.calls[-1]
    assert call["command_name"] == "link_order_document" and call["fields"]["kind"] == "aduana"
    assert client.post("/v2/commands/unlink-order-document", headers=_ikey(),
                       json={"link_id": ROW, "expected_version": 1, "reason": "no era", "note": "x"}).status_code == 200
    assert client.post("/v2/commands/link-order-document", headers=_ikey(), json={**link, "kind": "otra"}).status_code == 422
    assert client.post("/v2/commands/unlink-order-document", headers=_ikey(), json={"link_id": ROW, "expected_version": 1, "reason": "", "note": "x"}).status_code == 422
    assert client.post("/v2/commands/link-order-document", headers=HEADERS, json=link).status_code in (400, 422)



def test_payee_and_pay_orders_reach_the_repository_and_validate_their_body() -> None:
    app, client = _client()
    assert client.post("/v2/commands/upsert-supplier-payee", headers=_ikey(),
                       json={"supplier_key": "  Proveedor   Ficticio ", "details": "Banco Ficticio · cuenta 0000", "note": "datos"}).status_code == 200
    call = app.state.v2_finance_command_repository.calls[-1]
    assert call["command_name"] == "upsert_supplier_payee" and call["fields"]["supplier_key"] == "proveedor ficticio"
    pay = {"order_ids": [ROW], "paid_to": "proveedor", "transferred_on": "2026-12-10", "amount_clp": 601000, "note": "pago"}
    assert client.post("/v2/commands/pay-orders-by-partner", headers=_ikey(), json=pay).status_code == 200
    call = app.state.v2_finance_command_repository.calls[-1]
    assert call["command_name"] == "pay_orders_by_partner" and call["fields"]["order_ids"] == [ROW]
    assert client.post("/v2/commands/pay-orders-by-partner", headers=_ikey(), json={**pay, "order_ids": [ROW, ROW]}).status_code == 422
    assert client.post("/v2/commands/pay-orders-by-partner", headers=_ikey(), json={**pay, "paid_to": "tatiana"}).status_code == 422
    assert client.post("/v2/commands/upsert-supplier-payee", headers=_ikey(), json={"supplier_key": "x", "details": "   ", "note": "d"}).status_code == 422

def test_the_new_commands_of_the_last_pass_reach_the_repository_and_validate_their_body() -> None:
    app, client = _client()
    removal = {"period": "2026-11", "expected_version": 1, "clear_payment": True, "note": "lo anoté por error"}
    assert client.post("/v2/commands/remove-tax-period", headers=_ikey(), json=removal).status_code == 200
    call = app.state.v2_finance_command_repository.calls[-1]
    assert call["command_name"] == "remove_tax_period" and call["fields"]["period"].isoformat() == "2026-11-01" and call["fields"]["clear_payment"] is True
    assert client.post("/v2/commands/remove-tax-period", headers=_ikey(), json={**removal, "period": "2026-13"}).status_code == 422
    assert client.post("/v2/commands/remove-tax-period", headers=_ikey(), json={k: v for k, v in removal.items() if k != "expected_version"}).status_code == 422
    row = {"paid_on": "2026-12-10", "paid_by": "sebastian", "with_partner_entrega": True, "note": "pago",
           "lines": [{"subject_kind": "purchase_document", "subject_id": ROW, "amount_clp": 119000}]}
    assert client.post("/v2/commands/add-row-payment", headers=_ikey(), json=row).status_code == 200
    assert app.state.v2_finance_command_repository.calls[-1]["fields"]["with_partner_entrega"] is True
    assert client.post("/v2/commands/add-row-payment", headers=_ikey(), json={**row, "paid_by": "tatiana"}).status_code == 422  # his entrega is for his money only


def test_an_upload_to_a_row_that_is_not_there_stores_no_object() -> None:
    app, client = _client()
    r = _upload(client, subject_id=GONE)
    assert r.status_code == 404 and "subject_not_found" in r.text
    assert app.state.case_document_storage.objects == {} and app.state.v2_finance_command_repository.calls == []


def test_an_upload_needs_no_note() -> None:
    app, client = _client()
    r = client.post("/v2/commands/attach-finance-document", headers=_ikey(), data={"subject_kind": "expense", "subject_id": ROW},
                    files={"file": ("f.pdf", PDF, "application/pdf")})
    assert r.status_code == 200, r.text
    assert app.state.v2_finance_command_repository.calls[0]["fields"]["note"] is None


NOTICE = ("From: avisos@banco.example\nDate: Thu, 24 Sep 2026 18:55:00 -0300\nSubject: Transferencia recibida\n\n"
          "Se abonaron $600.000 a la cuenta 12345678.\n").encode()


def test_a_bank_notice_as_text_is_a_comprobante_only_stored_as_text_and_always_downloaded() -> None:
    app, client = _client(document={"storage_path": "x.eml", "original_filename": "aviso 1.eml", "content_type": "message/rfc822"})
    ok = _upload(client, NOTICE)
    assert ok.status_code == 200, ok.text
    call = app.state.v2_finance_command_repository.calls[-1]["fields"]
    assert call["content_type"] == "message/rfc822" and call["storage_path"].endswith(".eml")
    assert list(app.state.case_document_storage.objects.values())[0][1] == "text/plain; charset=utf-8"  # never an HTML-able type
    assert _upload(client, b"Aviso de abono por $5.000\n").status_code == 200
    assert app.state.v2_finance_command_repository.calls[-1]["fields"]["content_type"] == "text/plain"
    # only a comprobante; never markup, binary, a non-UTF-8 file or something big
    assert _upload(client, NOTICE, kind="factura").status_code == 415
    for bad in (b"<html><script>alert(1)</script></html>", b"\x00\x01binary", "aviso \xe1".encode("latin-1"), b"x" * (256 * 1024 + 1), b"   \n "):
        assert _upload(client, bad).status_code == 415, bad[:20]
    link = client.get(f"/v2/workspace/finance/finance-documents/{DOC}/url", headers=HEADERS, params={"subject_kind": "partner_transfer", "subject_id": ROW}).json()["url"]
    assert link.endswith("&download=aviso%201.eml")


def test_the_sii_cession_notice_and_the_settlement_attach_to_an_invoice_cession() -> None:
    app, client = _client()
    assert _upload(client, NOTICE, subject_kind="invoice_cession").status_code == 200  # the SII notice as a text comprobante
    assert _upload(client, PDF, subject_kind="invoice_cession", kind="otro").status_code == 200  # the factor's settlement
    assert [c["fields"]["subject_kind"] for c in app.state.v2_finance_command_repository.calls] == ["invoice_cession", "invoice_cession"]
