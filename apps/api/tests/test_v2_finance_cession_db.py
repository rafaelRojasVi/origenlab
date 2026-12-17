"""Factoring: an invoice ceded to a factoring company, what the factor paid, the discount as a cost of the sale (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Fictitious names and amounts only. One rule: cobrado is the cash the factor paid; the discount is a cost, never collected and never capital."""

from __future__ import annotations

from datetime import date

import pytest

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    CEDE_INVOICE,
    RECORD_CESSION_PAYOUT,
    RECORD_CESSION_RELEASE,
    REMOVE_CESSION_PAYOUT,
    UNDO_INVOICE_CESSION,
    UPSERT_SUPPLIER_ORDER,
    CedeInvoiceBody,
    RecordCessionPayoutBody,
    RecordCessionReleaseBody,
    RemoveCessionPayoutBody,
    UndoInvoiceCessionBody,
    UpsertSupplierOrderBody,
)

from test_v2_finance_links_db import _owner, _run, _won_case, db, needs_db, runtime_dsn, world  # noqa: F401

TODAY = date(2026, 12, 1)


def _refused(world, name, body):
    with pytest.raises(CommandRefused) as exc:
        _run(world, name, body)
    return exc.value.status_code, exc.value.code


def _invoice(world, *, folio, total=1_190_000, doc_type=33, case=None, ref=None):
    net = round(total / 1.19)
    [(i,)] = _owner(world["db"], "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount, "
                                 "opportunity_id, case_link, reference_doc_type, reference_folio) values (%s, %s, date '2026-11-05', '76000000-1', 'CLIENTE FICTICIO SPA', %s, %s, %s, %s, %s, %s, %s) "
                                 "returning id::text", doc_type, folio, net, total - net, total, case, "operator" if case else None, ref[0] if ref else None, ref[1] if ref else None)
    return i


def _repo(world):
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    return FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)


def _cede(world, invoice, **kw):
    return _run(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=invoice, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="Factoring Ficticio SpA",
                                                     factor_rut="76999999-9", note="aviso del SII", **kw))


def _row(world, folio):
    from origenlab_api.v2.finance.ventas_facturas import read_facturas_venta

    return next(r for r in read_facturas_venta(_repo(world), None)["rows"] if r["folio"] == folio)


@needs_db
def test_the_guards_of_a_cession(world) -> None:
    credit = _invoice(world, folio=9101, doc_type=61, ref=(33, 9100))
    assert _refused(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=credit, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="F", note="x"))[1] == "invoice_not_cedable"
    annulled = _invoice(world, folio=9102)
    _invoice(world, folio=9103, doc_type=61, ref=(33, 9102))
    assert _refused(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=annulled, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="F", note="x"))[1] == "invoice_annulled"
    inv = _invoice(world, folio=9104)
    assert _refused(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=inv, expected_version=1, ceded_on=date(2026, 11, 6), factor_name="F", amount_ceded=1_190_001, note="x"))[1] == "amount_exceeds_invoice"
    with pytest.raises(Exception):  # noqa: B017 - no future day (422 at the boundary)
        CedeInvoiceBody(invoice_id=inv, expected_version=1, ceded_on=date(2999, 1, 1), factor_name="F", note="x")
    c = _cede(world, inv)
    assert c["amount_ceded"] == 1_190_000
    assert _refused(world, CEDE_INVOICE, CedeInvoiceBody(invoice_id=inv, expected_version=1, ceded_on=date(2026, 11, 7), factor_name="G", note="x"))[1] == "invoice_already_ceded"
    pay = lambda **kw: _refused(world, RECORD_CESSION_PAYOUT, RecordCessionPayoutBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 20), note="x", **kw))  # noqa: E731
    assert pay(amount_received=1_000_000, retained_amount=200_000)[1] == "payout_exceeds_cession"
    assert _refused(world, RECORD_CESSION_PAYOUT, RecordCessionPayoutBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 5), amount_received=5, note="x"))[1] == "payout_before_cession"
    p = _run(world, RECORD_CESSION_PAYOUT, RecordCessionPayoutBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 20), amount_received=1_000_000, retained_amount=100_000, note="liquidación"))
    rel = lambda n: _refused(world, RECORD_CESSION_RELEASE, RecordCessionReleaseBody(cession_id=c["cession_id"], paid_on=date(2026, 12, 1), amount_received=n, note="x"))  # noqa: E731
    assert rel(100_001)[1] == "release_exceeds_retention"
    assert _refused(world, UNDO_INVOICE_CESSION, UndoInvoiceCessionBody(cession_id=c["cession_id"], expected_version=1, note="x"))[1] == "cession_has_payouts"
    r = _run(world, RECORD_CESSION_RELEASE, RecordCessionReleaseBody(cession_id=c["cession_id"], paid_on=date(2026, 12, 1), amount_received=100_000, note="liberó"))
    assert _refused(world, REMOVE_CESSION_PAYOUT, RemoveCessionPayoutBody(payout_id=p["payout_id"], note="x"))[1] == "payout_has_releases"
    _run(world, REMOVE_CESSION_PAYOUT, RemoveCessionPayoutBody(payout_id=r["payout_id"], note="mal"))
    _run(world, REMOVE_CESSION_PAYOUT, RemoveCessionPayoutBody(payout_id=p["payout_id"], note="mal"))
    undone = _run(world, UNDO_INVOICE_CESSION, UndoInvoiceCessionBody(cession_id=c["cession_id"], expected_version=1, note="no era"))
    assert undone["version"] == 2
    assert _cede(world, inv)["cession_id"] != c["cession_id"]  # the invoice can be ceded again once undone


@needs_db
def test_a_case_with_one_ceded_invoice_end_to_end_cobrado_is_the_factors_cash_and_the_discount_is_a_cost(world) -> None:
    from origenlab_api.v2.finance.gastos import build_gastos_and_compras, _load
    from origenlab_api.v2.finance.reparto import reparto_total
    from origenlab_api.v2.finance.venta import read_venta

    case = _won_case(world, world["tag"][:6], net=1_000_000)  # sale 1.190.000 with IVA
    _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(supplier_name="Proveedor Caso", ordered_on=date(2026, 11, 2), amount_original=595_000,
                                                              currency="CLP", note="pedido", opportunity_id=case, paid_on=date(2026, 11, 3)))
    inv = _invoice(world, folio=9201, case=case)
    _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, date '2026-11-20', 1190000, %s)", inv, world["op"])
    assert (_row(world, 9201)["cobrado"], _row(world, 9201)["por_cobrar"]) == (1_190_000, 0)  # before the cession: the client "paid" it all
    c = _cede(world, inv)
    row = _row(world, 9201)
    assert row["cesion"]["estado"] == "cedida_sin_liquidar" and (row["cobrado"], row["por_cobrar"]) == (0, 0)  # not collected, not owed by the client
    assert {"falta_liquidacion", "pago_podria_ser_la_liquidacion"} <= set(row["alertas"]) and row["cesion"]["falta_liquidacion"]
    assert read_venta(_repo(world), case)["cobrado"] == 0
    # N4: the ceded, unsettled invoice is neither cobrado nor por cobrar: it has its own line, so vendido adds up to the peso
    from origenlab_api.v2.finance.mi_plata import read_mi_plata
    from origenlab_api.v2.finance.ocs import read_ocs
    from origenlab_api.v2.finance.ventas_facturas import read_facturas_venta

    f = read_venta(_repo(world), case)
    assert f["cedido_sin_liquidar"] == 1_190_000 and f["cobrado"] + (f["por_cobrar"] or 0) + f["cedido_sin_liquidar"] == f["sale"]["total"]
    item = next(i for i in read_ocs(_repo(world))["items"] if i["opportunity_id"] == case)
    assert item["cedido_sin_liquidar"] == 1_190_000
    assert read_ocs(_repo(world))["totals"]["cedido_sin_liquidar"]["total"] >= 1_190_000
    fv = read_facturas_venta(_repo(world), None)["totals"]
    assert fv["cedido_sin_liquidar"]["total"] >= 1_190_000
    assert read_mi_plata(_repo(world))["cedido_sin_liquidar"]["total"] >= 1_190_000

    _run(world, RECORD_CESSION_PAYOUT, RecordCessionPayoutBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 25), amount_received=1_000_000, retained_amount=100_000, note="liquidación"))
    row = _row(world, 9201)
    assert row["cesion"] | {"documents": [], "payouts": [], "attach_to": None, "id": None, "version": None} == {
        "id": None, "version": None, "ceded_on": "2026-11-06", "factor_name": "Factoring Ficticio SpA", "factor_rut": "76999999-9", "amount_ceded": 1_190_000,
        "recibido_clp": 1_000_000, "retenido_clp": 100_000, "descuento_clp": 90_000, "estado": "con_retencion", "falta_liquidacion": False,
        "attach_to": None, "documents": [], "payouts": []}
    assert (row["cobrado"], row["por_cobrar"]) == (1_000_000, 100_000)
    f = read_venta(_repo(world), case)
    assert (f["cobrado"], f["por_cobrar"]) == (1_000_000, 100_000)
    assert f["factoring_clp"] == 90_000 and any(x.get("kind") == "factoring" and x["total"] == 90_000 for x in f["cost"]["lines"])
    assert f["cost"]["neto"] == 500_000 + 90_000 and f["ganancia_real"] == 1_000_000 - 590_000  # the discount lowers the profit
    assert f["sebastian"]["capital"] == 595_000  # …but it is not capital he put up
    gas = build_gastos_and_compras(_load(_repo(world)), None)[0]
    d = next(r for r in gas["rows"] if r["refs"]["invoice_cession_id"] == c["cession_id"])
    assert (d["estado"], d["total"], d["paid_on"], d["group"], d["descuento"]) == ("pagado", 90_000, "2026-11-25", "caso", True)
    assert gas["totals"]["dinero_salido"]["total"] == 595_000  # the discount never left anyone's pocket: only the order did
    mine = reparto_total(_repo(world))
    assert mine["entro"] == 1_000_000  # cash from the factor, not the invoice total
    # cash 1.000.000 of the 1.100.000 the sale can still collect (total less the discount): 10/11 of the profit and the capital
    assert (mine["ganancia"], mine["capital"]) == (round(410_000 * 1_000_000 / 1_100_000), round(595_000 * 1_000_000 / 1_100_000))
    _run(world, RECORD_CESSION_RELEASE, RecordCessionReleaseBody(cession_id=c["cession_id"], paid_on=date(2026, 11, 30), amount_received=100_000, note="liberó"))
    row = _row(world, 9201)
    assert (row["cesion"]["estado"], row["cobrado"], row["por_cobrar"]) == ("liquidada", 1_100_000, 0)
    done = reparto_total(_repo(world))
    # cobrado + descuento = the sale, to the peso: the whole profit and the whole capital, no more
    assert (done["entro"], done["ganancia"], done["capital"]) == (1_100_000, 410_000, 595_000)
    assert read_venta(_repo(world), case)["cobrado"] + 90_000 == 1_190_000


def test_a_client_payment_of_the_whole_ceded_invoice_is_flagged_and_converts_to_the_payout_in_one_step(world) -> None:
    from origenlab_api.v2.finance.commands import CONVERT_PAYMENT_TO_PAYOUT, ConvertPaymentToPayoutBody

    case = _won_case(world, world["tag"][:5] + "N", net=1_000_000)
    inv = _invoice(world, folio=9301, case=case, total=1_190_000)
    c = _cede(world, inv)
    [(pay,)] = _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, date '2026-11-20', 1190000, %s) returning id::text", inv, world["op"])
    row = _row(world, 9301)
    assert "pago_podria_ser_la_liquidacion" in row["alertas"] and "pagos_de_cliente_no_cuentan" not in row["alertas"]
    assert row["payments"][0]["posible_liquidacion"] is True and (row["cobrado"], row["cesion"]["estado"]) == (0, "cedida_sin_liquidar")
    done = _run(world, CONVERT_PAYMENT_TO_PAYOUT, ConvertPaymentToPayoutBody(payment_id=pay, note="era la liquidación"))
    assert done["cession_id"] == c["cession_id"]
    row = _row(world, 9301)
    assert (row["cobrado"], row["cesion"]["estado"], row["payments"]) == (1_190_000, "liquidada", [])
    assert _refused(world, CONVERT_PAYMENT_TO_PAYOUT, ConvertPaymentToPayoutBody(payment_id=pay, note="otra vez")) == (409, "payment_removed")
    _run(world, REMOVE_CESSION_PAYOUT, RemoveCessionPayoutBody(payout_id=done["payout_id"], note="no era"))  # the undo of the payout
    assert _row(world, 9301)["cesion"]["estado"] == "cedida_sin_liquidar"
