"""«Hay que pagar ahora»: where to pay a supplier and how Sebastián pays a group of orders, against PostgreSQL (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date

import pytest

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    PAY_ORDERS_BY_PARTNER,
    UPSERT_SUPPLIER_ORDER,
    UPSERT_SUPPLIER_PAYEE,
    PayOrdersByPartnerBody,
    UpsertSupplierOrderBody,
    UpsertSupplierPayeeBody,
    payee_key,
)
from origenlab_api.v2.finance.transfers import split_payment

from test_v2_finance_links_db import _owner, _refused, _run, db, needs_db, world  # noqa: F401

DAY = date(2026, 12, 10)


def _usd_order(world, pesos: int, usd: float) -> str:
    return _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name=f"Proveedor Ficticio {world['tag']} — pedido 1", ordered_on=date(2026, 12, 2), amount_original=usd,
        currency="USD", amount_clp=pesos, note="pedido"))["order_id"]


def _pay(world, orders: list[str], amount: int, paid_to: str):
    return PayOrdersByPartnerBody(order_ids=orders, paid_to=paid_to, transferred_on=DAY, amount_clp=amount, note="pago del pedido")


def _orders(world, ids: list[str]) -> list[tuple]:
    return [_owner(world["db"], "select amount_clp, paid_on, paid_by from crm.supplier_order where id = %s", i)[0] for i in ids]


def _transfers(world) -> list[tuple]:
    return _owner(world["db"], "select t.paid_to, t.amount_clp, t.partner, t.direction, t.confirmed_at is null, "
                               "array(select a.amount_clp from crm.partner_transfer_allocation a where a.transfer_id = t.id and a.removed_at is null "
                               "order by a.amount_clp) from crm.partner_transfer t where t.notes like %s", f"%{world['tag']}%")


@needs_db
def test_paid_directly_splits_the_pesos_by_what_each_order_owes_and_marks_them_paid_by_sebastian(world) -> None:
    ids = [_usd_order(world, p, u) for p, u in ((100_000, 100.0), (200_000, 200.0), (300_000, 300.0))]
    body = _pay(world, ids, 601_000, "proveedor")
    body.transfer_notes = f"Wise {world['tag']}"
    out = _run(world, PAY_ORDERS_BY_PARTNER, body)
    assert [o[0] for o in _orders(world, ids)] == [100_166, 200_333, 300_501]  # the real pesos replace the estimate; the last closes the sum
    assert {(o[1], o[2]) for o in _orders(world, ids)} == {(DAY, "partner_b")}
    assert _transfers(world) == [("proveedor", 601_000, "partner_b", "in", True, [100_166, 200_333, 300_501])]  # por confirmar
    assert out["transfer_id"]


@needs_db
def test_sebastian_transfers_to_us_the_orders_stay_owed_and_the_money_is_assigned_to_them(world) -> None:
    ids = [_usd_order(world, p, u) for p, u in ((100_000, 100.0), (200_000, 200.0))]
    body = _pay(world, ids, 300_000, "empresa")
    body.transfer_notes = f"Transferencia {world['tag']}"
    out = _run(world, PAY_ORDERS_BY_PARTNER, body)
    assert _orders(world, ids) == [(100_000, None, None), (200_000, None, None)]
    assert _owner(world["db"], "select version from crm.partner_transfer where id = %s", out["transfer_id"])[0][0] == out["version"]  # after its split
    assert _transfers(world) == [("empresa", 300_000, "partner_b", "in", True, [100_000, 200_000])]


@needs_db
def test_a_peso_order_paid_directly_must_be_paid_exactly_what_it_owes(world) -> None:
    order = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name=f"Proveedor Ficticio {world['tag']}", ordered_on=date(2026, 12, 2), amount_original=119_000, currency="CLP", note="pedido"))["order_id"]
    body = _pay(world, [order], 120_000, "proveedor")
    body.transfer_notes = f"Pesos {world['tag']}"
    assert _refused(world, PAY_ORDERS_BY_PARTNER, body) == (422, "amount_not_owed")
    assert _transfers(world) == []


@needs_db
def test_an_order_already_paid_is_refused_and_nothing_is_written(world) -> None:
    paid = _run(world, UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody(
        supplier_name=f"Proveedor Ficticio {world['tag']}", ordered_on=date(2026, 12, 2), paid_on=date(2026, 12, 3), amount_original=50.0,
        currency="USD", amount_clp=50_000, note="pedido"))["order_id"]
    owed = _usd_order(world, 70_000, 70.0)
    body = _pay(world, [owed, paid], 120_000, "proveedor")
    body.transfer_notes = f"Pagado {world['tag']}"
    assert _refused(world, PAY_ORDERS_BY_PARTNER, body) == (409, "supplier_order_paid")
    assert _transfers(world) == [] and _orders(world, [owed]) == [(70_000, None, None)]


@needs_db
def test_orders_that_already_hold_an_entrega_are_not_paid_a_second_time(world) -> None:
    ids = [_usd_order(world, 100_000, 100.0)]
    first = _pay(world, ids, 100_000, "empresa")
    first.transfer_notes = f"Primera {world['tag']}"
    _run(world, PAY_ORDERS_BY_PARTNER, first)
    again = _pay(world, ids, 101_000, "proveedor")
    again.transfer_notes = f"Segunda {world['tag']}"
    assert _refused(world, PAY_ORDERS_BY_PARTNER, again) == (409, "supplier_order_holds_allocation")
    assert [x[0] for x in _transfers(world)] == ["empresa"] and _orders(world, ids) == [(100_000, None, None)]


def test_a_payment_too_small_to_give_every_foreign_order_a_peso_is_refused() -> None:
    with pytest.raises(CommandRefused) as e:
        split_payment(5, [("USD", 1_000), ("USD", 10_000_000)], "proveedor")
    assert (e.value.status_code, e.value.code) == (422, "amount_not_owed")


def test_peso_orders_paid_directly_for_exactly_what_they_owe_are_accepted() -> None:
    assert split_payment(119_000, [("CLP", 119_000)], "proveedor") == [119_000]
    assert split_payment(200_000, [("CLP", 119_000), ("CLP", 81_000)], "proveedor") == [119_000, 81_000]


def test_the_payee_key_is_the_same_when_computed_twice_whatever_the_spaces() -> None:
    assert payee_key("Proveedor  Ficticio\t—\tpedido 9") == payee_key(payee_key("Proveedor  Ficticio\t—\tpedido 9")) == "proveedor ficticio"


@needs_db
def test_a_suppliers_bank_data_is_kept_once_per_supplier_and_edited_at_the_version_read(world) -> None:
    key = f" Proveedor {world['tag']} "
    first = _run(world, UPSERT_SUPPLIER_PAYEE, UpsertSupplierPayeeBody(supplier_key=key, details="Banco Ficticio · cuenta 0000", note="datos"))
    assert first["version"] == 1
    second = _run(world, UPSERT_SUPPLIER_PAYEE, UpsertSupplierPayeeBody(supplier_key=key, details="Banco Ficticio · cuenta 1111", expected_version=1, note="datos"))
    assert second["version"] == 2 and second["payee_id"] == first["payee_id"]
    assert _owner(world["db"], "select supplier_key, details from crm.supplier_payee where id = %s", first["payee_id"]) == [
        (f"proveedor {world['tag']}", "Banco Ficticio · cuenta 1111")]
    stale = UpsertSupplierPayeeBody(supplier_key=key, details="otra", expected_version=1, note="datos")
    assert _refused(world, UPSERT_SUPPLIER_PAYEE, stale)[0] == 409


@needs_db
def test_orders_sebastian_paid_the_supplier_directly_never_leave_the_company_cash(world) -> None:
    import psycopg

    from origenlab_api.v2.finance.caja import read_caja
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    direct = [_usd_order(world, p, u) for p, u in ((100_000, 100.0), (200_000, 200.0))]
    _run(world, PAY_ORDERS_BY_PARTNER, _pay(world, direct, 301_000, "proveedor"))  # his money went to the supplier, not through our accounts
    from test_v2_finance_links_db import runtime_dsn
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: date(2026, 12, 20))
    linked = {i["link"]["id"] for i in read_caja(repo, date(2026, 12, 1))["items"] if i["link"]}
    assert not linked & set(direct)
