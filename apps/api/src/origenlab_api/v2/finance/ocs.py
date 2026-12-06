"""«OCs»: each won case with the client's purchase order and our supplier orders attached to it.

`group_ocs` is the pure rule; `read_ocs` loads the won cases and the live `crm.opportunity_document`
rows of kind `purchase_order` / `supplier_order`. The files are opened through the case-document URL route.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.finance.venta import _rows

_CASES_SQL = """
select o.id::text as opportunity_id, o.title, org.name as org_name,
       (o.closed_at at time zone 'America/Santiago')::date as closed_on
  from crm.opportunity o
  left join crm.organization org on org.id = o.organization_id
 where o.stage = 'won'
 order by o.closed_at desc nulls last, o.id
"""
_DOCS_SQL = """
select d.id::text as document_id, d.opportunity_id::text as opportunity_id, d.kind, d.document_number,
       d.original_filename, d.attached_at::text as attached_at
  from crm.opportunity_document d
 where d.removed_at is null and d.kind in ('purchase_order', 'supplier_order')
 order by d.attached_at, d.id
"""


def group_ocs(cases: list[dict[str, Any]], docs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cases (already newest first) + documents -> one item per case with `purchase_orders` and `supplier_orders`."""
    by_case: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for d in docs:
        slot = "purchase_orders" if d["kind"] == "purchase_order" else "supplier_orders"
        by_case.setdefault(d["opportunity_id"], {"purchase_orders": [], "supplier_orders": []})[slot].append(d)
    empty: dict[str, list[dict[str, Any]]] = {"purchase_orders": [], "supplier_orders": []}
    return [{**c, **by_case.get(c["opportunity_id"], empty)} for c in cases]


def read_ocs(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/ocs`: every won case, newest first."""
    with repo._read() as cur:
        cur.execute(_CASES_SQL)
        cases = _rows(cur)
        cur.execute(_DOCS_SQL)
        docs = _rows(cur)
    for c in cases:
        c["closed_on"] = c["closed_on"].isoformat() if c["closed_on"] else None
    return {"items": group_ocs(cases, docs)}
