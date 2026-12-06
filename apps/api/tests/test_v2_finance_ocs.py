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
