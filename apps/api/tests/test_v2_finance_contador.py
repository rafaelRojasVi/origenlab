"""«Revisión del contador»: one test per rule (`v2/finance/contador.py`). Invented data."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.contador import contador

TODAY = date(2026, 12, 7)
EMPTY: dict[str, list] = {"won": [], "giros": [], "purchases": [], "moves": [], "orders": [], "fichas": [], "invoices": []}


def _run(**facts):
    return contador(TODAY, {**EMPTY, **facts})


def _rule(out, rule):
    return next((f for f in out["findings"] if f["rule"] == rule), None)


def test_a_clean_book_passes_all_twelve_controls() -> None:
    out = _run()
    assert out["controls"] == 12 and out["findings"] == [] and len(out["passed"]) == 12


def test_won_sales_without_cost() -> None:
    won = [{"case_id": "a", "label": "Instituto Ficticio · Balanza", "has_cost": False, "has_oc": True},
           {"case_id": "b", "label": "Otro", "has_cost": True, "has_oc": True}]
    f = _rule(_run(won=won), "ventas_sin_costo")
    assert (f["severity"], f["count"], f["amount_clp"], f["labels"]) == ("grave", 1, None, ["Instituto Ficticio · Balanza"])
    assert "1 de 2" in f["why"]


def test_giros_due_before_today_are_overdue_and_a_giro_due_today_is_not() -> None:
    giros = [{"folio": 1, "period": date(2026, 8, 1), "due_on": date(2026, 9, 20), "balance": 200_000},
             {"folio": 2, "period": date(2026, 11, 1), "due_on": TODAY, "balance": 99}]
    f = _rule(_run(giros=giros), "giros_vencidos")
    assert (f["severity"], f["count"], f["amount_clp"]) == ("grave", 1, 200_000)


def test_a_giro_in_a_convenio_is_not_overdue() -> None:
    giros = [{"folio": 1, "period": date(2026, 8, 1), "due_on": date(2026, 9, 20), "balance": 200_000, "convenio": "300001"},
             {"folio": 2, "period": date(2026, 8, 1), "due_on": date(2026, 9, 20), "balance": 5, "convenio": None}]
    f = _rule(_run(giros=giros), "giros_vencidos")
    assert (f["count"], f["amount_clp"], f["labels"]) == (1, 5, ["Giro folio 2 · 2026-08"])
    assert not [x for x in _run(giros=giros[:1])["findings"] if x["rule"] == "giros_vencidos"]


def test_goods_purchases_without_sale_or_allocation() -> None:
    purchases = [
        {"label": "Proveedor Ficticio · 10", "classification": "mercaderia", "total": 119_000, "case_id": None, "has_allocation": False},
        {"label": "asignada", "classification": "mercaderia", "total": 5, "case_id": None, "has_allocation": True},
        {"label": "con caso", "classification": "mercaderia", "total": 5, "case_id": "c", "has_allocation": False},
        {"label": "flete", "classification": "flete", "total": 5, "case_id": None, "has_allocation": False},
    ]
    f = _rule(_run(purchases=purchases), "compras_sin_asignar")
    assert (f["severity"], f["count"], f["amount_clp"]) == ("alto", 1, 119_000)


def test_overdue_facturas_ignore_estimates_and_payments_out() -> None:
    def mv(kind="factura", overdue=True, estimated=False, direction="entra", amount=500, invoice_id="i"):
        m = {"label": f"{kind}", "amount_clp": amount, "direction": direction, "kind": kind, "overdue": overdue, "estimated": estimated}
        return {**m, "invoice_id": invoice_id} if invoice_id else m
    # An advance expected for a won case with no factura yet is not an issued factura (no invoice_id).
    moves = [mv(amount=520), mv(amount=330), mv(overdue=False), mv(estimated=True), mv(direction="sale"), mv("iva", direction="sale"),
             mv("anticipo", amount=950, invoice_id=None)]
    f = _rule(_run(moves=moves), "facturas_vencidas")
    assert (f["severity"], f["count"], f["amount_clp"]) == ("alto", 2, 850)


def test_won_sales_without_a_stored_client_oc() -> None:
    won = [{"case_id": "a", "label": "Sin OC", "has_cost": True, "has_oc": False},
           {"case_id": "b", "label": "Con OC", "has_cost": True, "has_oc": True}]
    f = _rule(_run(won=won), "ventas_sin_oc")
    assert (f["severity"], f["count"], f["labels"]) == ("medio", 1, ["Sin OC"])


def test_unpaid_supplier_orders_with_no_case() -> None:
    orders = [{"supplier": "Proveedor Ficticio", "ordered_on": date(2026, 12, 1), "amount_clp": 480_000, "paid_on": None, "case_id": None},
              {"supplier": "Pagado", "ordered_on": date(2026, 12, 1), "amount_clp": 5, "paid_on": date(2026, 12, 2), "case_id": None},
              {"supplier": "Con caso", "ordered_on": date(2026, 12, 1), "amount_clp": 5, "paid_on": None, "case_id": "c"}]
    f = _rule(_run(orders=orders), "pedidos_sin_venta")
    assert (f["severity"], f["count"], f["amount_clp"]) == ("medio", 1, 480_000)


def test_sales_with_negative_real_profit_only_when_the_cost_is_real() -> None:
    fichas = [{"label": "Pierde", "ganancia_real": -40_000, "cost_kind": "real"},
              {"label": "Estimado", "ganancia_real": -9, "cost_kind": "estimado"},
              {"label": "Gana", "ganancia_real": 10, "cost_kind": "real"},
              {"label": "Sin costo", "ganancia_real": None, "cost_kind": "sin_costo"}]
    f = _rule(_run(fichas=fichas), "ventas_ganancia_negativa")
    assert (f["severity"], f["count"], f["amount_clp"], f["labels"]) == ("grave", 1, -40_000, ["Pierde"])


def test_sii_facturas_not_linked_to_a_sale() -> None:
    invoices = [{"label": "Cliente Ficticio · 30", "doc_type": 33, "total": 1_190_000, "case_id": None},
                {"label": "nota", "doc_type": 61, "total": 5, "case_id": None},
                {"label": "unida", "doc_type": 33, "total": 5, "case_id": "c"}]
    f = _rule(_run(invoices=invoices), "facturas_sin_venta")
    assert (f["severity"], f["count"], f["amount_clp"]) == ("alto", 1, 1_190_000)


def test_invoiced_net_over_the_won_net_says_the_oc_amount_is_missing() -> None:
    def w(label, won_net, invoiced_net):
        return {"case_id": label, "label": label, "has_cost": True, "has_oc": True, "won_net": won_net, "invoiced_net": invoiced_net}
    won = [w("sobre", 100_000, 300_000), w("justo", 100_000, 100_005), w("sin monto", None, 50), w("menos", 100_000, 40_000)]
    f = _rule(_run(won=won), "facturas_sobre_lo_ganado")
    assert (f["severity"], f["count"], f["amount_clp"], f["labels"]) == ("medio", 1, 200_000, ["sobre"])
    assert _rule(_run(won=[w("justo", 100_000, 100_010)]), "facturas_sobre_lo_ganado") is None  # within the tolerance


def test_a_won_case_with_no_amount_is_listed_and_one_with_an_amount_or_no_fact_is_not() -> None:
    def w(label, **extra):
        return {"case_id": label, "label": label, "has_cost": True, "has_oc": True, **extra}
    won = [w("sin monto", won_net=None, invoiced_net=0), w("con monto", won_net=500_000, invoiced_net=0), w("sin dato")]
    f = _rule(_run(won=won), "ventas_sin_monto")
    assert (f["severity"], f["count"], f["amount_clp"], f["labels"], f["route"]) == ("medio", 1, None, ["sin monto"], "ventas")
    assert _rule(_run(won=won[1:]), "ventas_sin_monto") is None


def test_a_big_sale_won_after_the_rule_without_an_advance_is_listed_until_it_is_shared_out() -> None:
    def w(label, net=2_000_000, won_on=date(2026, 12, 8), terms=None, distributed=None):
        return {"case_id": label, "label": label, "has_cost": True, "has_oc": True, "won_net": net, "invoiced_net": 0,
                "won_on": won_on, "payment_terms": terms, "distributed_on": distributed}
    won = [w("grande", terms="factura_30"), w("a 30 días", terms="factura_30"), w("con anticipo", terms="anticipo_50_entrega"),
           w("chica", net=999_999), w("antes de la regla", won_on=date(2026, 12, 6)), w("repartida", distributed=date(2026, 12, 9)),
           w("justo", net=1_000_000, won_on=date(2026, 12, 7), terms="factura_30"),
           w("sin condición: lleva anticipo")]
    f = _rule(_run(won=won), "ventas_sin_anticipo")
    assert (f["severity"], f["count"], f["amount_clp"], f["route"]) == ("medio", 3, 5_000_000, "ventas")
    assert f["labels"] == ["grande", "a 30 días", "justo"]
    assert _rule(_run(won=won[2:6]), "ventas_sin_anticipo") is None
    # The amount is a setting (Ajustes): at $2.000.000 only the 2.000.000 sales are judged, and the text says so.
    f = contador(TODAY, {**EMPTY, "won": won}, anticipo_min_net=2_000_000)["findings"][0]
    assert (f["count"], f["title"]) == (2, "Ventas de $2.000.000 o más sin anticipo") and "$2.000.000 neto" in f["why"]


def test_an_order_paid_twice_counts_the_extra_payment_once_per_repeat() -> None:
    def o(paid, amount=400_000, supplier="Proveedor Ficticio"):
        return {"supplier": supplier, "ordered_on": date(2026, 12, 1), "amount_clp": amount, "paid_on": paid, "case_id": "c"}
    orders = [o(date(2026, 12, 2)), o(date(2026, 12, 3)), o(date(2026, 12, 2), amount=7), o(None)]
    f = _rule(_run(orders=orders), "pedido_pagado_dos_veces")
    assert (f["severity"], f["count"], f["amount_clp"]) == ("grave", 1, 400_000)


def test_findings_are_ordered_by_severity_then_money_and_the_passed_list_shrinks() -> None:
    won = [{"case_id": "a", "label": "X", "has_cost": False, "has_oc": False}]
    giros = [{"folio": 1, "period": date(2026, 8, 1), "due_on": date(2026, 9, 20), "balance": 5}]
    out = _run(won=won, giros=giros)
    assert [f["rule"] for f in out["findings"]] == ["giros_vencidos", "ventas_sin_costo", "ventas_sin_oc"]
    assert out["controls"] == 12 and len(out["passed"]) == 9
