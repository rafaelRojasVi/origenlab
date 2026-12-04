"""«Importaciones»: envío grouping and the estimated-vs-real comparison (`v2/finance/importaciones.py`). Invented data."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.importaciones import build_envios, compare, group_envios


def _d(i, classification, issued_on, net, vat=0, doc_type=33):
    return {"document_id": i, "doc_type": doc_type, "supplier_name": f"Proveedor {i}", "folio": int(i[1:]) + 1000,
            "classification": classification, "issued_on": issued_on, "net_amount": net, "vat_recoverable": vat,
            "total_amount": net + vat}


DIN = _d("d1", "importacion", date(2026, 10, 20), 4_000_000, 760_000, 914)


def test_freight_from_ten_days_before_to_twenty_after_the_din_joins_it() -> None:
    docs = [DIN, _d("f1", "flete", date(2026, 10, 10), 10), _d("f2", "flete", date(2026, 11, 9), 20),
            _d("f3", "flete", date(2026, 10, 9), 30), _d("f4", "flete", date(2026, 11, 10), 40)]
    groups = {g[0]["document_id"]: [d["document_id"] for d in g] for g in group_envios(docs)}
    assert groups["d1"] == ["d1", "f1", "f2"]          # -10 and +20 days are in
    assert groups["f3"] == ["f3"] and groups["f4"] == ["f4"]  # -11 and +21 are loose groups of their own


def test_freight_goes_to_the_nearest_din() -> None:
    other = _d("d2", "importacion", date(2026, 11, 5), 1_000_000, 190_000, 914)
    groups = {g[0]["document_id"]: [d["document_id"] for d in g] for g in group_envios([DIN, other, _d("f1", "flete", date(2026, 11, 1), 5)])}
    assert groups["d2"] == ["d2", "f1"] and groups["d1"] == ["d1"]


def test_an_envio_reports_goods_landing_percent_cases_and_the_estimate_gap() -> None:
    docs = [DIN, _d("f1", "flete", date(2026, 10, 22), 600_000, 114_000), _d("f2", "flete", date(2026, 10, 25), 400_000, 76_000),
            _d("m1", "mercaderia", date(2026, 9, 1), 50_000, 9_500)]
    alloc = [{"allocation_id": "a1", "purchase_document_id": "f1", "opportunity_id": "c1", "share": 0.5},
             {"allocation_id": "a2", "purchase_document_id": "f1", "opportunity_id": "c2", "share": 0.5}]
    cases = {"c1": {"title": "Balanza A", "stage": "won", "sale_net": 3_000_000, "import_costs": 300_000},
             "c2": {"title": "Balanza B", "stage": "negotiating", "sale_net": 1_000_000, "import_costs": 200_000}}
    envios = {e["id"]: e for e in build_envios(docs, alloc, cases)}
    e = envios["d1"]
    assert (e["goods"], e["landing"], e["landing_pct"], e["kind"]) == (4_000_000, 1_000_000, 25.0, "envio")
    assert [c["title"] for c in e["cases"]] == ["Balanza A", "Balanza B"]
    assert e["comparison"] == {"estimated": 500_000, "real": 1_000_000, "difference": 500_000, "difference_pct": 100.0}
    assert [d["assigned_share"] for d in e["documents"]] == [0.0, 1.0, 0.0] and e["unassigned"] == 2
    assert envios["m1"]["kind"] == "mercaderia" and envios["m1"]["comparison"] is None


def test_the_comparison_needs_an_estimate_on_every_case() -> None:
    assert compare(None, 100)["difference"] is None
    assert compare(400, 100) == {"estimated": 400, "real": 100, "difference": -300, "difference_pct": -75.0}
    docs = [DIN, _d("f1", "flete", date(2026, 10, 22), 600_000)]
    alloc = [{"allocation_id": "a1", "purchase_document_id": "f1", "opportunity_id": "c1", "share": 1}]
    e = build_envios(docs, alloc, {"c1": {"title": "X", "stage": "won", "sale_net": 1, "import_costs": None}})[0]
    assert e["comparison"]["estimated"] is None and e["estimate_missing"] == 1
