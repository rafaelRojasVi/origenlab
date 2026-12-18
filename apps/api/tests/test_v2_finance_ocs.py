"""«OCs» grouping (`v2/finance/ocs.py`). Invented data."""

from __future__ import annotations

from origenlab_api.v2.finance.ocs import group_ocs

CASES = [{"opportunity_id": "c1", "title": "Balanza Ficticia", "org_name": "Instituto Ficticio", "closed_on": "2026-12-01"},
         {"opportunity_id": "c2", "title": "Sonicador Ficticio", "org_name": None, "closed_on": None}]


def _d(i, case, kind):
    return {"document_id": i, "opportunity_id": case, "kind": kind, "document_number": None, "original_filename": f"{i}.pdf", "attached_at": "2026-12-02"}


def test_each_case_keeps_its_order_and_gets_both_lists_even_when_empty() -> None:
    out = group_ocs(CASES, [_d("a", "c1", "purchase_order"), _d("b", "c1", "supplier_order"), _d("c", "other", "purchase_order")])
    assert [c["opportunity_id"] for c in out] == ["c1", "c2"]
    assert [d["document_id"] for d in out[0]["purchase_orders"]] == ["a"]
    assert [d["document_id"] for d in out[0]["supplier_orders"]] == ["b"]
    assert out[1]["purchase_orders"] == [] and out[1]["supplier_orders"] == []


# -- the 7-step pipeline (invented values) ---------------------------------------------------------------

from datetime import date  # noqa: E402

from origenlab_api.v2.finance.ocs import pipeline  # noqa: E402

OC = [{"attached_at": "2026-12-02 10:00:00+00"}]


def _order(**kw):
    return {"supplier_name": "Proveedor Ficticio", "currency": "CLP", "amount_original": 100000, "ordered_on": date(2026, 12, 2),
            "paid_on": None, "received_on": None, "expected_arrival_on": None, **kw}


def _inv(total=119000, paid=0, folio=7, issued=date(2026, 12, 10), paid_on=None):
    return {"total_amount": total, "paid": paid, "balance": total - paid, "folio": folio, "issued_on": issued, "paid_on": paid_on}


def _states(p):
    return [s["state"] for s in p["steps"]]


def test_a_sale_with_nothing_yet_starts_at_the_oc() -> None:
    p = pipeline([], [], [], [], 119000, 0)
    assert _states(p) == ["siguiente", "pendiente", "pendiente", "pendiente", "pendiente", "pendiente", "pendiente"]
    assert p["falta"] == {"step": "oc", "text": "Guardar la OC del cliente", "action": "attach_oc"}
    assert p["terminada"] is False


def test_supplier_order_registered_but_unpaid_points_at_the_transfer() -> None:
    p = pipeline(OC, [], [_order()], [], 119000, 0)
    assert _states(p)[:4] == ["hecho", "hecho", "siguiente", "pendiente"]
    assert p["falta"]["text"] == "Transferir $100.000 a Proveedor Ficticio" and p["falta"]["action"] == "go_hoy"
    assert p["steps"][1]["date"] == "2026-12-02"


def test_only_a_pdf_of_the_supplier_order_is_partial_and_keeps_the_next_step() -> None:
    p = pipeline(OC, [{"attached_at": "x"}], [], [], 119000, 0)
    assert p["steps"][1]["state"] == "parcial" and p["falta"]["step"] == "pedido" and p["falta"]["action"] is None


def test_some_orders_paid_and_arrived_are_partial_with_counts() -> None:
    orders = [_order(paid_on=date(2026, 12, 3), received_on=date(2026, 12, 9)), _order(paid_on=date(2026, 12, 4))]
    p = pipeline(OC, [], orders, [], 119000, 0)
    assert p["steps"][2]["state"] == "hecho" and p["steps"][2]["date"] == "2026-12-04"
    assert (p["steps"][3]["state"], p["steps"][3]["note"]) == ("parcial", "1 de 2 llegaron")
    assert p["falta"]["step"] == "llego"
    assert _states(p).count("siguiente") == 0


def test_pending_arrival_shows_the_expected_day() -> None:
    p = pipeline(OC, [], [_order(paid_on=date(2026, 12, 3), expected_arrival_on=date(2027, 1, 1))], [], 119000, 0)
    assert p["steps"][3]["state"] == "siguiente" and p["steps"][3]["note"] == "se espera ~1 ene"


def test_an_advance_invoice_is_partial_and_paid_advance_leaves_cobrado_partial() -> None:
    done = _order(paid_on=date(2026, 12, 3), received_on=date(2026, 12, 9))
    p = pipeline(OC, [], [done], [_inv(total=59500, paid=59500, paid_on=date(2026, 12, 12))], 119000, 59500)
    assert (p["steps"][4]["state"], p["steps"][5]["state"]) == ("parcial", "parcial")
    assert p["falta"] == {"step": "facturado", "text": "Facturar $59.500", "action": None}
    assert p["terminada"] is False


def test_invoiced_not_collected_says_which_invoice_to_collect() -> None:
    done = _order(paid_on=date(2026, 12, 3), received_on=date(2026, 12, 9))
    p = pipeline(OC, [], [done], [_inv(folio=12)], 119000, 0)
    assert _states(p)[4:] == ["hecho", "siguiente", "pendiente"]
    assert p["falta"]["text"] == "Cobrar $119.000 de la factura 12" and p["falta"]["action"] == "go_hoy"


def test_fully_collected_is_terminada_and_the_next_thing_is_to_share_it_out() -> None:
    done = _order(paid_on=date(2026, 12, 3), received_on=date(2026, 12, 9))
    args = (OC, [], [done], [_inv(paid=119000, paid_on=date(2026, 12, 20))], 119000, 119000)
    p = pipeline(*args)
    assert _states(p) == ["hecho"] * 6 + ["siguiente"] and p["terminada"] is True
    assert p["falta"] == {"step": "repartido", "text": "Marcar la venta repartida", "action": "mark_distributed"}
    # With an estimated cost the reparto would be a guess: the cost comes first, and there is no button.
    p = pipeline(*args, cost_real=False)
    assert (p["falta"]["step"], p["falta"]["action"]) == ("repartido", None) and "costo real" in p["falta"]["text"]
    # Marked «repartida»: the step is done on its day and nothing is left.
    p = pipeline(*args, distributed_on=date(2026, 12, 22))
    assert _states(p) == ["hecho"] * 7 and p["steps"][6]["date"] == "2026-12-22" and p["falta"] is None


def test_a_sale_not_collected_never_asks_for_the_reparto() -> None:
    done = _order(paid_on=date(2026, 12, 3), received_on=date(2026, 12, 9))
    p = pipeline(OC, [], [done], [_inv(folio=12)], 119000, 0)
    assert p["steps"][6]["state"] == "pendiente" and not p["steps"][6]["sin_dato"] and p["falta"]["step"] == "cobrado"


def test_with_no_known_sale_total_the_invoices_are_the_target() -> None:
    p = pipeline(OC, [], [], [_inv(paid=119000, paid_on=date(2026, 12, 20))], None, 119000)
    assert (p["steps"][4]["state"], p["steps"][5]["state"], p["terminada"]) == ("hecho", "hecho", True)


def test_unpaid_orders_of_two_suppliers_each_keep_their_own_supplier() -> None:
    orders = [_order(), _order(supplier_name="Otro Proveedor Ficticio", amount_original=200000)]
    p = pipeline(OC, [], orders, [], 119000, 0)
    assert p["falta"]["text"] == "Transferir $100.000 a Proveedor Ficticio + $200.000 a Otro Proveedor Ficticio"


# -- sales whose cost is SII purchase documents, with no supplier-order row (invented values) -------------------

BOUGHT = [{"kind": "compra", "issued_on": "2026-09-10"}, {"kind": "flete", "issued_on": "2026-09-05"}]


def test_an_allocation_only_sale_that_is_fully_collected_is_terminada_and_only_the_reparto_is_left() -> None:
    p = pipeline(OC, [], [], [_inv(paid=119000, paid_on=date(2026, 10, 20))], 119000, 119000, BOUGHT)
    assert p["steps"][1]["state"] == "hecho" and (p["steps"][1]["note"], p["steps"][1]["date"]) == ("compra en el SII", "2026-09-05")
    assert (p["steps"][2]["state"], p["steps"][2]["note"], p["steps"][2]["sin_dato"]) == ("pendiente", "sin dato", True)
    assert (p["steps"][3]["state"], p["steps"][3]["note"]) == ("hecho", "entregado: ya se facturó completo")
    assert p["terminada"] is True and p["falta"]["step"] == "repartido"


def test_an_allocation_only_sale_invoiced_and_unpaid_says_to_collect_and_skips_sin_dato() -> None:
    p = pipeline(OC, [], [], [_inv(folio=31)], 119000, 0, BOUGHT)
    assert p["falta"] == {"step": "cobrado", "text": "Cobrar $119.000 de la factura 31", "action": "go_hoy"}
    assert p["steps"][2]["state"] == "pendiente" and p["steps"][2]["sin_dato"] is True  # never `siguiente`
    assert [s["state"] for s in p["steps"]].count("siguiente") == 1 and p["steps"][5]["state"] == "siguiente"


def test_not_fully_invoiced_without_orders_leaves_arrival_sin_dato_and_the_next_step_is_the_invoice() -> None:
    p = pipeline(OC, [], [], [_inv(total=59500, paid=59500, paid_on=date(2026, 10, 1))], 119000, 59500, BOUGHT)
    assert (p["steps"][3]["state"], p["steps"][3]["note"]) == ("pendiente", "sin dato")
    assert p["falta"]["step"] == "facturado"


def test_a_sale_with_an_order_row_keeps_the_strict_rules_even_with_purchase_documents() -> None:
    p = pipeline(OC, [], [_order()], [_inv()], 119000, 0, BOUGHT)
    assert p["steps"][1]["note"] == "Pedido a Proveedor Ficticio"
    assert (p["steps"][2]["state"], p["steps"][2]["sin_dato"]) == ("siguiente", False)
    assert (p["steps"][3]["state"], p["steps"][3]["note"]) == ("pendiente", "")  # not inferred: an order row says it has not arrived
    assert p["falta"]["step"] == "pagado" and p["falta"]["action"] == "go_hoy"


def test_with_no_known_sale_total_a_sale_is_terminada_only_when_every_factura_is_collected_and_one_exists() -> None:
    paid = _inv(paid=119000, paid_on=date(2026, 12, 20))
    assert pipeline(OC, [], [], [], None, 0)["terminada"] is False  # no factura at all
    unpaid = {**_inv(paid=0), "total_amount": 119000}
    assert pipeline(OC, [], [], [paid, unpaid], None, 119000)["terminada"] is False  # one factura is still owed
    assert pipeline(OC, [], [], [paid], None, 119000)["terminada"] is True


def test_a_sale_the_factor_has_settled_is_collected_and_terminada_the_discount_never_arrives() -> None:
    done = _order(paid_on=date(2026, 12, 3), received_on=date(2026, 12, 9))
    inv = {**_inv(paid=115000, paid_on=date(2026, 12, 20)), "balance": 0}  # ceded: the factor paid 115.000 and kept 4.000
    p = pipeline(OC, [], [done], [inv], 119000, 115000, factoring=4000)
    assert _states(p) == ["hecho"] * 6 + ["siguiente"] and p["terminada"] is True
    assert p["falta"] == {"step": "repartido", "text": "Marcar la venta repartida", "action": "mark_distributed"}
    # The same money with no factoring discount is a sale still owed 4.000.
    assert pipeline(OC, [], [done], [_inv(paid=115000)], 119000, 115000)["steps"][5]["state"] == "parcial"


def test_a_ceded_sale_waiting_for_the_factor_says_register_the_settlement_never_collect_the_sale() -> None:
    from datetime import date

    from origenlab_api.v2.finance.ocs import pipeline

    inv = {"folio": 9201, "issued_on": date(2026, 11, 5), "total_amount": 1_190, "paid_on": None, "paid": 0, "balance": 0, "cedido_sin_liquidar": 1_190}
    out = pipeline([{"attached_at": date(2026, 11, 2)}], [], [], [inv], 1_190, 0, [{"issued_on": date(2026, 11, 3)}])
    assert out["falta"]["step"] == "cobrado" and "liquidación" in out["falta"]["text"] and "9201" in out["falta"]["text"]
    assert out["falta"]["text"] != "Cobrar la venta"
