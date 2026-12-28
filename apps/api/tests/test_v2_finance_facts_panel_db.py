"""A saved fact is what the next snapshot says, and its inverse takes it away (opt-in: `ORIGENLAB_V2_TEST_DSN`): the five facts typed through their
commands show in `read_panel` on a real schema, then each undo leaves the snapshot as it was. Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date

import psycopg
import pytest

from origenlab_api.v2.finance.commands import (
    RECORD_BANK_BALANCE,
    RECORD_CESSION_CLIENT_PAYMENT,
    RECORD_TGR_AGREEMENT,
    RECORD_TGR_INSTALMENT_PAYMENT,
    REMOVE_BANK_BALANCE,
    REMOVE_CESSION_CLIENT_PAYMENT,
    REMOVE_TGR_AGREEMENT,
    REMOVE_TGR_INSTALMENT_PAYMENT,
    SET_ASSUMED_PAY_ON,
    SET_CESSION_CLIENT_DUE,
    SET_IMPORT_ESTIMATE,
    RecordBankBalanceBody,
    RecordCessionClientPaymentBody,
    RecordTgrAgreementBody,
    RecordTgrInstalmentPaymentBody,
    RemoveBankBalanceBody,
    RemoveCessionClientPaymentBody,
    RemoveTgrAgreementBody,
    RemoveTgrInstalmentPaymentBody,
    SetAssumedPayOnBody,
    SetCessionClientDueBody,
    SetImportEstimateBody,
    TgrInstalment,
    UPSERT_SUPPLIER_ORDER,
    UpsertSupplierOrderBody,
)
from origenlab_api.v2.finance.panel import read_panel
from origenlab_api.v2.finance.reads import FinanceReadRepository

from test_v2_finance_cession_db import _cede, _invoice  # noqa: F401
from test_v2_finance_links_db import _order, _owner, _run, needs_db, runtime_dsn, world  # noqa: F401
from v2_command_harness import build_disposable_database

TODAY = date(2026, 12, 28)


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


def _panel(world):
    return read_panel(FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY))


def _events(p, tipo):
    cal = p["calendario"]
    return [e for e in [*cal["eventos"], *cal["atrasados"], *cal["sin_fecha"]] if e["tipo"] == tipo]


@needs_db
def test_every_fact_a_person_types_shows_in_the_snapshot_and_its_undo_takes_it_away(world) -> None:
    order = _order(world)  # unpaid, 119.000, placed 2026-11-02: late
    cession = _cede(world, _invoice(world, folio=9401))
    before = _panel(world)
    assert before["movimientos"]["resumen"]["saldo_banco_real"] is None and before["calendario"]["caja_empresa"]["origen"] == "movimientos"
    assert before["impuestos"]["convenios"] == [] and before["financiamientos"]["items"][0]["vence_cliente_a_factora"] is None
    [late] = _events(before, "envio_proveedor")
    assert (late["fecha"], late["fecha_supuesta"], late["pedido"]) == ("2026-11-02", False, {"id": order, "version": 1})

    # bank balance
    bal = _run(world, RECORD_BANK_BALANCE, RecordBankBalanceBody(read_on=date(2026, 12, 1), amount_clp=4_500_000, note="cartola"))
    p = _panel(world)
    real = p["movimientos"]["resumen"]["saldo_banco_real"]
    assert (real["clp"], real["fecha"], real["leido_por"], real["id"]) == (4_500_000, "2026-12-01", "Operadora Uno", bal["balance_id"])
    assert p["calendario"]["caja_empresa"]["origen"] == "banco" and p["calendario"]["caja_empresa"]["inicial"] == 4_500_000
    _run(world, REMOVE_BANK_BALANCE, RemoveBankBalanceBody(balance_id=bal["balance_id"], note="prueba"))
    assert _panel(world)["movimientos"]["resumen"]["saldo_banco_real"] is None

    # agreement with two instalments, one paid
    ag = _run(world, RECORD_TGR_AGREEMENT, RecordTgrAgreementBody(
        resolution="RES-FICTICIA-1", agreed_on=date(2026, 11, 20), giro_folios=[7001], total_clp=600_000, note="convenio",
        instalments=[TgrInstalment(number=1, due_on=date(2026, 12, 15), amount_clp=300_000), TgrInstalment(number=2, due_on=date(2027, 1, 15), amount_clp=300_000)]))
    [c] = _panel(world)["impuestos"]["convenios"]
    assert (c["id"], c["resolucion"], c["atrasadas"], c["por_pagar"], c["pagadas"], c["proxima_n"]) == (ag["agreement_id"], "RES-FICTICIA-1", 1, 1, 0, 1)
    assert sorted(e["cuota"]["id"] for e in _events(_panel(world), "cuota_convenio_tgr")) == sorted(q["id"] for q in c["cuotas"])
    i1 = c["cuotas"][0]
    _run(world, RECORD_TGR_INSTALMENT_PAYMENT, RecordTgrInstalmentPaymentBody(instalment_id=i1["id"], expected_version=i1["version"], paid_on=date(2026, 12, 14), paid_amount_clp=300_000, note="pagada"))
    [c] = _panel(world)["impuestos"]["convenios"]
    assert (c["pagadas"], c["atrasadas"], c["monto_pagado"], c["monto_que_falta"], c["proxima_n"]) == (1, 0, 300_000, 300_000, 2)
    _run(world, REMOVE_TGR_INSTALMENT_PAYMENT, RemoveTgrInstalmentPaymentBody(instalment_id=i1["id"], expected_version=c["cuotas"][0]["version"], note="no era"))
    _run(world, REMOVE_TGR_AGREEMENT, RemoveTgrAgreementBody(agreement_id=ag["agreement_id"], note="prueba"))
    after = _panel(world)
    assert after["impuestos"]["convenios"] == [] and _events(after, "cuota_convenio_tgr") == []

    # the client's due day and payment on the cession
    v = cession["version"]
    _run(world, SET_CESSION_CLIENT_DUE, SetCessionClientDueBody(cession_id=cession["cession_id"], expected_version=v, client_due_on=date(2027, 1, 5), note="aviso"))
    p = _panel(world)
    [fin] = p["financiamientos"]["items"]
    assert (fin["vence_cliente_a_factora"], fin["cesion_version"], fin["atrasado"]) == ("2027-01-05", v + 1, False)
    [e] = _events(p, "factoring_vence")
    assert (e["fecha"], e["direccion"], e["cesion"]["id"]) == ("2027-01-05", "informativo", cession["cession_id"])
    _run(world, RECORD_CESSION_CLIENT_PAYMENT, RecordCessionClientPaymentBody(cession_id=cession["cession_id"], expected_version=v + 1, paid_on=date(2026, 12, 20), note="pagó"))
    p = _panel(world)
    assert p["financiamientos"]["items"][0]["cliente_pago_a_la_factora"]["fecha"] == "2026-12-20" and _events(p, "factoring_vence") == []
    _run(world, REMOVE_CESSION_CLIENT_PAYMENT, RemoveCessionClientPaymentBody(cession_id=cession["cession_id"], expected_version=v + 2, note="no era"))
    _run(world, SET_CESSION_CLIENT_DUE, SetCessionClientDueBody(cession_id=cession["cession_id"], expected_version=v + 3, client_due_on=None, note="no era"))
    p = _panel(world)
    assert (p["financiamientos"]["items"][0]["vence_cliente_a_factora"], p["financiamientos"]["items"][0]["cliente_pago_a_la_factora"]) == (None, None)

    # an assumed pay day moves the order's event onto it and into Sebastián's money with a date
    _run(world, SET_ASSUMED_PAY_ON, SetAssumedPayOnBody(order_id=order, expected_version=1, assumed_pay_on=date(2027, 1, 12), note="fin de mes"))
    p = _panel(world)
    [e] = _events(p, "envio_proveedor")
    assert (e["fecha"], e["fecha_supuesta"], e["paga"], e["pedido"]["version"]) == ("2027-01-12", True, "sebastian", 2)
    assert p["calendario"]["aporte_sebastian"]["total_con_fecha"] == 119_000 and e in p["calendario"]["eventos"]
    _run(world, SET_ASSUMED_PAY_ON, SetAssumedPayOnBody(order_id=order, expected_version=2, assumed_pay_on=None, note="ya no"))
    [back] = _events(_panel(world), "envio_proveedor")
    assert (back["fecha"], back["fecha_supuesta"]) == ("2026-11-02", False)
    # a hand-set import estimate: the new columns are read on a real schema (a CLP order has no shipment to estimate; the split is tested on `build_panel`)
    _run(world, SET_IMPORT_ESTIMATE, SetImportEstimateBody(order_id=order, expected_version=3, import_estimate_clp=640_000, note="cotización"))
    assert _panel(world)["meta"] and _events(_panel(world), "importacion_envio") == []
    _run(world, SET_IMPORT_ESTIMATE, SetImportEstimateBody(order_id=order, expected_version=4, import_estimate_clp=None, note="ya no"))


@needs_db
def test_a_document_opens_only_through_the_row_it_belongs_to(world) -> None:
    order, other = _order(world), _order(world, supplier="Otro Proveedor")
    sha = "b" * 64
    [(doc,)] = _owner(world["db"], "insert into crm.finance_document (subject_kind, subject_id, kind, storage_path, sha256, content_type, byte_size, original_filename, "
                      "attached_by_operator_id) values ('supplier_order', %s, 'comprobante', %s, %s, 'application/pdf', 10, 'prueba.pdf', %s) returning id::text",
                      order, f"finance/{sha}.pdf", sha, world["op"])
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    assert repo.finance_document(doc)["original_filename"] == "prueba.pdf"
    assert repo.finance_document(doc, ("supplier_order", order))["original_filename"] == "prueba.pdf"
    assert repo.finance_document(doc, ("supplier_order", other)) is None and repo.finance_document(doc, ("expense", order)) is None


@needs_db
def test_undoing_an_edit_of_a_shipment_estimate_restores_the_stamp_so_the_newer_estimate_still_counts(world) -> None:
    """Order A is estimated at 1.000.000, order B (same shipment, typed later) at 1.750.000; A is edited and the edit undone. The shipment's
    estimate is the LATEST typed: it must be B's again, not the undone A's (an undo must not stamp the old value as new)."""
    import psycopg

    from origenlab_api.v2.finance.panel import _ORDER_FACTS_SQL, shipments

    def foreign(supplier="Proveedor Envío"):
        return _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(supplier_name=supplier, ordered_on=date(2026, 11, 2), amount_original=500.0, currency="USD", amount_clp=480_000,
                                                                          note="pedido"))["order_id"]

    a, b = foreign(), foreign()

    def estimate(order, amount, version, **restore):
        return _run(world, SET_IMPORT_ESTIMATE, SetImportEstimateBody(order_id=order, expected_version=version, import_estimate_clp=amount, note="cotización", **restore))

    def counted():
        repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
        facts = {r["id"]: r for r in repo._batch([(_ORDER_FACTS_SQL, None)])[0]}
        orders = [{"id": o, "supplier_name": "Proveedor Envío", "currency": "USD", "amount_original": 500, "case_id": f"c{n}"} for n, o in enumerate((a, b))]
        fichas = [{"case_id": f"c{n}", "cost": {"kind": "real", "lines": []}} for n in range(2)]
        return shipments(fichas, orders, facts)["proveedor envío"]["estimate"], facts

    estimate(a, 1_000_000, 1)
    estimate(b, 1_750_000, 1)
    assert counted()[0] == 1_750_000
    before = counted()[1][a]
    estimate(a, 900_000, 2)
    assert counted()[0] == 900_000  # a new edit IS the latest typed
    # the inverse: the old value with the old stamp and author, as the snapshot showed them before the edit
    estimate(a, 1_000_000, 3, restore_at=before["import_estimate_at"], restore_by_operator_id=world["op"])
    now, facts = counted()
    assert now == 1_750_000 and facts[a]["import_estimate_clp"] == 1_000_000 and facts[a]["import_estimate_at"] == before["import_estimate_at"]
