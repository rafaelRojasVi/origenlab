"""The finance facts a person types (`finance/facts.py`; opt-in: `ORIGENLAB_V2_TEST_DSN`): each command, its inverse, its refusals and its event.
Fictitious names and amounts only."""

from __future__ import annotations

import uuid
from datetime import date

import pytest

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    RECORD_BANK_BALANCE,
    RECORD_CESSION_CLIENT_PAYMENT,
    RECORD_TGR_AGREEMENT,
    RECORD_TGR_GIRO_TOTALS,
    RECORD_TGR_INSTALMENT_PAYMENT,
    REMOVE_BANK_BALANCE,
    REMOVE_CESSION_CLIENT_PAYMENT,
    REMOVE_SUPPLIER_ORDER,
    REMOVE_TGR_AGREEMENT,
    REMOVE_TGR_INSTALMENT_PAYMENT,
    SET_ASSUMED_PAY_ON,
    SET_CESSION_CLIENT_DUE,
    SET_IMPORT_ESTIMATE,
    UNDO_INVOICE_CESSION,
    RecordBankBalanceBody,
    RecordCessionClientPaymentBody,
    RecordTgrAgreementBody,
    RecordTgrGiroTotalsBody,
    TgrGiroTotal,
    RecordTgrInstalmentPaymentBody,
    RemoveBankBalanceBody,
    RemoveCessionClientPaymentBody,
    RemoveSupplierOrderBody,
    RemoveTgrAgreementBody,
    RemoveTgrInstalmentPaymentBody,
    SetAssumedPayOnBody,
    SetCessionClientDueBody,
    SetImportEstimateBody,
    TgrInstalment,
    UndoInvoiceCessionBody,
)

from test_v2_finance_cession_db import _cede, _invoice  # noqa: F401
from test_v2_finance_links_db import _order, _owner, _refused, _run, db, needs_db, world  # noqa: F401


def _events(world, kind, id_):
    return _owner(world["db"], "select event_type, payload from crm.domain_event where aggregate_kind = %s and aggregate_id = %s order by seq", kind, id_)


def _balance(world, **kw):
    return _run(world, RECORD_BANK_BALANCE, RecordBankBalanceBody(read_on=kw.pop("read_on", date(2026, 12, 1)), amount_clp=kw.pop("amount_clp", 4_500_000), note="leído del cartola", **kw))


def _agreement(world, resolution="RES-FICTICIA-1"):
    return _run(world, RECORD_TGR_AGREEMENT, RecordTgrAgreementBody(
        resolution=resolution, agreed_on=date(2026, 11, 20), giro_folios=[7001, 7002], total_clp=600_000, has_condonacion=True, note="convenio",
        instalments=[TgrInstalment(number=1, due_on=date(2026, 12, 15), amount_clp=300_000), TgrInstalment(number=2, due_on=date(2027, 1, 15), amount_clp=300_000)]))


@needs_db
def test_a_bank_reading_is_recorded_once_per_account_and_day_and_removed_with_a_reason(world) -> None:
    out = _balance(world, account="Banco Ficticio ···0000", balance_note="cartola de diciembre")
    assert out["event_type"] == "bank_balance.recorded"
    [(by, amount, account, src)] = _owner(world["db"], "select recorded_by_operator_id::text, amount_clp, account, note from crm.bank_balance where id = %s", out["balance_id"])
    assert (by, amount, account, src) == (world["op"], 4_500_000, "Banco Ficticio ···0000", "cartola de diciembre")
    assert _refused(world, RECORD_BANK_BALANCE, RecordBankBalanceBody(read_on=date(2026, 12, 1), account="banco ficticio ···0000", amount_clp=1, note="otra vez")) == (409, "bank_balance_exists")
    assert _balance(world, account="Otra cuenta")["balance_id"] != out["balance_id"]  # another account, same day: fine
    assert _balance(world, read_on=date(2026, 12, 2), account="Banco Ficticio ···0000", amount_clp=0)["event_type"] == "bank_balance.recorded"  # zero is a balance
    gone = _run(world, REMOVE_BANK_BALANCE, RemoveBankBalanceBody(balance_id=out["balance_id"], note="me equivoqué de cuenta"))
    assert gone["event_type"] == "bank_balance.removed"
    [(reason, who)] = _owner(world["db"], "select remove_reason, removed_by_operator_id::text from crm.bank_balance where id = %s", out["balance_id"])
    assert (reason, who) == ("me equivoqué de cuenta", world["op"])
    assert _refused(world, REMOVE_BANK_BALANCE, RemoveBankBalanceBody(balance_id=out["balance_id"], note="x")) == (409, "bank_balance_removed")
    assert _refused(world, REMOVE_BANK_BALANCE, RemoveBankBalanceBody(balance_id=str(uuid.uuid4()), note="x")) == (404, "bank_balance_not_found")
    assert _balance(world, account="Banco Ficticio ···0000")["balance_id"] != out["balance_id"]  # the undo of a removal is typing it again
    assert [e[0] for e in _events(world, "bank_balance", out["balance_id"])] == ["bank_balance.recorded", "bank_balance.removed"]
    assert _events(world, "bank_balance", out["balance_id"])[1][1]["reason"] == "me equivoqué de cuenta"


@needs_db
def test_a_bank_reading_refuses_a_negative_amount_a_future_day_and_a_blank_note(world) -> None:
    for bad in ({"amount_clp": -1}, {"read_on": date(2999, 1, 1)}, {"account": ""}, {"note": "  "}):
        with pytest.raises(Exception):  # noqa: B017 - pydantic's 422 at the boundary
            RecordBankBalanceBody(**{"read_on": date(2026, 12, 1), "amount_clp": 1, "note": "x", **bad})


@needs_db
def test_a_replay_of_the_same_key_returns_the_same_answer_and_writes_nothing_more(world) -> None:
    body = RecordBankBalanceBody(read_on=date(2026, 12, 3), amount_clp=10, note="x")
    first = _run(world, RECORD_BANK_BALANCE, body, key="pytest-facts-replay")
    again = _run(world, RECORD_BANK_BALANCE, body, key="pytest-facts-replay")
    assert again["balance_id"] == first["balance_id"] and again["replayed"] is True
    assert len(_events(world, "bank_balance", first["balance_id"])) == 1


@needs_db
def test_an_agreement_with_its_instalments_is_recorded_once_per_resolution_and_removed_with_a_reason(world) -> None:
    out = _agreement(world)
    assert out["event_type"] == "tgr_agreement.recorded" and len(out["instalment_ids"]) == 2
    [(n, folios)] = _owner(world["db"], "select (select count(*) from crm.tgr_agreement_instalment where agreement_id = a.id), giro_folios from crm.tgr_agreement a where id = %s", out["agreement_id"])
    assert (n, folios) == (2, [7001, 7002])
    assert _refused(world, RECORD_TGR_AGREEMENT, RecordTgrAgreementBody(
        resolution="RES-FICTICIA-1", agreed_on=date(2026, 11, 21), giro_folios=[1], total_clp=1, instalments=[TgrInstalment(number=1, due_on=date(2027, 1, 1), amount_clp=1)],
        note="repetido")) == (409, "tgr_agreement_exists")
    assert _refused(world, RECORD_TGR_AGREEMENT, RecordTgrAgreementBody(
        resolution="RES-FICTICIA-2", agreed_on=date(2026, 11, 21), giro_folios=[1], total_clp=2, note="x",
        instalments=[TgrInstalment(number=1, due_on=date(2027, 1, 1), amount_clp=1), TgrInstalment(number=1, due_on=date(2027, 2, 1), amount_clp=1)])) == (422, "instalment_number_repeated")
    assert _refused(world, RECORD_TGR_AGREEMENT, RecordTgrAgreementBody(
        resolution="RES-FICTICIA-3", agreed_on=date(2026, 11, 21), giro_folios=[5, 5], total_clp=1, note="x", instalments=[TgrInstalment(number=1, due_on=date(2027, 1, 1), amount_clp=1)])) == (422, "giro_folio_repeated")
    for bad in ({"total_clp": 0}, {"giro_folios": []}, {"instalments": []}, {"agreed_on": date(2999, 1, 1)}):
        with pytest.raises(Exception):  # noqa: B017
            RecordTgrAgreementBody(**{"resolution": "R", "agreed_on": date(2026, 11, 21), "giro_folios": [1], "total_clp": 1, "note": "x",
                                      "instalments": [TgrInstalment(number=1, due_on=date(2027, 1, 1), amount_clp=1)], **bad})
    with pytest.raises(Exception):  # noqa: B017 - an instalment of zero pesos
        TgrInstalment(number=1, due_on=date(2027, 1, 1), amount_clp=0)
    gone = _run(world, REMOVE_TGR_AGREEMENT, RemoveTgrAgreementBody(agreement_id=out["agreement_id"], note="era el convenio de otro giro"))
    assert gone["event_type"] == "tgr_agreement.removed"
    assert _refused(world, REMOVE_TGR_AGREEMENT, RemoveTgrAgreementBody(agreement_id=out["agreement_id"], note="x")) == (409, "tgr_agreement_removed")
    assert _refused(world, REMOVE_TGR_AGREEMENT, RemoveTgrAgreementBody(agreement_id=str(uuid.uuid4()), note="x")) == (404, "tgr_agreement_not_found")
    assert _agreement(world)["agreement_id"] != out["agreement_id"]  # typed again after the removal
    assert [e[0] for e in _events(world, "tgr_agreement", out["agreement_id"])] == ["tgr_agreement.recorded", "tgr_agreement.removed"]


@needs_db
def test_an_instalment_is_marked_paid_and_unmarked_at_its_version_and_blocks_its_agreement_removal(world) -> None:
    a = _agreement(world, "RES-FICTICIA-9")
    i1 = a["instalment_ids"][0]
    pay = lambda **kw: RecordTgrInstalmentPaymentBody(instalment_id=i1, expected_version=kw.pop("v", 1), paid_on=kw.pop("paid_on", date(2026, 12, 14)), paid_amount_clp=kw.pop("amount", 300_000), note="pagado")  # noqa: E731
    assert _refused(world, RECORD_TGR_INSTALMENT_PAYMENT, pay(v=7)) == (409, "stale_version")
    for bad in ({"amount": 0}, {"amount": -5}, {"paid_on": date(2999, 1, 1)}):
        with pytest.raises(Exception):  # noqa: B017
            pay(**bad)
    done = _run(world, RECORD_TGR_INSTALMENT_PAYMENT, pay())
    assert (done["version"], done["event_type"]) == (2, "tgr_agreement.instalment_paid")
    [(paid_on, amount, by)] = _owner(world["db"], "select paid_on, paid_amount_clp, paid_recorded_by_operator_id::text from crm.tgr_agreement_instalment where id = %s", i1)
    assert (paid_on, amount, by) == (date(2026, 12, 14), 300_000, world["op"])
    assert _refused(world, RECORD_TGR_INSTALMENT_PAYMENT, pay(v=2)) == (409, "instalment_already_paid")
    assert _refused(world, REMOVE_TGR_AGREEMENT, RemoveTgrAgreementBody(agreement_id=a["agreement_id"], note="x")) == (409, "tgr_agreement_has_payments")
    undo = lambda v: RemoveTgrInstalmentPaymentBody(instalment_id=i1, expected_version=v, note="no era esa cuota")  # noqa: E731
    assert _refused(world, REMOVE_TGR_INSTALMENT_PAYMENT, undo(1)) == (409, "stale_version")
    assert _run(world, REMOVE_TGR_INSTALMENT_PAYMENT, undo(2))["version"] == 3
    assert _refused(world, REMOVE_TGR_INSTALMENT_PAYMENT, undo(3)) == (409, "instalment_not_paid")
    [(paid_on, amount)] = _owner(world["db"], "select paid_on, paid_amount_clp from crm.tgr_agreement_instalment where id = %s", i1)
    assert (paid_on, amount) == (None, None)
    assert _refused(world, RECORD_TGR_INSTALMENT_PAYMENT, RecordTgrInstalmentPaymentBody(instalment_id=str(uuid.uuid4()), expected_version=1, paid_on=date(2026, 12, 14), paid_amount_clp=1, note="x")) == (404, "tgr_instalment_not_found")
    assert [e[0] for e in _events(world, "tgr_agreement", a["agreement_id"])] == ["tgr_agreement.recorded", "tgr_agreement.instalment_paid", "tgr_agreement.instalment_unpaid"]
    _run(world, REMOVE_TGR_AGREEMENT, RemoveTgrAgreementBody(agreement_id=a["agreement_id"], note="ya se puede quitar"))
    assert _refused(world, RECORD_TGR_INSTALMENT_PAYMENT, pay(v=3)) == (409, "tgr_agreement_removed")


@needs_db
def test_the_client_due_day_and_the_client_payment_of_a_cession_are_set_and_undone_at_its_version(world) -> None:
    inv = _invoice(world, folio=9301)
    c = _cede(world, inv)  # ceded on 2026-11-06, version 1
    cid = c["cession_id"]
    due = lambda v, day: SetCessionClientDueBody(cession_id=cid, expected_version=v, client_due_on=day, note="vence según la financiera")  # noqa: E731
    assert _refused(world, SET_CESSION_CLIENT_DUE, due(9, date(2026, 12, 20))) == (409, "stale_version")
    assert _refused(world, SET_CESSION_CLIENT_DUE, due(1, date(2026, 11, 1))) == (409, "due_before_cession")
    set_ = _run(world, SET_CESSION_CLIENT_DUE, due(1, date(2026, 12, 20)))
    assert (set_["version"], set_["client_due_on"], set_["event_type"]) == (2, "2026-12-20", "invoice_cession.client_due_set")
    cleared = _run(world, SET_CESSION_CLIENT_DUE, due(2, None))  # its inverse: the same command with the old value (here, none)
    assert (cleared["version"], cleared["client_due_on"]) == (3, None)
    pay = lambda v, day=date(2026, 12, 1): RecordCessionClientPaymentBody(cession_id=cid, expected_version=v, paid_on=day, note="el cliente avisó")  # noqa: E731
    assert _refused(world, RECORD_CESSION_CLIENT_PAYMENT, pay(1)) == (409, "stale_version")
    assert _refused(world, RECORD_CESSION_CLIENT_PAYMENT, pay(3, date(2026, 11, 1))) == (409, "client_payment_before_cession")
    with pytest.raises(Exception):  # noqa: B017 - no future day
        pay(3, date(2999, 1, 1))
    paid = _run(world, RECORD_CESSION_CLIENT_PAYMENT, pay(3))
    assert (paid["version"], paid["event_type"]) == (4, "invoice_cession.client_paid")
    [(on, by)] = _owner(world["db"], "select client_paid_on, client_paid_recorded_by_operator_id::text from crm.invoice_cession where id = %s", cid)
    assert (on, by) == (date(2026, 12, 1), world["op"])
    assert _refused(world, RECORD_CESSION_CLIENT_PAYMENT, pay(4)) == (409, "client_already_paid")
    undo = lambda v: RemoveCessionClientPaymentBody(cession_id=cid, expected_version=v, note="no era esa factura")  # noqa: E731
    assert _refused(world, REMOVE_CESSION_CLIENT_PAYMENT, undo(3)) == (409, "stale_version")
    assert _run(world, REMOVE_CESSION_CLIENT_PAYMENT, undo(4))["version"] == 5
    assert _refused(world, REMOVE_CESSION_CLIENT_PAYMENT, undo(5)) == (409, "client_not_paid")
    [(on, by)] = _owner(world["db"], "select client_paid_on, client_paid_recorded_by_operator_id from crm.invoice_cession where id = %s", cid)
    assert (on, by) == (None, None)
    assert [e[0] for e in _events(world, "invoice_cession", cid)] == ["invoice_cession.ceded", "invoice_cession.client_due_set", "invoice_cession.client_due_set",
                                                                      "invoice_cession.client_paid", "invoice_cession.client_paid_undone"]
    assert _events(world, "invoice_cession", cid)[1][1]["after"] == "2026-12-20" and _events(world, "invoice_cession", cid)[2][1]["before"] == "2026-12-20"
    _run(world, UNDO_INVOICE_CESSION, UndoInvoiceCessionBody(cession_id=cid, expected_version=5, note="no era"))
    assert _refused(world, SET_CESSION_CLIENT_DUE, due(6, date(2026, 12, 20))) == (409, "cession_removed")
    assert _refused(world, SET_CESSION_CLIENT_DUE, SetCessionClientDueBody(cession_id=str(uuid.uuid4()), expected_version=1, note="x")) == (404, "cession_not_found")


@needs_db
def test_an_assumed_pay_day_is_set_and_cleared_at_the_orders_version_and_never_counts_as_paid(world) -> None:
    o = _order(world)
    set_ = lambda v, day: SetAssumedPayOnBody(order_id=o, expected_version=v, assumed_pay_on=day, note="Sebastián paga a fin de mes")  # noqa: E731
    assert _refused(world, SET_ASSUMED_PAY_ON, set_(5, date(2027, 1, 12))) == (409, "stale_version")
    done = _run(world, SET_ASSUMED_PAY_ON, set_(1, date(2027, 1, 12)))
    assert (done["version"], done["assumed_pay_on"], done["event_type"]) == (2, "2027-01-12", "supplier_order.updated")
    [(assumed, paid_on)] = _owner(world["db"], "select assumed_pay_on, paid_on from crm.supplier_order where id = %s", o)
    assert (assumed, paid_on) == (date(2027, 1, 12), None)
    assert _run(world, SET_ASSUMED_PAY_ON, set_(2, None))["version"] == 3  # the inverse: clear it
    events = _events(world, "supplier_order", o)
    assert [(e[1]["field"], e[1]["before"], e[1]["after"]) for e in events if e[1].get("field")] == [("assumed_pay_on", None, "2027-01-12"), ("assumed_pay_on", "2027-01-12", None)]
    with pytest.raises(Exception):  # noqa: B017 - before 2020 is no day of this calendar
        set_(3, date(1999, 1, 1))
    assert _refused(world, SET_ASSUMED_PAY_ON, SetAssumedPayOnBody(order_id=str(uuid.uuid4()), expected_version=1, assumed_pay_on=date(2027, 1, 1), note="x")) == (404, "supplier_order_not_found")
    _owner(world["db"], "update crm.supplier_order set paid_on = date '2026-12-01' where id = %s", o)  # paid goods: the import costs may still need a day
    assert _run(world, SET_ASSUMED_PAY_ON, set_(3, date(2027, 1, 20)))["version"] == 4
    assert _run(world, SET_ASSUMED_PAY_ON, set_(4, None))["version"] == 5
    _run(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=5, note="duplicado"))
    assert _refused(world, SET_ASSUMED_PAY_ON, set_(6, date(2027, 1, 12))) == (409, "supplier_order_removed")


@needs_db
def test_an_import_estimate_is_set_with_who_and_when_cleared_at_the_orders_version_and_refused_when_negative(world) -> None:
    o = _order(world)
    est = lambda v, n: SetImportEstimateBody(order_id=o, expected_version=v, import_estimate_clp=n, note="cotización del flete y la aduana")  # noqa: E731
    assert _refused(world, SET_IMPORT_ESTIMATE, est(5, 900_000)) == (409, "stale_version")
    for bad in (-1, 10**13):
        with pytest.raises(Exception):  # noqa: B017 - pydantic's 422 at the boundary
            est(1, bad)
    done = _run(world, SET_IMPORT_ESTIMATE, est(1, 900_000))
    assert (done["version"], done["import_estimate_clp"], done["event_type"]) == (2, 900_000, "supplier_order.updated")
    [(amount, by, at)] = _owner(world["db"], "select import_estimate_clp, import_estimate_by_operator_id::text, import_estimate_at is not null from crm.supplier_order where id = %s", o)
    assert (amount, by, at) == (900_000, world["op"], True)
    assert _run(world, SET_IMPORT_ESTIMATE, est(2, 0))["import_estimate_clp"] == 0  # zero is an estimate
    assert _run(world, SET_IMPORT_ESTIMATE, est(3, None))["version"] == 4  # the inverse: clear it
    [(amount, by, at)] = _owner(world["db"], "select import_estimate_clp, import_estimate_by_operator_id, import_estimate_at from crm.supplier_order where id = %s", o)
    assert (amount, by, at) == (None, None, None)
    changes = [(e[1]["before"], e[1]["after"]) for e in _events(world, "supplier_order", o) if e[1].get("field") == "import_estimate_clp"]
    assert changes == [(None, 900_000), (900_000, 0), (0, None)]
    assert _refused(world, SET_IMPORT_ESTIMATE, SetImportEstimateBody(order_id=str(uuid.uuid4()), expected_version=1, import_estimate_clp=1, note="x")) == (404, "supplier_order_not_found")
    _run(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=4, note="duplicado"))
    assert _refused(world, SET_IMPORT_ESTIMATE, est(5, 1)) == (409, "supplier_order_removed")


@needs_db
def test_the_total_with_surcharges_of_a_giro_is_stored_with_its_day_and_an_older_read_is_refused(world) -> None:
    giro = _owner(world["db"], "insert into crm.tax_giro (folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on) "
                               "values (7101, date '2026-08-01', 21, date '2026-09-22', date '2026-11-20', 1000000, date '2026-12-11', date '2026-12-11') returning id::text")[0][0]
    out = _run(world, RECORD_TGR_GIRO_TOTALS, RecordTgrGiroTotalsBody(read_on=date(2026, 12, 24), giros=[TgrGiroTotal(folio=7101, total_clp=1_130_000)], note="certificado de deuda"))
    assert out["folios"] == [7101] and len(out["event_ids"]) == 1
    assert _owner(world["db"], "select tgr_total_clp, tgr_read_on, balance from crm.tax_giro where id = %s", giro) == [(1_130_000, date(2026, 12, 24), 1_000_000)]  # the SII balance is untouched
    assert _refused(world, RECORD_TGR_GIRO_TOTALS, RecordTgrGiroTotalsBody(read_on=date(2026, 12, 20), giros=[TgrGiroTotal(folio=7101, total_clp=1)], note="vieja")) == (409, "tgr_read_older")
    assert _refused(world, RECORD_TGR_GIRO_TOTALS, RecordTgrGiroTotalsBody(read_on=date(2026, 12, 24), giros=[TgrGiroTotal(folio=7999, total_clp=1)], note="no existe")) == (404, "giro_not_found")
    again = _run(world, RECORD_TGR_GIRO_TOTALS, RecordTgrGiroTotalsBody(read_on=date(2026, 12, 26), giros=[TgrGiroTotal(folio=7101, total_clp=1_131_000)], note="otra lectura"))
    assert again["folios"] == [7101]
    events = _events(world, "tax_giro", giro)
    assert [e[0] for e in events] == ["tax_giro.tgr_total_read", "tax_giro.tgr_total_read"] and events[1][1]["before"] == {"total_clp": 1_130_000, "read_on": "2026-12-24"}
