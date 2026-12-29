"""«Ligar el anticipo a la factura»: the advance of a sale that was issued in full afterwards. Collected adds (advance + payments), and linking
turns the advance into the factura's first payment, on the day it arrived, without moving the total. Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date

import psycopg
import pytest

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    LINK_ADVANCE_TO_INVOICE,
    UNLINK_ADVANCE_FROM_INVOICE,
    LinkAdvanceToInvoiceBody,
    UnlinkAdvanceFromInvoiceBody,
)
from origenlab_api.v2.finance.panel import read_panel
from origenlab_api.v2.finance.reads import FinanceReadRepository
from origenlab_api.v2.finance.venta import read_venta

from test_v2_finance_cession_db import _cede, _invoice  # noqa: F401
from test_v2_finance_links_db import _owner, _run, _won_case, needs_db, runtime_dsn, world  # noqa: F401
from v2_command_harness import build_disposable_database

TODAY = date(2026, 12, 28)


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


def _repo(world):
    return FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)


def _advance(world, case, on, amount):
    _owner(world["db"], "update crm.opportunity set advance_received_on = %s, advance_received_clp = %s, version = version + 1 where id = %s", on, amount, case)


def _versions(world, case, inv):
    [(cv,)] = _owner(world["db"], "select version from crm.opportunity where id = %s", case)
    [(iv,)] = _owner(world["db"], "select version from crm.invoice where id = %s", inv)
    return int(cv), int(iv)


def _link(world, case, inv, **kw):
    cv, iv = _versions(world, case, inv)
    return _run(world, LINK_ADVANCE_TO_INVOICE, LinkAdvanceToInvoiceBody(opportunity_id=case, opportunity_version=kw.get("cv", cv), invoice_id=inv, invoice_version=kw.get("iv", iv), note="mismo cobro"))


def _refused(world, case, inv, **kw):
    with pytest.raises(CommandRefused) as exc:
        _link(world, case, inv, **kw)
    return exc.value.status_code, exc.value.code


def _sale(world, folio, *, advance_on=date(2026, 12, 2), advance=595_000, total=1_190_000):
    case = _won_case(world, f"{world['tag'][:5]}{folio}", net=1_000_000)  # sale 1.190.000 con IVA
    _owner(world["db"], "insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, confirmation, confirmed_by_operator_id) "
                        "select id, organization_id, 'requesting_institution', current_date, 'confirmed', %s from crm.opportunity where id = %s", world["op"], case)
    inv = _invoice(world, folio=folio, total=total, case=case)
    _advance(world, case, advance_on, advance)
    return case, inv


@needs_db
def test_the_advance_adds_to_the_rest_the_client_pays_and_linking_it_moves_nothing(world) -> None:
    case, inv = _sale(world, 9501)
    # advance 595.000 + the factura (issued in full) not paid yet: half the sale is in
    f = read_venta(_repo(world), case)
    assert (f["cobrado"], f["por_cobrar"]) == (595_000, 595_000)
    # the client pays the rest on the factura: 595.000 + 595.000 (the larger of the two would have said 595.000)
    _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, date '2026-12-20', 595000, %s)", inv, world["op"])
    f = read_venta(_repo(world), case)
    assert (f["cobrado"], f["por_cobrar"], f["estado_cobro"]) == (1_190_000, 0, "completo")
    # linking the advance records the SAME money as the factura's first payment, on the day it arrived, and clears the standalone advance
    done = _link(world, case, inv)
    assert (done["paid_on"], done["amount"]) == ("2026-12-02", 595_000)
    pays = _owner(world["db"], "select paid_on::text, amount from crm.invoice_payment where invoice_id = %s and removed_at is null order by paid_on", inv)
    assert [(d, int(a)) for d, a in pays] == [("2026-12-02", 595_000), ("2026-12-20", 595_000)]
    assert _owner(world["db"], "select advance_received_on, advance_received_clp from crm.opportunity where id = %s", case) == [(None, None)]
    g = read_venta(_repo(world), case)
    assert (g["cobrado"], g["por_cobrar"], g["advance_received"]) == (1_190_000, 0, None)
    # the inverse puts the advance back and takes the payment off
    back = _run(world, UNLINK_ADVANCE_FROM_INVOICE, UnlinkAdvanceFromInvoiceBody(
        opportunity_id=case, opportunity_version=done["opportunity_version"], invoice_id=inv, invoice_version=done["invoice_version"], payment_id=done["payment_id"], note="deshacer"))
    assert (back["paid_on"], back["amount"]) == ("2026-12-02", 595_000)
    h = read_venta(_repo(world), case)
    assert (h["cobrado"], h["advance_received"]) == (1_190_000, {"on": "2026-12-02", "clp": 595_000})


@needs_db
def test_an_advance_received_before_the_accounts_start_stays_before_them_after_linking(world) -> None:
    case, inv = _sale(world, 9502, advance_on=date(2026, 11, 20))
    before = [v for v in _panel_sales(world) if v["caso_id"] == case][0]
    assert before["cobrado_antes_del_1_dic_con_iva"] == 595_000 and before["cobrado_en_dic_con_iva"] == 0
    _link(world, case, inv)
    after = [v for v in _panel_sales(world) if v["caso_id"] == case][0]
    assert (after["cobrado_antes_del_1_dic_con_iva"], after["cobrado_en_dic_con_iva"]) == (595_000, 0)  # not December money: the payment carries the advance's own day


def _panel_sales(world):
    return read_panel(_repo(world))["ventas"]


@needs_db
def test_linking_is_refused_when_it_would_be_wrong(world) -> None:
    case, inv = _sale(world, 9503)
    cv, iv = _versions(world, case, inv)
    assert _refused(world, case, inv, cv=cv + 5) == (409, "stale_version") and _refused(world, case, inv, iv=iv + 5) == (409, "stale_version")
    other_case, other_inv = _sale(world, 9504)
    assert _refused(world, case, other_inv, iv=_versions(world, other_case, other_inv)[1]) == (409, "invoice_of_another_sale")
    # more advance than the factura has left to collect: the money is surely already on it
    small = _invoice(world, folio=9505, total=300_000, case=case)
    assert _refused(world, case, small) == (409, "advance_exceeds_balance")
    # a ceded factura is paid by the factor, never by a payment typed on it
    ced = _invoice(world, folio=9506, case=case)
    _cede(world, ced)
    assert _refused(world, case, ced) == (409, "invoice_ceded")
    _advance(world, case, None, None)
    assert _refused(world, case, inv) == (409, "no_advance")


@needs_db
def test_a_cost_created_as_an_estimate_stays_one_until_the_order_is_saved_as_the_real_one(world) -> None:
    from origenlab_api.v2.finance.commands import UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody

    flag = lambda oid: _owner(world["db"], "select is_estimate from crm.supplier_order where id = %s", oid)[0][0]  # noqa: E731
    made = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(supplier_name="Costo estimado de la cotización 000-26", ordered_on=date(2026, 12, 2), amount_original=2_035,
                                                                       currency="USD", amount_clp=1_950_000, is_estimate=True, note="costo de la cotización"))
    assert flag(made["order_id"]) is True
    real = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(order_id=made["order_id"], expected_version=made["version"], supplier_name="Maker Ficticio — pedido 3-26", ordered_on=date(2026, 12, 2),
                                                                       amount_original=2_035, currency="USD", amount_clp=1_950_000, note="el pedido real"))
    assert flag(real["order_id"]) is False  # saving it as it is now: no flag sent, no longer an estimate
