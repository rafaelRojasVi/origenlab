"""«Facturas › De venta»: the sales documents by folio, each with its case, what was collected, its payments and its files.

Credit notes (61) come negative; a cobro's comprobante is attached to its invoice (`attach_to`).
"""

from __future__ import annotations

from datetime import date
from typing import Any

from origenlab_api.v2.finance.gastos import _in, period_bounds
from origenlab_api.v2.finance.mi_plata import DOCUMENTS_SQL, document_item
from origenlab_api.v2.finance.reads import run_batch

_INVOICES_SQL = """
select i.id::text as id, i.doc_type, i.folio, i.issued_on, i.client_rut, i.client_name, i.net_amount, i.exempt_amount, i.vat_amount, i.total_amount,
       i.paid_on, i.version, i.reference_doc_type, i.reference_folio, o.id::text as case_id, o.title as case_title, org.name as org_name
  from crm.invoice i left join crm.opportunity o on o.id = i.opportunity_id left join crm.organization org on org.id = o.organization_id
 where i.doc_type in (33, 34, 56, 61) order by i.issued_on desc, i.folio desc
"""
_PAYMENTS_SQL = """
select p.id::text as id, p.invoice_id::text as invoice_id, p.paid_on, p.amount, p.created_at from crm.invoice_payment p where p.removed_at is null order by p.paid_on, p.created_at
"""


def facturas_venta(invoices: list[dict[str, Any]], payments: list[dict[str, Any]], files: list[dict[str, Any]], bounds: Any) -> dict[str, Any]:
    pays: dict[str, list[dict[str, Any]]] = {}
    for p in payments:
        pays.setdefault(p["invoice_id"], []).append({"id": p["id"], "paid_on": p["paid_on"].isoformat(), "amount_clp": int(p["amount"]),
                                                      "recorded_at": p["created_at"].isoformat() if p.get("created_at") else None})
    docs: dict[str, list[dict[str, Any]]] = {}
    for f in files:
        if f["subject_kind"] == "invoice":
            docs.setdefault(f["subject_id"], []).append(document_item(f))
    # A credit note (61) / debit note (56) pairs with the document it references.
    by_key = {(i["doc_type"], i["folio"]): i for i in invoices}
    notes: dict[str, list[dict[str, Any]]] = {}
    for i in invoices:
        if i["doc_type"] == 61 and (target := by_key.get((i["reference_doc_type"], i["reference_folio"]))) is not None:
            notes.setdefault(target["id"], []).append(i)
    rows = []
    for i in invoices:
        if not _in(bounds, i["issued_on"]):
            continue
        credit = i["doc_type"] == 61
        sign = -1 if credit else 1
        got = pays.get(i["id"], [])
        paid = sum(p["amount_clp"] for p in got)  # only a payment row is a cobro: a status (paid_on) proves nothing
        total = int(i["total_amount"])
        credited = sum(int(n["total_amount"]) for n in notes.get(i["id"], []))
        target = by_key.get((i["reference_doc_type"], i["reference_folio"])) if credit else None
        row = {"id": i["id"], "doc_type": i["doc_type"], "folio": i["folio"], "date": i["issued_on"].isoformat(), "client": i["client_name"],
               "client_rut": i["client_rut"], "case": {"id": i["case_id"], "title": i["case_title"], "org_name": i["org_name"]} if i["case_id"] else None,
               "neto": sign * int(i["net_amount"]), "exento": sign * int(i["exempt_amount"]), "iva": sign * int(i["vat_amount"]),
               "total": sign * total, "cobrado": 0 if credit else paid, "payments": got, "documents": docs.get(i["id"], []),
               "attach_to": {"subject_kind": "invoice", "subject_id": i["id"]}, "version": i.get("version"),
               "pagada_sin_comprobante": bool(i["paid_on"]) and not got and not credit,
               "por_cobrar": 0 if credit else max(0, total - paid - credited), "anulada_por": None, "anula": None, "devuelve_clp": 0, "alertas": []}
        if (n := notes.get(i["id"])) and credited >= total:
            row["anulada_por"] = {"id": n[0]["id"], "folio": n[0]["folio"]}
        if target is not None:
            row["anula"] = {"id": target["id"], "folio": target["folio"]}
            tpaid = sum(p["amount_clp"] for p in pays.get(target["id"], []))
            row["devuelve_clp"] = max(0, min(total, tpaid - (int(target["total_amount"]) - sum(int(n["total_amount"]) for n in notes.get(target["id"], [])))))  # money that really has to go back
        if any(date.fromisoformat(p["paid_on"]) < i["issued_on"] for p in got) or (i["paid_on"] and i["paid_on"] < i["issued_on"]):
            row["alertas"].append("pago_antes_de_emitir")
        rows.append(row)
    return {"rows": rows, "totals": {k: sum(r[k] for r in rows) for k in ("neto", "exento", "iva", "total", "cobrado", "por_cobrar")} | {"count": len(rows)}}


def read_facturas_venta(repo: Any, period: str | None) -> dict[str, Any]:
    """`GET /v2/workspace/finance/facturas-venta?period=`."""
    with repo._read() as cur:
        invoices, payments, files = run_batch(cur, [(_INVOICES_SQL, None), (_PAYMENTS_SQL, None), (DOCUMENTS_SQL, None)])
    return {"period": period, **facturas_venta(invoices, payments, files, period_bounds(period))}
