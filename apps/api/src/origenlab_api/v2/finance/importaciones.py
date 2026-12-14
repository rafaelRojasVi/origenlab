"""«Importaciones»: the Chilean costs of each shipment, who they were assigned to, and how wrong the quotes were.

`group_envios` and `compare` are the pure rules (no database, no clock); `read_importaciones` loads
`crm.purchase_document` of the last 12 months (classification importacion / flete / mercaderia), their live
`crm.purchase_allocation` rows and the quotes' estimated import costs of the cases they were assigned to.

An «envío» is one customs declaration (DIN, classification `importacion`) plus the freight documents (`flete`:
DHL, customs agency, airport) dated from 10 days before to 20 days after it. Goods = the DIN's neto (its
customs value); landing = the sum of the freight netos; landing % = landing / goods.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from origenlab_api.v2.finance._util import _rows
from origenlab_api.v2.finance.venta import _LINES_SQL
from origenlab_api.v2.finance.won_amount import estimate_factor
from origenlab_api.v2.quotes.economics import frozen_economics
from origenlab_api.v2.quotes.inputs import PARAMETERS_SQL, parameters_from

MONTHS = 12
# shortcut: a freight document joins the nearest DIN within -10 / +20 days; a freight with no DIN in that window
# is a group of its own (several loose documents of one trip stay separate); mercadería is one group per
# document. Upgrade when real shipments need a manual «mover a otro envío».
DIN_BEFORE_DAYS, DIN_AFTER_DAYS = 10, 20


def group_envios(docs: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Documents (`issued_on` a date, `classification`, `doc_type`) -> groups, the DIN first in each, newest group first."""
    dins = sorted((d for d in docs if d["classification"] == "importacion"), key=lambda d: d["issued_on"])
    groups: dict[str, list[dict[str, Any]]] = {d["document_id"]: [d] for d in dins}
    loose: list[list[dict[str, Any]]] = []
    for f in sorted((d for d in docs if d["classification"] == "flete"), key=lambda d: d["issued_on"]):
        near = [d for d in dins if -DIN_BEFORE_DAYS <= (f["issued_on"] - d["issued_on"]).days <= DIN_AFTER_DAYS]
        if near:
            best = min(near, key=lambda d: (abs((f["issued_on"] - d["issued_on"]).days), d["issued_on"]))
            groups[best["document_id"]].append(f)
        else:
            loose.append([f])
    loose += [[d] for d in docs if d["classification"] == "mercaderia"]
    out = [*groups.values(), *loose]
    return sorted(out, key=lambda g: g[0]["issued_on"], reverse=True)


def compare(estimated: int | None, real: int) -> dict[str, Any]:
    """«estimado $E · real $R · diferencia $D (X %)»: D = R − E, X = D / E; None without an estimate."""
    if estimated is None:
        return {"estimated": None, "real": real, "difference": None, "difference_pct": None}
    diff = real - estimated
    return {"estimated": estimated, "real": real, "difference": diff,
            "difference_pct": round(diff * 100 / estimated, 1) if estimated else None}


def build_envios(docs: list[dict[str, Any]], allocations: list[dict[str, Any]],
                 cases: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """The envíos from plain rows. `cases[id]` = {title, stage, sale_net, import_costs (int | None)}."""
    by_doc: dict[str, list[dict[str, Any]]] = {}
    for a in allocations:
        by_doc.setdefault(a["purchase_document_id"], []).append(a)
    out = []
    for group in group_envios(docs):
        din = next((d for d in group if d["classification"] == "importacion"), None)
        fletes = [d for d in group if d["classification"] == "flete"]
        kind = "envio" if din else "flete_suelto" if fletes else "mercaderia"
        documents, ids = [], {}
        for d in group:
            alloc = by_doc.get(d["document_id"], [])
            documents.append({**{k: d[k] for k in ("document_id", "doc_type", "supplier_name", "folio", "classification",
                                                   "net_amount", "vat_recoverable", "total_amount")},
                              "issued_on": d["issued_on"].isoformat(),
                              "allocations": [{"allocation_id": a["allocation_id"], "opportunity_id": a["opportunity_id"],
                                               "title": cases.get(a["opportunity_id"], {}).get("title"),
                                               "share": float(a["share"])} for a in alloc],
                              "assigned_share": float(sum((Decimal(str(a["share"])) for a in alloc), Decimal(0)))})
            for a in alloc:
                ids[a["opportunity_id"]] = None
        goods = int(din["net_amount"]) if din else int(group[0]["net_amount"]) if kind == "mercaderia" else None
        landing = sum(int(d["net_amount"]) for d in fletes)
        case_rows = [{"opportunity_id": c, "title": cases[c]["title"], "stage": cases[c]["stage"],
                      "sale_net": cases[c]["sale_net"]} for c in ids if c in cases]
        known = [cases[c]["import_costs"] for c in ids if c in cases and cases[c]["import_costs"] is not None]
        missing = len(case_rows) - len(known)
        out.append({
            "id": group[0]["document_id"], "kind": kind, "date": group[0]["issued_on"].isoformat(),
            "goods": goods, "landing": landing,
            "landing_pct": round(landing * 100 / goods, 1) if kind == "envio" and goods else None,
            "documents": documents, "cases": case_rows,
            "unassigned": sum(1 for d in documents if d["assigned_share"] <= 0),
            "estimate_missing": missing,
            "comparison": compare(sum(known) if known and not missing else None, landing) if kind != "mercaderia" and case_rows else None,
        })
    return out


_DOCS_SQL = """
select id::text as document_id, doc_type, supplier_name, folio, issued_on, classification, net_amount,
       vat_recoverable, total_amount
  from crm.purchase_document
 where classification in ('importacion', 'flete', 'mercaderia') and issued_on >= %(since)s
 order by issued_on, folio
"""
# Documents the supplier-name heuristic called «gasto»: listed so a goods supplier it missed can be reclassified.
_GASTOS_SQL = """
select id::text as document_id, supplier_name, folio, issued_on, net_amount, total_amount
  from crm.purchase_document
 where classification = 'gasto' and doc_type <> 61 and issued_on >= %(since)s
 order by issued_on desc, folio limit 200
"""
_ALLOC_SQL = """
select a.id::text as allocation_id, a.purchase_document_id::text, a.opportunity_id::text, a.share
  from crm.purchase_allocation a join crm.purchase_document d on d.id = a.purchase_document_id
 where a.removed_at is null and d.issued_on >= %(since)s
"""
_CASES_SQL = """
select o.id::text as id, o.title, o.stage, o.won_quote_id::text as quote_id,
       qr.id::text as revision_id, qr.quote_currency, qr.tax_rate, qr.tax_base, qr.expense_allocation_mode,
       o.won_net_override
  from crm.opportunity o
  left join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
 where o.id::text = any(%(ids)s)
"""


def read_importaciones(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/importaciones`: the envíos of the last 12 months, newest first."""
    with repo._read() as cur:
        today = repo._today(cur)
        since = date(today.year - 1, today.month, 1)
        p = {"since": since}
        cur.execute(_DOCS_SQL, p)
        docs = _rows(cur)
        cur.execute(_ALLOC_SQL, p)
        allocations = _rows(cur)
        cur.execute(_GASTOS_SQL, p)
        gastos = _rows(cur)
        cases: dict[str, dict[str, Any]] = {}
        ids = sorted({a["opportunity_id"] for a in allocations})
        if ids:
            cur.execute(_CASES_SQL, {"ids": ids})
            rows = _rows(cur)
            rev_ids = [r["revision_id"] for r in rows if r["revision_id"]]
            cur.execute(_LINES_SQL, {"ids": rev_ids})
            lines: dict[str, list[dict[str, Any]]] = {}
            for r in _rows(cur):
                lines.setdefault(str(r["quote_revision_id"]), []).append(r)
            cur.execute(PARAMETERS_SQL)
            params = parameters_from(cur.fetchall())
            for r in rows:
                sale_net = import_costs = None
                override = int(r["won_net_override"]) if r["won_net_override"] else None
                if r["quote_currency"] == "CLP":
                    e = None
                    if r["tax_rate"] is not None and r["expense_allocation_mode"] is not None:
                        e = frozen_economics(r, lines.get(r["revision_id"], []), params)
                    if e is not None and e["sale_net_clp"] > 0:
                        # The quote's import-cost estimate is per the quoted quantity: scaled to the OC (`won_amount.py`).
                        k = estimate_factor(override, r["tax_base"])
                        sale_net, import_costs = int(e["sale_net_clp"]), int(e["import_costs_clp"] * k)
                    elif r["tax_base"] is not None:
                        sale_net = int(r["tax_base"])
                if override:
                    sale_net = override
                cases[r["id"]] = {"title": r["title"], "stage": r["stage"], "sale_net": sale_net, "import_costs": import_costs}
    envios = build_envios(docs, allocations, cases)
    return {"today": today.isoformat(), "since": since.isoformat(), "envios": envios, "gasto_documents": gastos,
            "unassigned_documents": sum(e["unassigned"] for e in envios)}
