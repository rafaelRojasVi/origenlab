"""The routes of the finance facts (`finance/facts.py`) without a database: each reaches the repository with the session's operator and an
Idempotency-Key; a viewer, a missing key, a negative amount, a future day or a body that names the operator are refused. Invented values only."""
from __future__ import annotations

import pytest

from test_v2_finance_transfer_routes import HEADERS, ROW, _client, _ikey

COMMANDS = {
    "record-bank-balance": ("record_bank_balance", {"read_on": "2026-12-01", "amount_clp": 4_500_000}),
    "remove-bank-balance": ("remove_bank_balance", {"balance_id": ROW}),
    "record-tgr-agreement": ("record_tgr_agreement", {"resolution": "RES-FICTICIA-1", "agreed_on": "2026-11-20", "giro_folios": [7001], "total_clp": 600_000,
                                                       "instalments": [{"number": 1, "due_on": "2026-12-15", "amount_clp": 300_000}]}),
    "record-tgr-giro-totals": ("record_tgr_giro_totals", {"read_on": "2026-12-24", "giros": [{"folio": 7001, "total_clp": 270_000}]}),
    "remove-tgr-agreement": ("remove_tgr_agreement", {"agreement_id": ROW}),
    "record-tgr-instalment-payment": ("record_tgr_instalment_payment", {"instalment_id": ROW, "expected_version": 1, "paid_on": "2026-12-14", "paid_amount_clp": 300_000}),
    "remove-tgr-instalment-payment": ("remove_tgr_instalment_payment", {"instalment_id": ROW, "expected_version": 2}),
    "set-cession-client-due": ("set_cession_client_due", {"cession_id": ROW, "expected_version": 1, "client_due_on": "2026-12-20"}),
    "record-cession-client-payment": ("record_cession_client_payment", {"cession_id": ROW, "expected_version": 1, "paid_on": "2026-12-01"}),
    "remove-cession-client-payment": ("remove_cession_client_payment", {"cession_id": ROW, "expected_version": 2}),
    "set-assumed-pay-on": ("set_assumed_pay_on", {"order_id": ROW, "expected_version": 1, "assumed_pay_on": "2027-01-12"}),
    "set-import-estimate": ("set_import_estimate", {"order_id": ROW, "expected_version": 1, "import_estimate_clp": 900_000}),
    "link-advance-to-invoice": ("link_advance_to_invoice", {"opportunity_id": ROW, "opportunity_version": 2, "invoice_id": ROW, "invoice_version": 3}),
    "unlink-advance-from-invoice": ("unlink_advance_from_invoice", {"opportunity_id": ROW, "opportunity_version": 3, "invoice_id": ROW, "invoice_version": 4, "payment_id": ROW}),
}


@pytest.mark.parametrize("path", COMMANDS)
def test_each_fact_command_reaches_the_repository_with_the_operator_and_the_key(path: str) -> None:
    name, body = COMMANDS[path]
    app, client = _client()
    assert client.post(f"/v2/commands/{path}", headers=_ikey(), json={**body, "note": "motivo"}).status_code == 200
    call = app.state.v2_finance_command_repository.calls[-1]
    assert call["command_name"] == name and call["operator"].role == "admin" and call["fields"]["note"] == "motivo"


@pytest.mark.parametrize("path", COMMANDS)
def test_a_viewer_a_missing_key_a_blank_note_and_a_named_operator_are_refused(path: str) -> None:
    _, body = COMMANDS[path]
    body = {**body, "note": "motivo"}
    app, viewer = _client("viewer")
    assert viewer.post(f"/v2/commands/{path}", headers=_ikey(), json=body).status_code == 403
    app, admin = _client()
    assert admin.post(f"/v2/commands/{path}", headers=HEADERS, json=body).status_code in (400, 422)  # no Idempotency-Key
    assert admin.post(f"/v2/commands/{path}", headers=_ikey(), json={**body, "note": "  "}).status_code == 422
    assert admin.post(f"/v2/commands/{path}", headers=_ikey(), json={k: v for k, v in body.items() if k != "note"}).status_code == 422
    assert admin.post(f"/v2/commands/{path}", headers=_ikey(), json={**body, "recorded_by_operator_id": ROW}).status_code == 422
    assert app.state.v2_finance_command_repository.calls == []


def test_a_negative_amount_a_future_day_a_missing_version_and_a_repeated_number_are_422() -> None:
    app, client = _client()
    post = lambda path, **b: client.post(f"/v2/commands/{path}", headers=_ikey(), json={**COMMANDS[path][1], "note": "x", **b}).status_code  # noqa: E731
    assert post("record-bank-balance", amount_clp=-1) == 422 and post("record-bank-balance", read_on="2999-01-01") == 422
    assert post("record-tgr-instalment-payment", paid_amount_clp=0) == 422 and post("record-tgr-instalment-payment", paid_on="2999-01-01") == 422
    assert post("record-tgr-agreement", total_clp=-5) == 422 and post("record-tgr-agreement", instalments=[]) == 422
    assert post("record-tgr-agreement", instalments=[{"number": 1, "due_on": "2026-12-15", "amount_clp": -1}]) == 422
    assert post("record-tgr-giro-totals", giros=[{"folio": 7001, "total_clp": 0}]) == 422 and post("record-tgr-giro-totals", read_on="2999-01-01") == 422
    assert post("record-tgr-giro-totals", giros=[{"folio": 7001, "total_clp": 5}, {"folio": 7001, "total_clp": 6}]) == 422  # the same folio twice
    two = [{"number": 1, "due_on": "2026-12-15", "amount_clp": 1}, {"number": 1, "due_on": "2027-01-15", "amount_clp": 1}]
    assert post("record-tgr-agreement", instalments=two) == 422  # the same number twice: refused before it reaches the database
    assert post("set-import-estimate", import_estimate_clp=-1) == 422 and post("set-import-estimate", import_estimate_clp=1.5) == 422
    for path in ("set-cession-client-due", "set-assumed-pay-on", "set-import-estimate", "record-cession-client-payment", "remove-tgr-instalment-payment"):
        body = {k: v for k, v in COMMANDS[path][1].items() if k != "expected_version"}
        assert client.post(f"/v2/commands/{path}", headers=_ikey(), json={**body, "note": "x"}).status_code == 422, path  # an edit names the version it read
    assert app.state.v2_finance_command_repository.calls == []


def test_the_clearing_of_a_day_is_a_null_not_a_missing_field() -> None:
    app, client = _client()
    r = client.post("/v2/commands/set-assumed-pay-on", headers=_ikey(), json={"order_id": ROW, "expected_version": 1, "assumed_pay_on": None, "note": "ya no"})
    assert r.status_code == 200 and app.state.v2_finance_command_repository.calls[-1]["fields"]["assumed_pay_on"] is None


def test_restoring_an_estimate_needs_its_day_and_its_author_together() -> None:
    app, client = _client()
    post = lambda **b: client.post("/v2/commands/set-import-estimate", headers=_ikey(), json={**COMMANDS["set-import-estimate"][1], "note": "x", **b}).status_code  # noqa: E731
    assert post(restore_at="2026-12-20T10:00:00+00:00", restore_by_operator_id=ROW) == 200
    assert post(restore_at="2026-12-20T10:00:00+00:00") == 422 and post(restore_by_operator_id=ROW) == 422  # one without the other
    assert post(restore_at="2026-12-20T10:00:00", restore_by_operator_id=ROW) == 422  # no time zone
    assert post(import_estimate_clp=None, restore_at="2026-12-20T10:00:00+00:00", restore_by_operator_id=ROW) == 422  # nothing to restore
