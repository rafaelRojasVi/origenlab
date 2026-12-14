"""Round 6, against PostgreSQL (opt-in): removing a supplier order, paid-on / paid-by on SII documents, payments per row. Fictitious data."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.commands import (
    ADD_ROW_PAYMENT,
    LINK_ORDER_DOCUMENT,
    UNLINK_ORDER_DOCUMENT,
    UnlinkOrderDocumentBody,
    REMOVE_ROW_PAYMENT,
    REMOVE_SUPPLIER_ORDER,
    RESTORE_SUPPLIER_ORDER,
    SET_PAID_BY,
    SET_PAID_ON,
    AddRowPaymentBody,
    LinkOrderDocumentBody,
    RemoveRowPaymentBody,
    RemoveSupplierOrderBody,
    RestoreSupplierOrderBody,
    SetPaidByBody,
    SetPaidOnBody,
)
from origenlab_api.v2.finance.gastos import build_gastos_and_compras, _load
from origenlab_api.v2.finance.registro import read_registro

from test_v2_finance_review_db import (  # noqa: F401
    _doc, _entrega, _expense, _order, _owner, _refused, _run, _split, db, needs_db, runtime_dsn, world,
)

PAID = date(2026, 11, 6)


def _pay(world, lines, **kw):
    return _run(world, ADD_ROW_PAYMENT, AddRowPaymentBody(paid_on=PAID, lines=lines, note="pago", **kw))


@needs_db
def test_a_supplier_order_is_removed_and_restored_and_refused_while_it_holds_a_split_a_link_or_a_payment(world) -> None:
    o = _order(world)
    d = _doc(world, 7001)
    _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind="factura", note="es esta"))
    assert _refused(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=1, note="duplicado")).code == "supplier_order_has_links"
    [(link,)] = _owner(world["db"], "select id::text from crm.supplier_order_document where supplier_order_id = %s", o)
    _owner(world["db"], "update crm.supplier_order_document set removed_at = now(), removed_by_operator_id = %s, remove_reason = 'x' where id = %s", world["one"], link)
    paid = _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 1_000}])
    assert _refused(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=1, note="duplicado")).code == "supplier_order_has_payments"
    _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=paid["payment_group"], note="mal anotado"))
    t = _entrega(world)
    _split(world, t, 1, supplier_order_id=o)
    assert _refused(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=1, note="duplicado")).code == "supplier_order_holds_allocation"
    _run(world, "allocate_partner_transfer", __import__("origenlab_api.v2.finance.commands", fromlist=["x"]).AllocatePartnerTransferBody(
        transfer_id=t["transfer_id"], expected_version=2, note="vacío", allocations=[]))
    gone = _run(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=1, note="duplicado"))
    assert gone["version"] == 2
    ids = {r["refs"]["supplier_order_id"] for r in build_gastos_and_compras(_load_repo(world), None)[0]["rows"]}
    assert o not in ids  # a removed order is on no read
    assert any(i["event_type"] == "supplier_order.removed" and i["reason"] == "duplicado"
               for i in read_registro(_repo(world), "supplier_order", o)["items"])
    assert _refused(world, REMOVE_SUPPLIER_ORDER, RemoveSupplierOrderBody(order_id=o, expected_version=2, note="otra vez")).code == "supplier_order_removed"
    _run(world, RESTORE_SUPPLIER_ORDER, RestoreSupplierOrderBody(order_id=o, expected_version=2, note="era buena"))
    assert o in {r["refs"]["supplier_order_id"] for r in build_gastos_and_compras(_load_repo(world), None)[0]["rows"]}


@needs_db
def test_paid_on_and_paid_by_work_on_an_sii_purchase_document_and_the_reads_show_them(world) -> None:
    d = _doc(world, 7002)
    assert _refused(world, SET_PAID_ON, SetPaidOnBody(subject_kind="purchase_document", subject_id=d, expected_version=2, paid_on=PAID, note="x")).status_code == 409
    _run(world, SET_PAID_ON, SetPaidOnBody(subject_kind="purchase_document", subject_id=d, expected_version=1, paid_on=PAID, note="pagada"))
    _run(world, SET_PAID_BY, SetPaidByBody(subject_kind="purchase_document", subject_id=d, expected_version=2, paid_by="tatiana", note="ella"))
    gas, com = build_gastos_and_compras(_load_repo(world), None)
    row = next(r for r in gas["rows"] if r["id"] == f"purchase_document:{d}")
    assert (row["paid_on"], row["paid_by"], row["version"], row["estado"]) == (PAID.isoformat(), "tatiana", 3, "pagado")
    assert row["paid"]["tatiana"] == row["total"]
    crow = next(r for r in com["rows"] if r["id"] == d)
    assert (crow["paid_on"], crow["paid_by"], crow["version"]) == (PAID.isoformat(), "tatiana", 3)
    _run(world, SET_PAID_BY, SetPaidByBody(subject_kind="purchase_document", subject_id=d, expected_version=3, paid_by=None, note="nadie"))


@needs_db
def test_partial_payments_derive_the_state_one_transfer_pays_several_rows_and_a_row_is_never_overpaid(world) -> None:
    d = _doc(world, 7003, neto=52_519, iva=9_979)  # total 62.498
    part = _pay(world, [{"subject_kind": "purchase_document", "subject_id": d, "amount_clp": 2_589}], paid_by="tatiana")
    row = lambda: next(r for r in build_gastos_and_compras(_load_repo(world), None)[0]["rows"] if r["id"] == f"purchase_document:{d}")  # noqa: E731
    assert (row()["pagado_clp"], row()["pagado_en_parte"], row()["estado"], row()["paid_on"]) == (2_589, True, "sin_fecha_de_pago", None)
    assert row()["paid"]["tatiana"] == 2_589 and sum(row()["paid"].values()) == 2_589  # only what the payments say was paid
    over = _refused(world, ADD_ROW_PAYMENT, AddRowPaymentBody(paid_on=PAID, note="x", lines=[{"subject_kind": "purchase_document", "subject_id": d, "amount_clp": 60_000}]))
    assert (over.status_code, over.code) == (409, "payment_exceeds_row")
    _pay(world, [{"subject_kind": "purchase_document", "subject_id": d, "amount_clp": 59_909}])
    assert (row()["pagado_clp"], row()["pagado_en_parte"], row()["estado"], row()["paid_on"]) == (62_498, False, "pagado", PAID.isoformat())
    assert row()["payments"][0]["paid_on"] == PAID.isoformat()
    # one transfer of 616.420 pays two orders of 247.520 and 368.900
    a, b = _order(world, 247_520, "Proveedor Uno"), _order(world, 368_900, "Proveedor Dos")
    both = _pay(world, [{"subject_kind": "supplier_order", "subject_id": a, "amount_clp": 247_520}, {"subject_kind": "supplier_order", "subject_id": b, "amount_clp": 368_900}])
    assert len(both["payments"]) == 2
    rows = {r["refs"]["supplier_order_id"]: r for r in build_gastos_and_compras(_load_repo(world), None)[0]["rows"] if r["refs"]["supplier_order_id"] in (a, b)}
    assert all(r["estado"] == "pagado" and not r["pagado_en_parte"] for r in rows.values())
    _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=both["payment_group"], note="mal"))
    rows = {r["refs"]["supplier_order_id"]: r for r in build_gastos_and_compras(_load_repo(world), None)[0]["rows"] if r["refs"]["supplier_order_id"] in (a, b)}
    assert all(r["estado"] == "por_pagar" and r["pagado_clp"] == 0 for r in rows.values())
    assert _refused(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=both["payment_group"], note="otra vez")).code == "payment_already_removed"
    assert any(i["event_type"] == "row_payment.added" for i in read_registro(_repo(world), "supplier_order", a)["items"])
    del part


def _repo(world):
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    return FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]))


def _load_repo(world):
    return _load(_repo(world))


@needs_db
def test_an_order_paid_in_full_by_a_row_payment_is_owed_nowhere_and_owed_again_when_the_payment_is_removed(world) -> None:
    from origenlab_api.v2.finance.calendario import read_pronostico
    from origenlab_api.v2.finance.hoy import read_hoy

    repo = _repo(world)
    base = repo.resumen()["caja"][0]["sale_confirmado"]  # other tests' orders share this database
    o = _order(world, amount=250_000, supplier="Proveedor Abonado")

    def owed():
        hoy = read_hoy(repo)
        in_hoy = [p["order_id"] for i in hoy["sebastian"]["transferir"] for p in i["parts"]]
        caja = repo.resumen()["caja"][0]["sale_confirmado"]
        orders = [x for x in repo.supplier_orders()["items"] if x["order_id"] == o]
        return o in in_hoy, caja - base, orders[0]["paid_on"]

    assert owed() == (True, 250_000, None)
    half = _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 100_000}])
    assert owed()[0] is True  # a part payment leaves it owed
    _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 150_000}])
    assert owed() == (False, 0, PAID.isoformat())
    assert read_pronostico(repo) is not None
    _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=half["payment_group"], note="error"))
    assert owed()[0] is True


@needs_db
def test_the_history_of_both_ends_of_a_link_shows_the_link_and_the_unlink_and_a_stranger_sees_neither(world) -> None:
    o, d, stranger = _order(world), _doc(world, 7101), _order(world, supplier="Proveedor Ajeno")
    link = _run(world, LINK_ORDER_DOCUMENT, LinkOrderDocumentBody(supplier_order_id=o, purchase_document_id=d, kind="factura", note="es su factura"))
    _run(world, UNLINK_ORDER_DOCUMENT, UnlinkOrderDocumentBody(link_id=link["link_id"], expected_version=1, reason="eran compras distintas", note="x"))
    for kind, id_ in (("supplier_order", o), ("purchase_document", d)):
        whats = [i["what"] for i in read_registro(_repo(world), kind, id_, 50)["items"] if i["subject"]["kind"] == "supplier_order_document"]
        assert whats == ["Quitó el enlace pedido-factura", "Enlazó un pedido con una factura"]
    assert not [i for i in read_registro(_repo(world), "supplier_order", stranger, 50)["items"] if i["subject"]["kind"] == "supplier_order_document"]


@needs_db
def test_a_part_payment_lowers_what_is_owed_everywhere_and_counts_as_money_out(world) -> None:
    from origenlab_api.v2.finance.calendario import read_calendario
    from origenlab_api.v2.finance.hoy import read_hoy

    repo = _repo(world)
    base = repo.resumen()["caja"][0]["sale_confirmado"]
    o = _order(world, amount=100_000, supplier="Proveedor Parcial")
    salido = lambda: build_gastos_and_compras(_load_repo(world), None, "gastos")[0]["totals"]  # noqa: E731
    before = salido()
    _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 40_000}], paid_by="sebastian")
    item = next(p for i in read_hoy(repo)["sebastian"]["transferir"] for p in i["parts"] if p["order_id"] == o)
    assert (item["amount_clp"], item["total_clp"], item["paid_clp"]) == (60_000, 100_000, 40_000)
    assert repo.resumen()["caja"][0]["sale_confirmado"] - base == 60_000
    assert 60_000 in [m["amount_clp"] for m in read_calendario(repo)["movements"] if m.get("kind") == "pedido" or "Proveedor Parcial" in m["label"]]
    after = salido()
    assert after["dinero_salido"]["total"] - before["dinero_salido"]["total"] == 40_000
    assert after["paid_by"]["sebastian"]["total"] - before["paid_by"]["sebastian"]["total"] == 40_000


@needs_db
def test_with_payments_who_paid_comes_from_them_and_the_row_shorthand_is_refused_or_derived(world) -> None:
    o = _order(world, amount=100_000, supplier="Proveedor Dividido")
    _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 60_000}], paid_by="tatiana")
    _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 40_000}], paid_by="sebastian")
    row = next(r for r in build_gastos_and_compras(_load_repo(world), None, "gastos")[0]["rows"] if r["refs"]["supplier_order_id"] == o)
    assert (row["paid_by"], row["paid"]["tatiana"], row["paid"]["sebastian"]) == ("ambos", 60_000, 40_000)
    for cmd, body in ((SET_PAID_BY, SetPaidByBody(subject_kind="supplier_order", subject_id=o, expected_version=1, paid_by="sebastian", note="x")),
                      (SET_PAID_ON, SetPaidOnBody(subject_kind="supplier_order", subject_id=o, expected_version=1, paid_on=PAID, note="x"))):
        assert _refused(world, cmd, body).code == "row_has_payments"
    hand = _order(world, amount=100_000, supplier="Proveedor A Mano")
    _run(world, SET_PAID_ON, SetPaidOnBody(subject_kind="supplier_order", subject_id=hand, expected_version=1, paid_on=PAID, note="pagado"))
    assert _refused(world, ADD_ROW_PAYMENT, AddRowPaymentBody(paid_on=PAID, note="x", lines=[{"subject_kind": "supplier_order", "subject_id": hand, "amount_clp": 10_000}])).code == "row_paid_by_hand"


@needs_db
def test_a_dollar_order_without_pesos_is_converted_with_the_stored_rate_and_says_which(world) -> None:
    from decimal import Decimal

    from origenlab_api.v2.finance.commands import UPSERT_SUPPLIER_ORDER, UpsertSupplierOrderBody

    body = lambda d, **kw: UpsertSupplierOrderBody(supplier_name="Proveedor Dolares", ordered_on=d, amount_original=191.80, currency="EUR", note="dolares", **kw)  # noqa: E731
    refused = _refused(world, UPSERT_SUPPLIER_ORDER, body(date(2026, 11, 15)))  # no euro rate stored yet
    assert (refused.status_code, refused.code) == (422, "fx_rate_missing")
    _owner(world["db"], "insert into catalog.fx_rate (rate_date, currency, clp_per_unit, source, provider) values (%s, 'EUR', %s, 'bcentral', 'mindicador')",
           date(2026, 11, 14), Decimal("800.50"))
    done = _run(world, UPSERT_SUPPLIER_ORDER, body(date(2026, 11, 15)))
    assert done["amount_clp"] == 153_536 and done["fx"] == {"currency": "EUR", "rate": 800.5, "as_of": "2026-11-14", "estimado": True}  # 191,80 x 800,50


@needs_db
def test_a_removed_payment_is_listed_without_the_registro_window_and_comes_back_with_one_command(world) -> None:
    from origenlab_api.v2.finance.commands import RESTORE_ROW_PAYMENT, RestoreRowPaymentBody
    from origenlab_api.v2.finance.registro import read_quitadas

    o = _order(world, amount=80_000, supplier="Proveedor Quitado")
    paid = _pay(world, [{"subject_kind": "supplier_order", "subject_id": o, "amount_clp": 80_000}])
    _run(world, REMOVE_ROW_PAYMENT, RemoveRowPaymentBody(payment_group=paid["payment_group"], note="mal"))
    item = next(i for i in read_quitadas(_repo(world))["items"] if i["id"] == paid["payment_group"])
    assert (item["kind"], item["amount_clp"], item["restore"]["command"], item["reason"]) == ("row_payment", 80_000, "restore-row-payment", "mal")
    _run(world, RESTORE_ROW_PAYMENT, RestoreRowPaymentBody(payment_group=paid["payment_group"], note="era buena"))
    assert paid["payment_group"] not in [i["id"] for i in read_quitadas(_repo(world))["items"]]
    row = next(r for r in build_gastos_and_compras(_load_repo(world), None, "gastos")[0]["rows"] if r["refs"]["supplier_order_id"] == o)
    assert (row["pagado_clp"], row["estado"]) == (80_000, "pagado")
    assert _refused(world, RESTORE_ROW_PAYMENT, RestoreRowPaymentBody(payment_group=paid["payment_group"], note="otra vez")).code == "payment_not_removed"


@needs_db
def test_the_reparto_headline_comes_with_the_proven_basis_beside_it(world) -> None:
    from origenlab_api.v2.finance.reparto import reparto_period

    out = reparto_period(_repo(world), "2026-11")
    p = out["probado"]
    assert p["capital"] + p["capital_de_tatiana"] + p["capital_sin_respaldo"] + p["capital_estimado"] == out["capital"]
    assert out["sebastian"]["total"] - p["sebastian_total"] == out["capital"] - p["capital"]
