"""«Facturas › De venta»: the sales documents by folio, each with its case, what was collected, its payments and its files.

Credit notes (61) come negative; a cobro's comprobante is attached to its invoice (`attach_to`).
"""

from __future__ import annotations

from datetime import date
from typing import Any

from origenlab_api.v2.finance.gastos import _in, period_bounds
from origenlab_api.v2.finance.mi_plata import DOCUMENTS_SQL, document_item
from origenlab_api.v2.invoices.balance import cession_discount

_INVOICES_SQL = """
select i.id::text as id, i.doc_type, i.folio, i.issued_on, i.client_rut, i.client_name, i.net_amount, i.exempt_amount, i.vat_amount, i.total_amount,
       i.paid_on, i.version, i.reference_doc_type, i.reference_folio, o.id::text as case_id, o.title as case_title, org.name as org_name
  from crm.invoice i left join crm.opportunity o on o.id = i.opportunity_id left join crm.organization org on org.id = o.organization_id
 where i.doc_type in (33, 34, 56, 61) order by i.issued_on desc, i.folio desc
"""
_PAYMENTS_SQL = """
select p.id::text as id, p.invoice_id::text as invoice_id, p.paid_on, p.amount, p.created_at from crm.invoice_payment p where p.removed_at is null order by p.paid_on, p.created_at
"""
# The advance a client paid with the OC that no invoice payment shows yet (K4): money in the account, not on any factura.
_ADVANCES_SQL = """
select o.id::text as case_id, o.title, org.name as org_name, o.advance_received_on as on, o.advance_received_clp as advance,
       coalesce((select sum(p.amount) from crm.invoice_payment p join crm.invoice i on i.id = p.invoice_id
                  where i.opportunity_id = o.id and p.removed_at is null and i.doc_type in (33, 34)), 0) as paid
  from crm.opportunity o left join crm.organization org on org.id = o.organization_id
 where o.stage = 'won' and o.advance_received_clp > 0
"""
_CESSIONS_SQL = """
select c.id::text as id, c.invoice_id::text as invoice_id, c.ceded_on, c.factor_name, c.factor_rut, c.amount_ceded, c.version
  from crm.invoice_cession c where c.removed_at is null
"""
_PAYOUTS_SQL = """
select p.id::text as id, p.cession_id::text as cession_id, p.kind, p.paid_on, p.amount_received, p.retained_amount, p.finance_document_id::text as document_id
  from crm.invoice_cession_payout p where p.removed_at is null order by p.paid_on, p.created_at
"""


def _key(name: str | None) -> str:
    return " ".join((name or "").casefold().split())


def cesion(c: dict[str, Any], payouts: list[dict[str, Any]], docs: list[dict[str, Any]]) -> dict[str, Any]:
    """What a ceded invoice has really paid. The one rule: `cobrado` is the cash the factor paid (payouts and releases); `por_cobrar` is what
    it still holds back; the discount (`descuento_clp`) is neither: it is a cost of the sale (venta.py's «Factoring» line)."""
    out = [p for p in payouts if p["kind"] == "payout"]
    recibido = sum(int(p["amount_received"]) for p in payouts)
    retenido = max(sum(int(p["retained_amount"]) for p in out) - sum(int(p["amount_received"]) for p in payouts if p["kind"] == "release"), 0)
    descuento = cession_discount(c["amount_ceded"], payouts)
    estado = "cedida_sin_liquidar" if not out else "con_retencion" if retenido else "liquidada"
    return {"id": c["id"], "version": c["version"], "ceded_on": c["ceded_on"].isoformat(), "factor_name": c["factor_name"], "factor_rut": c["factor_rut"],
            "amount_ceded": int(c["amount_ceded"]), "recibido_clp": recibido, "retenido_clp": retenido, "descuento_clp": descuento, "estado": estado,
            "falta_liquidacion": not out, "attach_to": {"subject_kind": "invoice_cession", "subject_id": c["id"]}, "documents": docs,
            "payouts": [{"id": p["id"], "kind": p["kind"], "paid_on": p["paid_on"].isoformat(), "amount_clp": int(p["amount_received"]),
                         "retained_clp": int(p["retained_amount"]), "document_id": p["document_id"]} for p in payouts]}


def anticipos_sin_factura(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The advances above what each case's facturas have collected: the same rule as `venta.cobrado` (the larger of the two, never the sum),
    so «cobrado de las facturas» + these = the «cobrado» of Ventas, Reparto and Mi plata."""
    out = [{"case_id": r["case_id"], "title": r["title"], "org_name": r["org_name"], "received_on": r["on"].isoformat(),
            "advance_clp": int(r["advance"]), "amount_clp": int(r["advance"]) - int(r["paid"])} for r in rows if int(r["advance"]) > int(r["paid"])]
    return sorted(out, key=lambda a: (a["received_on"], a["title"] or ""))


def facturas_venta(invoices: list[dict[str, Any]], payments: list[dict[str, Any]], files: list[dict[str, Any]], bounds: Any,
                   cessions: list[dict[str, Any]] | None = None, payouts: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    ceded = {c["invoice_id"]: c for c in cessions or []}
    pays: dict[str, list[dict[str, Any]]] = {}
    for p in payments:
        pays.setdefault(p["invoice_id"], []).append({"id": p["id"], "paid_on": p["paid_on"].isoformat(), "amount_clp": int(p["amount"]),
                                                      "recorded_at": p["created_at"].isoformat() if p.get("created_at") else None})
    docs: dict[str, list[dict[str, Any]]] = {}
    for f in files:
        if f["subject_kind"] in ("invoice", "invoice_cession"):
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
               # the sale this document belongs to (a link target for the screen) and whether the invoice's legal name is not the case's client
               "venta": {"kind": "venta", "id": i["case_id"]} if i["case_id"] else None,
               "razon_social_distinta": bool(i["case_id"]) and _key(i["client_name"]) not in (_key(i["org_name"]), _key(i["case_title"])),
               "attach_to": {"subject_kind": "invoice", "subject_id": i["id"]}, "version": i.get("version"),
               "pagada_sin_comprobante": bool(i["paid_on"]) and not got and not credit,
               "por_cobrar": 0 if credit else max(0, total - paid - credited), "anulada_por": None, "anula": None, "devuelve_clp": 0, "alertas": []}
        if (c := ceded.get(i["id"])) is not None and not credit:  # the client pays the factor: only the factor's cash counts
            ces = cesion(c, [p for p in payouts or [] if p["cession_id"] == c["id"]], docs.get(c["id"], []))
            row.update(cesion=ces, cobrado=ces["recibido_clp"], por_cobrar=ces["retenido_clp"], pagada_sin_comprobante=False,
                       cedido_sin_liquidar=total if ces["falta_liquidacion"] else 0)
            if ces["falta_liquidacion"]:
                row["alertas"].append("falta_liquidacion")
            # N5: the client pays the factor, so a payment of the whole invoice after the cession is most likely the factor's settlement typed
            # as a client payment: it says so, with the one command that converts it (`convert-payment-to-payout`), instead of «remove it»
            for pay in got:
                pay["posible_liquidacion"] = ces["falta_liquidacion"] and pay["amount_clp"] == total and date.fromisoformat(pay["paid_on"]) >= c["ceded_on"]
            if any(pay["posible_liquidacion"] for pay in got):
                row["alertas"].append("pago_podria_ser_la_liquidacion")
            if any(not pay["posible_liquidacion"] for pay in got):
                row["alertas"].append("pagos_de_cliente_no_cuentan")  # typed wrongly: `mark-invoice-unpaid` removes each one
        else:
            row["cesion"] = None
        if (n := notes.get(i["id"])) and credited >= total:
            row["anulada_por"] = {"id": n[0]["id"], "folio": n[0]["folio"]}
        if target is not None:
            row["anula"] = {"id": target["id"], "folio": target["folio"]}
            # a ceded invoice was paid to the factor: a client payment row on it is not cash the seller holds (see above), so nothing is
            # «money that has to go back» from it; the factor settles a credit note with the seller
            tpaid = 0 if target["id"] in ceded else sum(p["amount_clp"] for p in pays.get(target["id"], []))
            if target["id"] in ceded:
                row["alertas"].append("nota_sobre_factura_cedida")
            row["devuelve_clp"] = max(0, min(total, tpaid - (int(target["total_amount"]) - sum(int(n["total_amount"]) for n in notes.get(target["id"], [])))))  # money that really has to go back
        if any(date.fromisoformat(p["paid_on"]) < i["issued_on"] for p in got) or (i["paid_on"] and i["paid_on"] < i["issued_on"]):
            row["alertas"].append("pago_antes_de_emitir")
        rows.append(row)
    ced = [r for r in rows if r.get("cedido_sin_liquidar")]
    return {"rows": rows, "totals": {k: sum(r[k] for r in rows) for k in ("neto", "exento", "iva", "total", "cobrado", "por_cobrar")} | {"count": len(rows)}
            # sold, ceded, and the factor has paid nothing yet; total = cobrado + por_cobrar + cedido_sin_liquidar only up to notes and the factoring discount
            | {"cedido_sin_liquidar": {"count": len(ced), "total": sum(r["cedido_sin_liquidar"] for r in ced)}}}


def read_facturas_venta(repo: Any, period: str | None) -> dict[str, Any]:
    """`GET /v2/workspace/finance/facturas-venta?period=`."""
    return facturas_venta_report(period, repo._batch(FACTURAS_VENTA_QUERIES))


FACTURAS_VENTA_QUERIES = [(_INVOICES_SQL, None), (_PAYMENTS_SQL, None), (DOCUMENTS_SQL, None), (_CESSIONS_SQL, None), (_PAYOUTS_SQL, None), (_ADVANCES_SQL, None)]


def facturas_venta_report(period: str | None, results: list[list[dict[str, Any]]]) -> dict[str, Any]:
    """`read_facturas_venta` over the results of `FACTURAS_VENTA_QUERIES`."""
    invoices, payments, files, cessions, payouts, advances = results
    out = {"period": period, **facturas_venta(invoices, payments, files, period_bounds(period), cessions, payouts)}
    sin = anticipos_sin_factura(advances) if period is None else []  # an advance has no invoice month: only the all-time view carries them
    out["anticipos_sin_factura"] = sin
    out["totals"] = {**out["totals"], "anticipos_sin_factura": sum(a["amount_clp"] for a in sin), "cobrado_con_anticipos": out["totals"]["cobrado"] + sum(a["amount_clp"] for a in sin)}
    return out
