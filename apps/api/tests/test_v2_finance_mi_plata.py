"""«Mi plata»: the pure assembly `mi_plata` (`v2/finance/mi_plata.py`). Fictitious names and amounts only.

The estimate of what is still owed to Sebastián is the one `reparto()` rule's figure, never a second formula here.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal

from origenlab_api.v2.finance.mi_plata import mi_plata

TODAY = date(2026, 11, 20)
OP1, OP2 = {"id": "o1", "name": "Operadora Uno"}, {"id": "o2", "name": "Operador Dos"}


def _t(tid, partner="partner_b", direction="in", amount=100_000, paid_to="empresa", confirmed=False, removed=False, day=10):
    return {"id": tid, "partner": partner, "direction": direction, "transferred_on": date(2026, 11, day), "amount_clp": amount,
            "paid_to": paid_to, "notes": None, "before_start": False, "version": 1, "registered_by_id": "o1", "registered_by_name": "Operadora Uno",
            "confirmed_at": datetime(2026, 11, day, 12, tzinfo=timezone.utc) if confirmed else None,
            "confirmed_by_id": "o2" if confirmed else None, "confirmed_by_name": "Operador Dos" if confirmed else None,
            "removed_at": datetime(2026, 11, day, 13, tzinfo=timezone.utc) if removed else None,
            "removed_by_name": "Operador Dos" if removed else None, "remove_reason": "duplicada" if removed else None}


def _a(aid, tid, amount, kind, target_id=None, label="", case_id=None, case_title=None):
    return {"id": aid, "transfer_id": tid, "amount_clp": amount, "target_kind": kind, "target_id": target_id, "label": label,
            "case_id": case_id, "case_title": case_title, "note": None}


# What reparto() answers over everything collected so far (fed by hand: its own tests prove the rule).
REPARTO = {"entro": 595_000, "capital": 297_500, "reserva": 1_250, "ganancia": 248_750, "gastos": 20_000, "a_repartir": 228_750,
           "sebastian": {"capital": 297_500, "mitad": 114_375, "reembolso": 5_000, "total": 416_875}, "sebastian_antes": 422_500,
           "tatiana": {"mitad": 114_375, "reembolso": 0, "total": 114_375}, "split_pct": 0.5, "warnings": ["«Balanza»: costo estimado, no real"],
           "sin_ficha": [], "ventas": [{"case_id": "c1", "title": "Balanza", "org_name": "Instituto Ficticio", "cost_kind": "real",
                                        "entro": 595_000, "ganancia": 248_750, "capital": 297_500, "sebastian": 421_875, "compra_clp": 595_000}]}


def _read(transfers, allocations, documents=(), reparto=REPARTO, shares=()):
    return mi_plata(list(transfers), list(allocations), list(documents), reparto, TODAY, list(shares))


def test_the_four_figures_entregado_is_separado_plus_por_separar_and_te_volvio_counts_only_payments_to_the_partner() -> None:
    transfers = [_t("e1", confirmed=True), _t("e2", amount=50_000, paid_to="proveedor", confirmed=True), _t("e3", amount=20_000),
                 _t("p1", direction="out", amount=60_000), _t("r1", partner="partner_a", direction="out", amount=25_000),
                 _t("x", amount=999_999, removed=True)]
    allocations = [_a("a1", "e1", 40_000, "expense", "ex1", "servidores"),
                   _a("a2", "e1", 30_000, "supplier_order", "so1", "Proveedor Uno", "c1", "Balanza")]
    out = _read(transfers, allocations)
    assert out["figures"] == {"entregado": 150_000, "separado": 120_000, "por_separar": 30_000, "te_volvio": 60_000}  # e3 (20.000) is only «por confirmar»
    assert out["figures"]["entregado"] == out["figures"]["separado"] + out["figures"]["por_separar"]
    assert out["por_confirmar"] == {"entregas": {"count": 1, "clp": 20_000}, "pagos": {"count": 1, "clp": 60_000}}
    kinds = {t["id"]: t["kind"] for t in out["transfers"]}
    assert kinds == {"e1": "entrega", "e2": "entrega", "e3": "entrega", "p1": "te_volvio", "r1": "retiro", "x": "entrega"}
    removed = next(t for t in out["transfers"] if t["id"] == "x")
    assert removed["removed"]["reason"] == "duplicada" and removed["status"] == "quitada"


def test_an_entrega_lists_its_allocations_confirmation_and_what_is_left_to_separate() -> None:
    doc = {"id": "d1", "subject_kind": "partner_transfer", "subject_id": "e1", "kind": "comprobante", "original_filename": "c.pdf",
           "content_type": "application/pdf", "byte_size": 10, "attached_at": datetime(2026, 11, 10, tzinfo=timezone.utc), "attached_by_name": "Operadora Uno"}
    out = _read([_t("e1", confirmed=True)], [_a("a1", "e1", 40_000, "expense", "ex1", "servidores")], [doc])
    [e] = out["transfers"]
    assert (e["status"], e["confirmed"]["by"]["name"], e["registered_by"]["id"]) == ("confirmada", "Operador Dos", "o1")
    assert (e["allocated_clp"], e["por_separar_clp"]) == (40_000, 60_000)
    assert e["allocations"][0]["target"] == {"kind": "expense", "id": "ex1", "label": "servidores"}
    assert [d["id"] for d in e["documents"]] == ["d1"] and e["date"] == "2026-11-10" and e["partner"] == "sebastian"


def test_what_is_still_owed_comes_from_reparto_before_and_after_expenses_and_is_marked_an_estimate() -> None:
    out = _read([_t("p1", direction="out", amount=100_000)], [])
    f = out["falta_entregar"]
    assert (f["cobrado_clp"], f["antes_de_gastos_y_ppm"], f["despues_de_gastos"], f["te_volvio"]) == (595_000, 422_500, 416_875, 100_000)
    assert (f["falta_antes"], f["falta_despues"], f["estimado"]) == (322_500, 316_875, True)
    assert f["warnings"] == ["«Balanza»: costo estimado, no real"]


def test_tatiana_corresponde_retiro_and_queda_count_transfers_out_and_retiro_allocations() -> None:
    transfers = [_t("e1", amount=100_000, confirmed=True), _t("r1", partner="partner_a", direction="out", amount=25_000)]
    out = _read(transfers, [_a("a1", "e1", 10_000, "retiro")])
    assert out["tatiana"] == {"corresponde": 114_375, "retiros": 35_000, "queda": 79_375}


def test_money_of_sebastian_paying_a_company_expense_is_an_alert_and_a_case_collects_what_it_spent_and_returned() -> None:
    allocations = [_a("a1", "e1", 40_000, "expense", "ex1", "servidores"),
                   _a("a2", "e1", 30_000, "supplier_order", "so1", "Proveedor Uno", "c1", "Balanza"),
                   _a("a3", "e1", 5_000, "case", "c2", "Balanza", "c2", "Otro caso")]
    out = _read([_t("e1", confirmed=True)], allocations)
    assert [(a["kind"], a["allocation_id"], a["amount_clp"]) for a in out["alerts"]] == [("seba_en_gasto_empresa", "a1", 40_000)]
    por_caso = {c["case_id"]: c for c in out["por_caso"]}
    assert por_caso["c1"]["gastado_clp"] == 30_000 and por_caso["c1"]["devuelto_estimado_clp"] == 421_875
    assert por_caso["c2"]["gastado_clp"] == 5_000 and por_caso["c2"]["devuelto_estimado_clp"] == 0


def test_money_split_to_a_purchase_document_counts_as_spent_on_the_cases_it_is_allocated_to() -> None:
    # The document itself carries no case (its `opportunity_id` is null): the case comes through `purchase_allocation`.
    one = [_a("a1", "e1", 500_000, "purchase_document", "d1", "Proveedor Uno · folio 10", None, None)]
    out = _read([_t("e1", amount=900_000, confirmed=True)], one, shares=[{"document_id": "d1", "case_id": "c2", "case_title": "Estufa", "share": Decimal(1),
                                                         "share_before": Decimal(0)}])
    assert {c["case_id"]: c["gastado_clp"] for c in out["por_caso"]}["c2"] == 500_000
    shared = _read([_t("e1", amount=900_000, confirmed=True)], one, shares=[
        {"document_id": "d1", "case_id": "c1", "case_title": "Balanza", "share": Decimal("0.3333"), "share_before": Decimal(0)},
        {"document_id": "d1", "case_id": "c2", "case_title": "Estufa", "share": Decimal("0.6667"), "share_before": Decimal("0.3333")}])
    by = {c["case_id"]: c["gastado_clp"] for c in shared["por_caso"]}
    assert by["c1"] + by["c2"] == 500_000 and by["c1"] == 166_650


def test_the_advance_a_client_paid_is_collected_money_and_a_case_with_only_an_advance_is_listed() -> None:
    adv = {**REPARTO, "entro": 595_000 + 200_000, "ventas": [*REPARTO["ventas"], {"case_id": "c3", "title": "Anticipo solo", "org_name": None,
                                                                                "cost_kind": "estimado", "entro": 200_000, "ganancia": 0, "capital": 0, "sebastian": 0}]}
    out = _read([], [], reparto=adv)
    assert out["falta_entregar"]["cobrado_clp"] == 795_000
    assert {c["case_id"]: c["cobrado_clp"] for c in out["por_caso"]} == {"c1": 595_000, "c3": 200_000}


def test_a_case_with_only_an_advance_and_no_computable_cost_still_shows_in_por_caso() -> None:
    adv = {"folio": "anticipo", "case_id": "c9", "paid_on": "2026-11-20", "amount": 700_000, "reason": "sin costo", "title": "Estufa", "org_name": "Instituto Ficticio"}
    out = _read([], [], reparto={**REPARTO, "sin_ficha": [adv]})
    assert {c["case_id"]: (c["title"], c["org_name"], c["cobrado_clp"]) for c in out["por_caso"]}["c9"] == ("Estufa", "Instituto Ficticio", 700_000)


def test_an_unconfirmed_entrega_is_only_in_por_confirmar_never_also_in_the_figures() -> None:
    out = _read([_t("e1", amount=250_000)], [])
    assert out["figures"] == {"entregado": 0, "separado": 0, "por_separar": 0, "te_volvio": 0}
    assert out["por_confirmar"]["entregas"] == {"count": 1, "clp": 250_000}


def test_a_case_shows_its_purchase_cost_and_a_company_expense_paid_by_sebastian_is_an_alert() -> None:
    out = _read([], [], reparto=REPARTO)
    assert {c["case_id"]: c["compra_clp"] for c in out["por_caso"]}["c1"] == 595_000
    out = mi_plata([], [], [], REPARTO, TODAY, [], [{"id": "x1", "label": "arriendo", "amount_clp": 875_000}])
    assert out["alerts"] == [{"kind": "seba_pago_gasto_empresa", "expense_id": "x1", "amount_clp": 875_000, "label": "arriendo"}]


def test_the_how_it_is_calculated_steps_add_up_to_his_total_halving_included() -> None:
    steps = _read([], [])["falta_entregar"]["steps"]
    assert [x["key"] for x in steps] == ["capital", "ganancia", "gastos", "a_repartir", "mitad", "reembolso", "total"]
    by = {x["key"]: x["amount_clp"] for x in steps}
    assert by["a_repartir"] == by["ganancia"] - by["gastos"] and by["capital"] + by["mitad"] + by["reembolso"] == by["total"] == 416_875
    assert by["mitad"] == round(by["a_repartir"] * 0.5)


def _row(case, estado, total, seba=0, tat=0):
    return {"kind": "caso", "descuento": False, "nota_credito": False, "case": {"id": case}, "estado": estado, "total": total,
            "paid": {"sebastian": seba, "tatiana": tat, "sin_dato": total - seba - tat}}


def test_capital_is_split_into_what_is_proved_his_tatianas_unproved_and_estimated_and_the_four_add_up_to_it() -> None:
    # One sale, half collected: cost 1.000.000 = 200.000 estimated + 300.000 Tatiana paid + 100.000 his entrega + 400.000 nobody proves
    rep = {**REPARTO, "capital": 500_000, "sebastian_antes": 700_000, "sebastian": {**REPARTO["sebastian"], "capital": 500_000, "total": 619_375},
           "ventas": [{**REPARTO["ventas"][0], "capital": 500_000, "compra_clp": 1_000_000, "estimado_clp": 200_000}]}
    rows = [_row("c1", "pagado", 300_000, tat=300_000), _row("c1", "sin_fecha_de_pago", 100_000, seba=100_000), _row("c1", "sin_fecha_de_pago", 400_000)]
    f = mi_plata([], [], [], rep, TODAY, [], None, rows)["falta_entregar"]
    assert (f["capital_estimado"], f["capital_probado"], f["capital_de_tatiana"], f["capital_sin_respaldo"]) == (100_000, 50_000, 150_000, 200_000)
    assert f["capital_estimado"] + f["capital_probado"] + f["capital_de_tatiana"] + f["capital_sin_respaldo"] == f["capital"] == 500_000
    assert f["si_todo_fuera_suyo"]["despues_de_gastos"] == f["despues_de_gastos"] == 619_375
    assert f["probado"]["capital"] == 50_000 and f["probado"]["despues_de_gastos"] == 50_000 + 114_375 + 5_000
    assert [s["key"] for s in f["probado"]["steps"]] == [s["key"] for s in f["steps"]] and "Tatiana" in f["aviso_capital"]
    assert f["probado"]["falta_despues"] == f["probado"]["despues_de_gastos"] - f["te_volvio"]


def test_a_row_that_overshoots_the_cost_never_makes_the_parts_exceed_the_capital() -> None:
    rows = [_row("c1", "pagado", 900_000, seba=900_000), _row("c1", "pagado", 900_000, tat=900_000)]
    f = mi_plata([], [], [], REPARTO, TODAY, [], None, rows)["falta_entregar"]
    assert (f["capital_probado"], f["capital_de_tatiana"], f["capital_sin_respaldo"], f["capital_estimado"]) == (297_500, 0, 0, 0)
