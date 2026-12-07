"""«Quién hace qué» grouping (`v2/finance/quien.py`). Invented data."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.quien import quien_hace_que

TODAY = date(2026, 12, 6)
CAP = {"amount": 500_000, "needed_by": "2026-12-08", "low_on": "2026-12-08", "recovers_on": "2027-01-15"}


def _mv(when, amount, direction="entra", kind="factura", case_id="c1", overdue=False, estimated=False):
    return {"date": when, "amount_clp": amount, "direction": direction, "kind": kind, "label": f"mov {when}",
            "case_id": case_id, "estimated": estimated, "overdue": overdue}


def test_transfers_are_sorted_overdue_first_totalled_and_name_the_case() -> None:
    orders = [
        {"supplier_name": "Proveedor Ficticio", "ordered_on": date(2026, 12, 10), "amount_clp": 300_000, "case_id": "c1",
         "title": "Balanza", "org_name": "Instituto Ficticio"},
        {"supplier_name": "Otro Proveedor Ficticio", "ordered_on": date(2026, 12, 1), "amount_clp": 100_000, "case_id": None,
         "title": None, "org_name": None},
    ]
    out = quien_hace_que(TODAY, orders, [], [], CAP)["sebastian"]
    assert [i["label"] for i in out["transferir"]] == ["Otro Proveedor Ficticio", "Proveedor Ficticio"]
    assert out["transferir"][0]["overdue"] and out["transferir"][0]["detail"] == "sin caso"
    assert out["transferir"][1]["detail"] == "Instituto Ficticio · Balanza"
    assert (out["transferir_total"], out["transferir_desde"]) == (400_000, "2026-12-01")
    assert out["capital"] == CAP


def test_te_vuelve_lists_only_cobros_of_cases_with_unpaid_orders() -> None:
    orders = [{"supplier_name": "P", "ordered_on": TODAY, "amount_clp": 1, "case_id": "c1", "title": "t", "org_name": None}]
    moves = [_mv("2026-12-20", 900, case_id="c1"), _mv("2026-12-21", 800, case_id="c9"), _mv("2026-12-22", 5, "sale", case_id="c1")]
    assert [i["amount_clp"] for i in quien_hace_que(TODAY, orders, moves, [], CAP)["sebastian"]["te_vuelve"]] == [900]


def test_tatiana_gets_facturas_to_emit_overdue_giros_plus_the_next_one_and_overdue_cobros() -> None:
    won = [{"case_id": "c2", "title": "Sonicador", "org_name": None, "won_on": date(2026, 11, 1), "amount": 1_190_000,
            "expected_delivery_on": None}]
    moves = [
        _mv("2026-11-20", 50, "sale", "iva", None, overdue=True),
        _mv("2026-12-20", 70, "sale", "iva", None, estimated=True),
        _mv("2027-01-20", 90, "sale", "iva", None, estimated=True),
        _mv("2026-11-30", 400, case_id="c3", overdue=True),
        _mv("2026-12-30", 300, case_id="c4"),
    ]
    out = quien_hace_que(TODAY, [], moves, won, CAP)["tatiana"]
    assert [(i["date"], i["estimated"]) for i in out["emitir_factura"]] == [("2026-12-01", True)]
    assert out["emitir_factura"][0]["overdue"]
    assert [i["amount_clp"] for i in out["iva"]] == [50, 70]
    assert [i["amount_clp"] for i in out["cobrar"]] == [400]


def test_real_giros_are_all_listed_with_their_folio_next_to_the_overdue_and_next_estimates() -> None:
    moves = [
        {**_mv("2026-11-20", 123_456, "sale", "iva", None, overdue=True), "folio": 900301},
        {**_mv("2026-12-20", 80_000, "sale", "iva", None), "folio": 900302},
        _mv("2027-01-20", 70, "sale", "iva", None, estimated=True),
        _mv("2027-02-20", 90, "sale", "iva", None, estimated=True),
    ]
    out = quien_hace_que(TODAY, [], moves, [], CAP)["tatiana"]["iva"]
    assert [(i["amount_clp"], i["overdue"], i["detail"]) for i in out] == [
        (123_456, True, "giro del SII · folio 900301"), (80_000, False, "giro del SII · folio 900302"), (70, False, None)]


def test_empty_inputs_give_empty_lists() -> None:
    out = quien_hace_que(TODAY, [], [], [], {"amount": 0, "needed_by": None, "low_on": None, "recovers_on": None})
    assert out["sebastian"]["transferir_total"] == 0 and out["sebastian"]["transferir_desde"] is None
    assert out["tatiana"] == {"emitir_factura": [], "iva": [], "cobrar": []}
