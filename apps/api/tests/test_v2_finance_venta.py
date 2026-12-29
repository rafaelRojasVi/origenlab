"""«Ficha de la venta»: the pure rule `ficha` (`v2/finance/venta.py`). Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from origenlab_api.v2.finance.venta import ficha


def _inp(**over):
    base = {
        "case": {"id": "c1", "title": "Balanza", "org_name": "Instituto Ficticio"},
        "closed_on": date(2026, 11, 20), "quote_currency": "CLP", "tax_rate": Decimal("0.19"),
        "sale_net": 1_000_000, "estimate": None, "orders": [], "docs": [], "invoices": [], "payments": [],
        "ppm_rate": Decimal("0.0025"), "split_pct": Decimal("0.5"), "oc_on": date(2026, 11, 19), "movements": None,
    }
    return {**base, **over}


def _order(supplier, amount, currency="CLP", **kw):
    return {"supplier_name": supplier, "currency": currency, "amount_original": amount, "amount_clp": amount,
            "paid_on": None, "received_on": None, "expected_arrival_on": None, **kw}


def test_real_cost_from_orders_and_the_split() -> None:
    # Sale 1.000.000 neto. Orders: goods 595.000 CLP with IVA (500.000 + 95.000), freight 200 USD-in-pesos net 100.000.
    f = ficha(_inp(orders=[_order("Proveedor Uno", 595_000), _order("Flete Ficticio", 100_000, "USD")]))
    assert f["sale"] == {"neto": 1_000_000, "iva": 190_000, "total": 1_190_000}
    assert (f["cost"]["kind"], f["cost"]["neto"], f["cost"]["iva"], f["cost"]["total"]) == ("real", 600_000, 95_000, 695_000)
    assert f["renta"] == {"rate": 0.0025, "reserva": 2_500}
    assert f["ganancia_real"] == 1_000_000 - 600_000 - 2_500 == 397_500
    assert f["iva_a_pagar_venta"] == 190_000 - 95_000
    assert f["sebastian"] == {"capital": 695_000, "capital_puesto": 0, "mitad": 198_750, "total": 893_750}
    assert f["tatiana"] == {"mitad": 198_750}
    # IVA is never profit: (sale with IVA − purchase with IVA) − (IVA venta − IVA compra) − reserve.
    assert (1_190_000 - 695_000) - f["iva_a_pagar_venta"] - 2_500 == f["ganancia_real"]
    assert "faltan facturas: aún no hay factura de esta venta" in f["warnings"]


def test_estimate_is_used_without_orders_and_labelled() -> None:
    f = ficha(_inp(estimate={"coverage": "full", "product_cost": 400_000, "import_costs": 50_000}))
    assert (f["cost"]["kind"], f["cost"]["neto"], f["cost"]["iva"]) == ("estimado", 450_000, 0)
    assert f["ganancia_real"] == 547_500


def test_purchase_documents_count_when_no_orders_and_a_nota_de_credito_subtracts() -> None:
    docs = [{"doc_type": 33, "supplier_name": "P", "net_amount": 300_000, "vat_recoverable": 57_000},
            {"doc_type": 61, "supplier_name": "P", "net_amount": 10_000, "vat_recoverable": 1_900}]
    f = ficha(_inp(docs=docs))
    assert (f["cost"]["kind"], f["cost"]["neto"], f["cost"]["iva"]) == ("real", 290_000, 55_100)


def test_no_cost_means_no_profit_and_a_warning() -> None:
    f = ficha(_inp(estimate={"coverage": "partial", "product_cost": 1, "import_costs": 0}))
    assert f["cost"]["kind"] == "sin_costo" and f["ganancia_real"] is None and f["sebastian"] is None
    assert any("sin costo de proveedor" in w for w in f["warnings"])


def test_no_ppm_rate_means_zero_reserve_and_says_so() -> None:
    f = ficha(_inp(ppm_rate=None, orders=[_order("P", 119_000)]))
    assert f["renta"] == {"rate": None, "reserva": 0}
    assert f["ganancia_real"] == 1_000_000 - 100_000
    assert "sin tasa PPM registrada: la reserva de renta es 0" in f["warnings"]


def test_a_usd_quote_is_not_computed() -> None:
    f = ficha(_inp(quote_currency="USD", sale_net=None))
    assert f["sale"] is None and f["ganancia_real"] is None
    assert "cotización en USD: no se calcula" in f["warnings"]


def test_a_foreign_order_without_pesos_is_left_out_with_a_warning() -> None:
    f = ficha(_inp(orders=[_order("P", 119_000), {**_order("Ext", 500, "EUR"), "amount_clp": None}]))
    assert f["cost"]["total"] == 119_000 and any("Ext" in w for w in f["warnings"])


def test_cobrado_por_cobrar_and_missing_facturas() -> None:
    inv = {"invoice_id": "i1", "folio": 77, "issued_on": date(2026, 11, 25), "paid_on": None, "total_amount": 595_000,
           "paid": 100_000, "balance": 495_000}
    pay = {"invoice_id": "i1", "paid_on": date(2026, 12, 1), "amount": 100_000}
    f = ficha(_inp(orders=[_order("P", 119_000)], invoices=[inv], payments=[pay]))
    assert f["cobrado"] == 100_000 and f["por_cobrar"] == 495_000 + (1_190_000 - 595_000)
    assert any("lo facturado es menos" in w for w in f["warnings"])
    assert f["facturado"] == 595_000  # the screen says «facturado X de Y»


def test_a_sale_a_factor_has_settled_is_fully_collected_the_discount_is_a_cost_and_never_arrives() -> None:
    # Sale 1.190.000 with IVA, ceded in full: the factor paid 1.150.000 and kept 40.000. Nothing is left to collect.
    inv = {"invoice_id": "i1", "folio": 77, "issued_on": date(2026, 11, 25), "paid_on": date(2026, 11, 27), "total_amount": 1_190_000,
           "paid": 1_150_000, "balance": 0}
    kept = [{"folio": 77, "factor_name": "Factoring Ficticio", "paid_on": date(2026, 11, 27), "discount": 40_000}]
    order = _order("P", 119_000, paid_on=date(2026, 11, 20))
    f = ficha(_inp(orders=[order], invoices=[inv], factoring=kept))
    assert (f["cobrado"], f["por_cobrar"], f["factoring_clp"]) == (1_150_000, 0, 40_000)
    assert f["estado_cobro"] == "completo" and f["ganancia_final"] is True
    # The factor still retains 100.000 of it: that part is not collected yet.
    f = ficha(_inp(orders=[order], invoices=[{**inv, "paid": 1_050_000, "balance": 100_000}], factoring=kept))
    assert f["estado_cobro"] == "parcial" and f["ganancia_final"] is False
    # With no supplier cost on record the discount still never arrives: collected in full, the profit not final.
    f = ficha(_inp(invoices=[inv], factoring=kept))
    assert (f["cost"]["kind"], f["factoring_clp"], f["estado_cobro"], f["ganancia_final"]) == ("sin_costo", 40_000, "completo", False)


def test_a_received_advance_adds_to_what_the_factura_collects_later_never_the_larger_of_the_two() -> None:
    case = {"id": "c1", "title": "Balanza", "org_name": "Instituto Ficticio",
            "advance_received_on": date(2026, 12, 2), "advance_received_clp": 595_000}
    f = ficha(_inp(case=case, orders=[_order("P", 119_000)]))
    assert f["cobrado"] == 595_000 and f["por_cobrar"] == 1_190_000 - 595_000
    assert f["advance_received"] == {"on": "2026-12-02", "clp": 595_000}
    # The factura is then issued for the FULL amount and the client pays the rest: 595.000 + 595.000 (before the fix: max = 595.000, half the sale lost).
    inv = {"invoice_id": "i1", "folio": 77, "issued_on": date(2026, 12, 5), "paid_on": date(2026, 12, 20), "total_amount": 1_190_000, "paid": 595_000, "balance": 595_000}
    pay = {"invoice_id": "i1", "paid_on": date(2026, 12, 20), "amount": 595_000}
    waiting = ficha(_inp(case=case, orders=[_order("P", 119_000)], invoices=[{**inv, "paid": 0, "balance": 1_190_000, "paid_on": None}]))
    assert (waiting["cobrado"], waiting["por_cobrar"], waiting["estado_cobro"]) == (595_000, 595_000, "parcial")
    f = ficha(_inp(case=case, orders=[_order("P", 119_000)], invoices=[inv], payments=[pay]))
    assert (f["cobrado"], f["por_cobrar"], f["estado_cobro"]) == (1_190_000, 0, "completo")
    # the same money typed twice (an advance AND an equal payment of its factura): both count until a person links or removes one, and the ficha says so
    assert any(w.startswith("revisar: el anticipo y un cobro de la factura 77") for w in f["warnings"])
    # Linked (`link-advance-to-invoice`): the advance IS the factura's first payment, with its own day, and no standalone advance is left: same total, no warning.
    linked = {**case, "advance_received_on": None, "advance_received_clp": None}
    first = {"invoice_id": "i1", "paid_on": date(2026, 12, 2), "amount": 595_000}
    g = ficha(_inp(case=linked, orders=[_order("P", 119_000)], invoices=[{**inv, "paid": 1_190_000, "balance": 0}], payments=[first, pay]))
    assert (g["cobrado"], g["por_cobrar"], g["estado_cobro"], g["advance_received"]) == (1_190_000, 0, "completo", None)
    assert not any("anticipo" in w for w in g["warnings"])


def test_timeline_is_dated_in_order_with_estimated_flags() -> None:
    mov = [{"direction": "entra", "date": "2027-01-10", "amount_clp": 1_190_000, "estimated": True}]
    f = ficha(_inp(orders=[_order("P", 119_000, paid_on=date(2026, 11, 22), received_on=date(2026, 12, 2))], movements=mov))
    assert [(s["date"], s["kind"], s["estimated"]) for s in f["timeline"]] == [
        ("2026-11-19", "oc", False), ("2026-11-20", "ganada", False), ("2026-11-22", "pago_proveedor", False),
        ("2026-12-02", "llegada", False), ("2027-01-10", "cobro_esperado", True)]


# ------------------------------------------------------------------ the SQL, against PostgreSQL

import pytest  # noqa: E402
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn  # noqa: E402


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


@needs_db
def test_the_loader_statements_run_and_feed_the_rule(db) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.venta import read_venta, read_ventas

    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set session_replication_role = replica")  # the stage walk is not under test (as test_v2_catalog_reads)
    cur.execute("set role origenlab_owner")
    cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                "(gen_random_uuid(), 'venta-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') "
                "returning id")
    [(operator_id,)] = cur.fetchall()
    cur.execute("insert into crm.organization (kind, name, confirmation) values ('customer', 'Instituto Ficticio', 'confirmed') "
                "returning id")
    [(org_id,)] = cur.fetchall()
    cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values "
                "('Caso venta ficticio', 'quoting', %s, %s) returning id", (operator_id, org_id))
    [(case_id,)] = cur.fetchall()
    cur.execute("insert into crm.quote (opportunity_id, quote_number, number_origin) values (%s, '09901-26', "
                "'printed_historical') returning id", (case_id,))
    [(quote_id,)] = cur.fetchall()
    cur.execute("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                "('gmail_message', 'gmail_message:venta-ficha-fixture', '{}'::jsonb, 'pending') returning id")
    [(mail_id,)] = cur.fetchall()
    cur.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, "
                "origin_source_record_id, quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', 'historical_import', "
                "%s, now(), %s, 'CLP', 0.19, 1000000)", (quote_id, "a" * 64, mail_id))
    cur.execute("update crm.opportunity set stage = 'won', closed_at = '2026-11-20 15:00+00', won_quote_id = %s, "
                "won_revision_no = 1 where id = %s", (quote_id, case_id))
    cur.execute("insert into crm.opportunity (title, stage, owner_operator_id) values ('Caso abierto', 'lead', %s) returning id",
                (operator_id,))
    [(open_id,)] = cur.fetchall()
    cur.execute("insert into crm.supplier_order (opportunity_id, supplier_name, ordered_on, paid_on, amount_original, currency, "
                "amount_clp) values (%s, 'Proveedor Ficticio', '2026-11-21', '2026-11-22', 119000, 'CLP', 119000)", (case_id,))
    cur.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, "
                "total_amount, opportunity_id, case_link) values (33, 987002, '2026-11-25', '76000000-1', "
                "'CLIENTE FICTICIO SPA', 100, 19, 119, %s, 'operator')", (case_id,))
    cur.execute("insert into crm.tax_period (period, ppm_rate) values ('2026-10-01', 0.0025)")
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: date(2026, 12, 4))
    f = read_venta(repo, str(case_id))
    assert f["sale"] == {"neto": 1_000_000, "iva": 190_000, "total": 1_190_000}
    assert f["cost"]["kind"] == "real" and f["cost"]["neto"] == 100_000 and f["cost"]["iva"] == 19_000
    assert f["org_name"] == "Instituto Ficticio" and f["renta"]["rate"] == 0.0025 and f["cobrado"] == 0 and f["closed_on"] == "2026-11-20"
    assert [s["kind"] for s in f["timeline"]][:2] == ["ganada", "pago_proveedor"]
    assert read_venta(repo, str(open_id)) == "not_won"
    assert read_venta(repo, "00000000-0000-4000-8000-000000000000") is None
    assert str(case_id) in [x["case_id"] for x in read_ventas(repo)["items"]]


def test_capital_already_put_counts_only_paid_supplier_orders() -> None:
    f = ficha(_inp(orders=[_order("P", 119_000, paid_on=date(2026, 11, 22)), _order("DHL", 59_500)]))
    assert f["sebastian"]["capital"] == 178_500 and f["sebastian"]["capital_puesto"] == 119_000


def _usd(amount, paid_on, **kw):
    return {**_order("OHAUS ficticio", amount, "USD", **kw), "amount_clp": None, "paid_on": paid_on, "ordered_on": date(2026, 10, 1)}


FX = {"USD": {date(2026, 11, 2): Decimal("950.10"), date(2026, 11, 3): Decimal("960.20")}}


def test_a_usd_order_is_valued_at_the_dolar_of_the_day_it_was_paid() -> None:
    f = ficha(_inp(orders=[_usd(1_000, date(2026, 11, 3))], fx=FX))
    [line] = f["cost"]["lines"]
    assert line["total"] == 960_200 and line["fx"] == {"currency": "USD", "rate": 960.2, "as_of": "2026-11-03", "kind": "dolar_del_dia"}
    assert line["source"] == "pedido OHAUS ficticio · US$ 1.000,00 × $960,20 · dólar del día 2026-11-03"
    assert not any("dólar" in w for w in f["warnings"])


def test_a_weekend_payment_takes_the_nearest_earlier_dolar() -> None:
    f = ficha(_inp(orders=[_usd(1_000, date(2026, 11, 7))], fx=FX))  # a Saturday: the 3rd is 4 days before
    assert f["cost"]["lines"][0]["fx"]["as_of"] == "2026-11-03" and f["cost"]["lines"][0]["fx"]["kind"] == "dolar_del_dia"


def test_without_a_dolar_for_the_period_it_warns_and_uses_the_latest_as_estimated() -> None:
    f = ficha(_inp(orders=[_usd(1_000, date(2026, 9, 1))], fx=FX))
    line = f["cost"]["lines"][0]
    assert line["fx"]["kind"] == "estimado" and line["total"] == 960_200
    assert any(w.startswith("sin dólar para esa fecha") for w in f["warnings"])


def test_pesos_the_operator_typed_win_over_the_dolar() -> None:
    f = ficha(_inp(orders=[{**_usd(1_000, date(2026, 11, 3)), "amount_clp": 1_020_000}], fx=FX))
    assert f["cost"]["lines"][0]["total"] == 1_020_000 and f["cost"]["lines"][0]["fx"] is None


def _doc(classification, net, iva, share="1", doc_type=33, folio=9900001, supplier="DHL Ficticia", **kw):
    return {"doc_type": doc_type, "classification": classification, "supplier_name": supplier, "folio": folio,
            "net_amount": net, "vat_recoverable": iva, "share": Decimal(share), **kw}


def test_the_din_neto_is_the_cost_and_the_foreign_order_goods_are_not_added_on_top() -> None:
    # Customs neto = CIF (goods + freight + insurance) + duty, so with a DIN the foreign order's goods are inside it:
    # neither double counted nor zeroed (the DIN used to be set to 0, dropping freight, insurance and duty).
    din = _doc("importacion", 4_000_000, 760_000, "1", doc_type=914, folio=1234567, supplier="Aduana Ficticia")
    flete = _doc("flete", 100_000, 19_000, "0.5")
    f = ficha(_inp(sale_net=5_000_000, orders=[_usd(1_000, date(2026, 11, 3))], fx=FX, allocations=[din, flete]))
    # DIN neto 4.000.000 (all of it) + flete 50.000; the order's 960.200 is inside the DIN; IVA = 760.000 (DIN) + 9.500 (flete)
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (4_000_000 + 50_000, 769_500)
    order_line, din_line = f["cost"]["lines"][0], f["cost"]["lines"][1]
    assert order_line["neto"] == 0 and "ya cuenta en el valor aduanero" in order_line["source"]
    assert din_line["neto"] == 4_000_000 and din_line["iva"] == 760_000
    assert f["cost"]["lines"][2]["source"] == "DHL Ficticia flete folio 9900001 · 50 %"


def test_two_orders_and_a_din_that_covers_one_keep_both_as_cost_and_warn() -> None:
    din = _doc("importacion", 1_200_000, 228_000, "1", doc_type=914, folio=1234567, supplier="Aduana Ficticia")
    orders = [_usd(1_000, date(2026, 11, 3)), _usd(1_000, date(2026, 11, 4))]
    f = ficha(_inp(sale_net=5_000_000, orders=orders, fx=FX, allocations=[din]))
    assert f["cost"]["neto"] == 960_200 * 2 + 1_200_000  # never silently drop cost
    assert any("pedido y aduana pueden estar contando lo mismo" in w for w in f["warnings"])


def test_a_din_shared_with_other_cases_does_not_replace_the_order() -> None:
    din = _doc("importacion", 4_000_000, 760_000, "0.276", doc_type=914, folio=1234567, supplier="Aduana Ficticia")
    f = ficha(_inp(sale_net=5_000_000, orders=[_usd(1_000, date(2026, 11, 3))], fx=FX, allocations=[din]))
    assert f["cost"]["neto"] == 960_200 + 1_104_000
    assert any("pedido y aduana pueden estar contando lo mismo" in w for w in f["warnings"])


def test_the_capital_already_paid_to_the_foreign_supplier_stays_put_when_the_din_replaces_the_order() -> None:
    din = _doc("importacion", 4_000_000, 760_000, "1", doc_type=914, folio=1234567, supplier="Aduana Ficticia")
    paid = _usd(1_000, date(2026, 11, 3)) | {"paid_on": date(2026, 11, 5)}
    f = ficha(_inp(sale_net=5_000_000, orders=[paid], fx=FX, allocations=[din]))
    assert f["sebastian"]["capital_puesto"] == 960_200
    assert not any("pueden estar contando lo mismo" in w for w in f["warnings"])


def test_an_order_with_no_din_yet_stays_the_cost() -> None:
    f = ficha(_inp(sale_net=3_000_000, orders=[_usd(1_000, date(2026, 11, 3))], fx=FX))
    assert f["cost"]["neto"] == 960_200


def test_a_local_invoice_for_an_order_already_counted_adds_no_cost_but_another_supplier_does() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000)  # 1.000.000 + 190.000 IVA
    own_invoice = _doc("mercaderia", 1_000_000, 190_000, supplier="PROVEEDOR  UNO s.a.")
    other = _doc(None, 50_000, 9_500, supplier="Otro Proveedor Ficticio")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[own_invoice, other]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_000_000 + 50_000, 190_000 + 9_500)
    line = f["cost"]["lines"][1]
    assert (line["neto"], line["iva"]) == (0, 0) and "ya cuenta en el pedido" in line["source"]


def test_a_din_without_an_order_is_the_goods_cost_and_says_so() -> None:
    din = _doc("importacion", 4_000_000, 760_000, "1", doc_type=914, folio=1234567, supplier="Aduana Ficticia")
    f = ficha(_inp(sale_net=5_000_000, allocations=[din]))
    assert (f["cost"]["kind"], f["cost"]["neto"], f["cost"]["iva"]) == ("real", 4_000_000, 760_000)
    assert "valor aduanero" in f["cost"]["lines"][0]["source"]


def test_the_cost_estimate_scales_with_an_oc_that_sold_more_than_the_quote_and_says_so() -> None:
    from origenlab_api.v2.finance.won_amount import estimate_factor

    assert estimate_factor(3_000_000, 1_000_000) == 3 and estimate_factor(None, 1_000_000) == 1
    assert estimate_factor(500_000, 1_000_000) == 1 and estimate_factor(3_000_000, None) == 1  # never scaled down / unknown
    f = ficha(_inp(sale_net=3_000_000, estimate={"coverage": "full", "product_cost": 1_200_000, "import_costs": 300_000, "scaled": True}))
    assert (f["cost"]["kind"], f["cost"]["neto"]) == ("estimado", 1_500_000)
    assert any("se escaló al monto de la OC" in w for w in f["warnings"])


def test_a_shared_out_sale_carries_its_day_and_what_each_partner_took() -> None:
    assert ficha(_inp())["distributed_on"] is None and ficha(_inp())["distributed"] is None
    case = {"id": "c1", "title": "Balanza", "org_name": "Instituto Ficticio", "distributed_on": date(2026, 12, 2),
            "distributed_sebastian": 845_000, "distributed_tatiana": 250_000}
    f = ficha(_inp(case=case))
    assert (f["distributed_on"], f["distributed"]) == ("2026-12-02", {"sebastian": 845_000, "tatiana": 250_000})


def test_a_document_shared_between_cases_adds_up_to_the_whole_to_the_peso() -> None:
    # 100 pesos split in thirds: each case takes the difference of the running rounded totals, so the parts sum to 100.
    parts = []
    for before, share in (("0", "0.33333"), ("0.33333", "0.33333"), ("0.66666", "0.33334")):
        d = _doc("mercaderia", 100, 19, share) | {"share_before": Decimal(before)}
        parts.append(ficha(_inp(allocations=[d]))["cost"]["lines"][0])
    assert sum(p["neto"] for p in parts) == 100 and sum(p["iva"] for p in parts) == 19


def test_a_second_invoice_of_the_same_supplier_is_a_cost_and_asks_for_a_review() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000)
    same = _doc("mercaderia", 1_000_000, 190_000, folio=111, supplier="Proveedor Uno S.A.")  # the order's invoice: same total
    other = _doc("mercaderia", 160_000, 30_400, folio=222, supplier="PROVEEDOR UNO s.a.")  # another purchase of the supplier
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[same, other]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_000_000 + 160_000, 190_000 + 30_400)
    assert "revisar: ¿esta factura es el mismo pedido? (PROVEEDOR UNO s.a. folio 222)" in f["warnings"]
    assert sum("¿esta factura es el mismo pedido?" in w for w in f["warnings"]) == 1


def test_an_invoice_replaces_an_order_only_by_the_exact_total_and_each_order_only_once() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000)
    exact = _doc("mercaderia", 1_000_000, 190_000, folio=111, supplier="Proveedor Uno S.A.")
    twin = _doc("mercaderia", 1_000_000, 190_000, folio=112, supplier="Proveedor Uno S.A.")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[exact, twin]))
    assert f["cost"]["lines"][1]["neto"] == 0 and f["cost"]["lines"][2]["neto"] == 1_000_000  # the twin does not match a used order
    assert any("folio 112" in w for w in f["warnings"])


def test_an_invoice_within_one_percent_but_not_equal_is_another_purchase_and_only_warns() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    near = _doc("mercaderia", 1_004_000, 190_760, folio=7654321, supplier="Proveedor Uno S.A.", id="d1")  # 1.194.760, +0,4 %
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[near]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_000_000 + 1_004_000, 190_000 + 190_760)
    assert any("¿esta factura es el mismo pedido?" in w and "folio 7654321" in w for w in f["warnings"])
    assert f["reviews"] == [{"order": {"id": "o1", "supplier": "Proveedor Uno S.A.", "total": 1_190_000},
                             "documents": [{"id": "d1", "folio": 7654321, "total": 1_194_760}]}]


def test_an_invoice_whose_folio_is_written_in_the_order_note_is_that_order_whatever_the_amount() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, notes="Pedido para la OC 2783, factura 333333")
    inv = _doc("mercaderia", 900_000, 171_000, folio=333333, supplier="Proveedor Uno S.A.")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[inv]))
    assert f["cost"]["neto"] == 1_000_000 and not any("mismo pedido" in w for w in f["warnings"])


def test_a_short_folio_or_one_inside_a_date_or_another_number_does_not_replace_the_order() -> None:
    for folio, note in ((12, "Pedido del 03-12 OC 2783-2026"), (12345, "OC 912345"), (12345, "ref 12345-7"), (12345, "fecha 03-12345"),
                        (333, "factura 333")):
        order = _order("Proveedor Uno S.A.", 1_190_000, notes=note)
        inv = _doc("mercaderia", 357_000, 67_830, folio=folio, supplier="Proveedor Uno S.A.")
        f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[inv]))
        assert f["cost"]["neto"] == 1_357_000, (folio, note)


def test_partial_invoices_adding_exactly_to_the_order_replace_it_together() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    a = _doc("mercaderia", 500_000, 95_000, folio=111, supplier="Proveedor Uno S.A.", id="d1")
    b = _doc("mercaderia", 500_000, 95_000, folio=112, supplier="Proveedor Uno S.A.", id="d2")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[a, b]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_000_000, 190_000) and f["reviews"] == []
    assert [line["neto"] for line in f["cost"]["lines"]] == [1_000_000, 0, 0]


def test_partial_invoices_not_adding_exactly_count_everything_and_name_order_and_invoices() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    a = _doc("mercaderia", 500_000, 95_000, folio=111, supplier="Proveedor Uno S.A.", id="d1")
    b = _doc("mercaderia", 400_000, 76_000, folio=112, supplier="Proveedor Uno S.A.", id="d2")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[a, b]))
    assert f["cost"]["neto"] == 1_000_000 + 900_000
    assert f["reviews"] == [{"order": {"id": "o1", "supplier": "Proveedor Uno S.A.", "total": 1_190_000},
                             "documents": [{"id": "d1", "folio": 111, "total": 595_000}, {"id": "d2", "folio": 112, "total": 476_000}]}]


# -- the explicit order <-> document link decides; unlinked rows keep the guesses --------------------------------------

def _link(order_id, doc_id, kind, link_id=None):
    return {"id": link_id or f"l-{order_id}-{doc_id}", "supplier_order_id": order_id, "purchase_document_id": doc_id, "kind": kind}


def test_a_linked_invoice_replaces_its_orders_goods_with_its_own_amounts_and_the_capital_paid_stays() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1", paid_on=date(2026, 11, 5))
    inv = _doc("mercaderia", 1_050_000, 199_500, folio=555, supplier="Otra Razón Social Ltda.", id="d1")  # no name or total match: a guess would miss
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[inv], links=[_link("o1", "d1", "factura")]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_050_000, 199_500)
    assert f["cost"]["lines"][0]["neto"] == 0 and "enlazada" in f["cost"]["lines"][0]["source"]
    assert f["sebastian"]["capital_puesto"] == 1_190_000  # what was paid to the supplier stays put
    assert f["reviews"] == [] and not any("revisar" in w for w in f["warnings"])


def test_an_order_a_person_linked_to_its_invoice_asks_nothing_about_the_suppliers_other_invoices() -> None:
    # The order already has its own invoice, linked by a person: another purchase from that supplier cannot restate it.
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    own = _doc("mercaderia", 1_000_000, 190_000, folio=111, supplier="Proveedor Uno S.A.", id="d1")
    other = _doc("mercaderia", 160_000, 30_400, folio=222, supplier="Proveedor Uno S.A.", id="d2")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[own, other], links=[_link("o1", "d1", "factura")]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_000_000 + 160_000, 190_000 + 30_400)  # both count, once each
    assert f["reviews"] == [] and not any("mismo pedido" in w for w in f["warnings"])


def test_one_invoice_linked_to_two_orders_replaces_both_and_counts_once() -> None:
    o1, o2 = _order("Proveedor Uno S.A.", 595_000, id="o1"), _order("Proveedor Uno S.A.", 595_000, id="o2")
    inv = _doc("mercaderia", 1_000_000, 190_000, folio=556, supplier="Proveedor Uno S.A.", id="d1")
    f = ficha(_inp(sale_net=3_000_000, orders=[o1, o2], allocations=[inv], links=[_link("o1", "d1", "factura"), _link("o2", "d1", "factura")]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (1_000_000, 190_000)


def test_a_linked_customs_document_replaces_exactly_the_orders_linked_to_it_and_a_shared_din_counts_by_share() -> None:
    din = _doc("importacion", 4_000_000, 760_000, "0.5", doc_type=914, folio=1234567, supplier="Aduana Ficticia", id="din")
    a = _usd(1_000, date(2026, 11, 3)) | {"id": "oa", "paid_on": date(2026, 11, 5)}
    b = _usd(500, date(2026, 11, 4)) | {"id": "ob", "paid_on": None}
    f = ficha(_inp(sale_net=5_000_000, orders=[a, b], fx=FX, allocations=[din], links=[_link("oa", "din", "aduana")]))
    lines = f["cost"]["lines"]
    assert lines[0]["neto"] == 0 and "enlazado" in lines[0]["source"]      # A: replaced by its customs document
    assert lines[1]["neto"] > 0                                            # B: not linked, still its own cost
    assert lines[2]["neto"] == 2_000_000                                   # the DIN, by this case's 50 % share
    assert f["sebastian"]["capital_puesto"] == 960_200                     # A was paid to the supplier
    assert not any("pueden estar contando lo mismo" in w for w in f["warnings"])  # the DIN is settled: no guess on B


def test_a_link_to_a_document_this_case_does_not_hold_changes_nothing_and_says_so() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    f = ficha(_inp(sale_net=3_000_000, orders=[order], links=[_link("o1", "elsewhere", "factura")]))
    assert f["cost"]["neto"] == 1_000_000
    assert any("enlazado a un documento que no es de este caso" in w for w in f["warnings"])


def test_a_decision_that_they_are_not_the_same_purchase_stops_the_guess_and_the_warning() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    same = _doc("mercaderia", 1_000_000, 190_000, folio=111, supplier="Proveedor Uno S.A.", id="d1")  # an exact total would have matched
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[same], links=[_link("o1", "d1", "distinta")]))
    assert (f["cost"]["neto"], f["cost"]["iva"]) == (2_000_000, 380_000)  # two purchases, both count
    assert f["reviews"] == [] and not any("revisar" in w for w in f["warnings"])


def test_an_order_and_a_din_left_unlinked_still_carry_the_review_with_their_ids() -> None:
    din = _doc("importacion", 1_200_000, 228_000, "1", doc_type=914, folio=1234567, supplier="Aduana Ficticia", id="din")
    orders = [_usd(1_000, date(2026, 11, 3)) | {"id": "oa"}, _usd(1_000, date(2026, 11, 4)) | {"id": "ob"}]
    f = ficha(_inp(sale_net=5_000_000, orders=orders, fx=FX, allocations=[din]))
    assert any("pedido y aduana pueden estar contando lo mismo" in w for w in f["warnings"])
    [review] = [r for r in f["reviews"] if r.get("kind") == "aduana"]
    assert [o["id"] for o in review["orders"]] == ["oa", "ob"] and [d["id"] for d in review["documents"]] == ["din"]


def _shared(net, iva, share, before, **kw):
    return _doc("mercaderia", net, iva, share, supplier="Proveedor Uno S.A.", share_before=Decimal(before), **kw)


def test_an_order_equal_to_an_invoice_allocated_share_within_rounding_is_replaced() -> None:
    # An invoice of 1.000.001 neto shared 24 % / 76 %: this case's part is 240.000 neto + 45.600 iva (rounded per column), the
    # order was typed as 285.602 (a peso or two off the rounded share).
    order = _order("Proveedor Uno S.A.", 285_602, id="o1")
    share = _shared(1_000_001, 190_000, "0.24", "0", id="d1", folio=7654321)
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[share]))
    assert f["cost"]["neto"] == 240_002 and f["reviews"] == [] and not any("mismo pedido" in w for w in f["warnings"])
    # still only the 1 % band, not within rounding: counted and warned
    far = _shared(1_000_001, 190_000, "0.24", "0", id="d1", folio=7654321)
    f = ficha(_inp(sale_net=3_000_000, orders=[_order("Proveedor Uno S.A.", 290_000, id="o1")], allocations=[far]))
    assert len(f["reviews"]) == 1


def test_an_order_typed_from_the_true_proportion_matches_a_share_stored_to_four_decimals() -> None:
    # 595.000 shared 53/60 (0,88333…) but stored as 0,8833: the stored share gives 525.564, the person typed 525.580.
    order = _order("Proveedor Uno S.A.", 525_580, id="o1")
    share = _shared(500_000, 95_000, "0.8833", "0", id="d1", folio=7654321)
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[share]))
    assert f["reviews"] == [] and not any("mismo pedido" in w for w in f["warnings"])


def test_partial_shared_invoices_summing_within_rounding_replace_the_order_too() -> None:
    order = _order("Proveedor Uno S.A.", 1_190_000, id="o1")
    a = _shared(1_000_001, 190_000, "0.5", "0", id="d1", folio=1111111)  # 500.001 + 95.000 = 595.001
    b = _shared(999_999, 190_000, "0.5", "0", id="d2", folio=2222222)  # 499.999 + 95.000 = 594.999 -> sums to 1.190.000
    f = ficha(_inp(sale_net=3_000_000, orders=[order], allocations=[a, b]))
    assert f["reviews"] == [] and f["cost"]["neto"] == 1_000_000


def test_a_real_order_replaces_only_the_estimated_goods_and_the_estimated_import_costs_stay_until_a_real_customs_or_freight_document() -> None:
    est = {"coverage": "full", "product_cost": 2_400_000, "import_costs": 700_000}
    order = _order("Proveedor Uno", 2_000_000, "USD")  # goods at the real price, no Chilean IVA
    f = ficha(_inp(sale_net=5_000_000, estimate=est, orders=[order]))
    assert f["cost"]["kind"] == "mixto" and f["cost"]["neto"] == 2_000_000 + 700_000  # the goods are real, the 700.000 stays estimated
    kinds = {x.get("kind"): x for x in f["cost"]["lines"]}
    assert kinds["est_import"]["total"] == 700_000 and "est_producto" not in kinds
    assert any("falta el costo real de importación" in w for w in f["warnings"])
    # a real customs or freight document ends the estimate: the cost is real again and the warning goes
    din = _doc("importacion", 900_000, 171_000, "1", doc_type=914, folio=1234567, supplier="Aduana Ficticia")
    g = ficha(_inp(sale_net=5_000_000, estimate=est, orders=[order], allocations=[din]))
    assert g["cost"]["kind"] == "real" and not any(x.get("kind") == "est_import" for x in g["cost"]["lines"])
    assert not any("falta el costo real" in w for w in g["warnings"])
    # no estimated import costs: nothing to keep
    h = ficha(_inp(sale_net=5_000_000, estimate={**est, "import_costs": 0}, orders=[order]))
    assert h["cost"]["kind"] == "real"


def test_the_ficha_says_what_the_screen_needs_to_word_a_paid_order_inside_customs_a_final_profit_and_an_advance() -> None:
    import copy

    from origenlab_api.v2.finance.venta import ficha

    base = {"case": {"id": "c1", "title": "Estufa", "org_name": "Instituto Ficticio", "advance_received_on": date(2026, 11, 3), "advance_received_clp": 500_000},
            "closed_on": date(2026, 11, 2), "quote_currency": "CLP", "tax_rate": Decimal("0.19"), "sale_net": 1_000_000, "estimate": None, "payments": [],
            "orders": [{"id": "o1", "supplier_name": "Proveedor Uno", "currency": "USD", "amount_original": 1000, "amount_clp": 900_000, "paid_on": date(2026, 11, 1),
                        "received_on": None, "expected_arrival_on": None, "ordered_on": date(2026, 11, 1)}],
            "docs": [{"id": "d1", "doc_type": 33, "supplier_name": "Aduana", "folio": 5, "classification": "importacion", "net_amount": 950_000, "vat_recoverable": 180_500,
                      "issued_on": date(2026, 11, 5), "share": 1}], "invoices": [], "ppm_rate": None, "split_pct": Decimal("0.5"), "oc_on": None, "movements": None}
    f = ficha(copy.deepcopy(base))
    order = next(x for x in f["cost"]["lines"] if x["kind"] == "pedido")
    assert (order["total"], order["incluido_en"], order["pagado"]) == (0, "aduana", 900_000)  # not «cost 0»: it is inside the customs value
    assert (f["estado_cobro"], f["estado_factura"], f["ganancia_final"]) == ("parcial", "sin_factura", False)
    assert any(t["kind"] == "anticipo" and t["amount"] == 500_000 for t in ficha({**copy.deepcopy(base), "movements": []})["timeline"])
    paid = ficha({**copy.deepcopy(base), "case": {**base["case"], "advance_received_clp": 1_190_000}, "sale_net": 1_000_000})
    assert paid["estado_cobro"] == "completo" and paid["ganancia_final"] is True


def test_an_import_with_no_freight_or_customs_anywhere_says_the_profit_leaves_them_out() -> None:
    order = _order("Proveedor Uno", 2_000_000, "USD")
    f = ficha(_inp(sale_net=5_000_000, orders=[order]))
    assert f["cost"]["kind"] == "real" and f["cost"]["neto"] == 2_000_000
    assert any(w.startswith("falta el flete y la aduana") for w in f["warnings"])
    # a freight document of the case, an estimate in the quote, or a local (CLP) purchase: nothing is missing
    flete = _doc("flete", 150_000, 28_500)
    assert not any("flete y la aduana" in w for w in ficha(_inp(sale_net=5_000_000, orders=[order], allocations=[flete]))["warnings"])
    est = {"coverage": "full", "product_cost": 2_400_000, "import_costs": 700_000}
    assert not any("flete y la aduana" in w for w in ficha(_inp(sale_net=5_000_000, estimate=est, orders=[order]))["warnings"])
    local = _order("Proveedor Local", 1_190_000)
    assert not any("flete y la aduana" in w for w in ficha(_inp(sale_net=5_000_000, orders=[local]))["warnings"])


def test_the_quote_import_costs_stay_with_a_real_order_even_when_a_quote_line_has_no_cost() -> None:
    # The goods come from the order; the quote's freight and customs lines are still the only estimate of them.
    est = {"coverage": "partial", "product_cost": 1_000_000, "import_costs": 310_000}
    f = ficha(_inp(sale_net=5_000_000, estimate=est, orders=[_order("Proveedor Uno", 2_000_000, "USD")]))
    assert f["cost"]["kind"] == "mixto" and f["cost"]["neto"] == 2_000_000 + 310_000
    assert not any("flete y la aduana" in w for w in f["warnings"])


def _fac(i, issued, total, billed, **kw):
    return {"invoice_id": i, "folio": int(i[1:]), "issued_on": issued, "paid_on": None, "total_amount": total, "billed": billed,
            "paid": 0, "balance": billed, **kw}


def test_a_refund_on_a_fully_invoiced_sale_lowers_the_sale_profit_and_ppm() -> None:
    # Sale 1.000.000 neto (1.190.000 con IVA), one factura, a nota de crédito for 238.000 (billed 952.000): the sale falls 20 %.
    f = ficha(_inp(orders=[_order("P", 119_000)], invoices=[_fac("i1", date(2026, 11, 25), 1_190_000, 952_000)]))
    assert f["sale"] == {"neto": 800_000, "iva": 152_000, "total": 952_000}
    assert f["renta"]["reserva"] == 2_000 and f["cost"]["neto"] == 100_000
    assert f["ganancia_real"] == 800_000 - 100_000 - 2_000 and f["sebastian"]["mitad"] + f["tatiana"]["mitad"] == f["ganancia_real"]
    assert "La venta bajó $238.000 con IVA por nota(s) de crédito" in f["warnings"]
    assert not any("revisar: las notas" in w for w in f["warnings"])


def test_an_annulled_factura_re_issued_for_the_same_total_lowers_nothing() -> None:
    old = _fac("i1", date(2026, 11, 2), 1_190_000, 0)
    new = _fac("i2", date(2026, 11, 3), 1_190_000, 1_190_000)
    f = ficha(_inp(orders=[_order("P", 119_000)], invoices=[old, new]))
    assert f["sale"]["total"] == 1_190_000
    assert not any("nota(s) de crédito" in w for w in f["warnings"])
    # annulled with no re-issue: it is a refund and the sale goes to 0, never below
    g = ficha(_inp(orders=[_order("P", 119_000)], invoices=[old]))
    assert g["sale"] == {"neto": 0, "iva": 0, "total": 0}
    # two annulled facturas of the same total do not excuse each other
    h = ficha(_inp(orders=[_order("P", 119_000)], invoices=[old, _fac("i3", date(2026, 11, 2), 1_190_000, 0)]))
    assert h["sale"]["total"] == 0


def test_a_credit_note_on_a_partially_invoiced_sale_lowers_the_whole_sale_by_the_credit() -> None:
    # Invoiced 595.000 of 1.190.000, 119.000 credited: the sale is 1.071.000 (neto 900.000).
    f = ficha(_inp(orders=[_order("P", 119_000)], invoices=[_fac("i1", date(2026, 11, 25), 595_000, 476_000)]))
    assert f["sale"] == {"neto": 900_000, "iva": 171_000, "total": 1_071_000}
    assert f["por_cobrar"] == 1_071_000  # the factura's balance plus what is not invoiced yet: the credit comes off once


def test_an_exempt_sale_drops_by_the_credit_with_no_iva() -> None:
    f = ficha(_inp(tax_rate=Decimal("0"), orders=[_order("P", 119_000)], invoices=[_fac("i1", date(2026, 11, 25), 1_000_000, 750_000)]))
    assert f["sale"] == {"neto": 750_000, "iva": 0, "total": 750_000}


def test_a_sale_with_no_credit_note_is_unchanged() -> None:
    f = ficha(_inp(orders=[_order("P", 119_000)], invoices=[_fac("i1", date(2026, 11, 25), 1_190_000, 1_190_000)]))
    assert f["sale"]["total"] == 1_190_000 and not any("nota(s) de crédito" in w for w in f["warnings"])
