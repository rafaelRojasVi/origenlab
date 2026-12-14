"""«Gastos» and «Facturas de compra»: every outflow once, with its neto, exento, IVA and total.

`gastos` and `compras` are the pure builders (no database, no clock); `read_gastos` / `read_compras` load the rows.

* One row per real outflow. The same purchase kept as a supplier order and as an SII document is ONE row naming both
  (the document's amounts win; a person's link decides, else `venta.pair_invoices`, the rule the ficha's cost follows).
  An SII expense is its expense row plus its document.
* A document of a case carries no case itself: its cases are its live `purchase_allocation` rows. A document shared by
  several cases is one row PER CASE with that case's share (the rows add up to the document to the peso); the part not
  allocated is a row with no case.
* kind: `caso` (a supplier order or a purchase document of a case), `empresa` (an expense of the company),
  `impuesto` (a tax giro), `retiro` (a partner_a withdrawal recorded as a transfer).
* An order without a document has no IVA stated: CLP orders are taken with IVA (neto = total / 1.19), foreign ones have none,
  and `amount_kind` says «calculado». A manual expense states no breakdown: neto/IVA are null («sin dato»), never invented.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from origenlab_api.v2.finance._util import _iso
from origenlab_api.v2.finance.mi_plata import ENTREGA_COUNTS_SQL, DOCUMENTS_SQL, document_item
from origenlab_api.v2.finance.partners import paid_by_to_json
from origenlab_api.v2.finance.reads import run_batch
from origenlab_api.v2.invoices.balance import CESSION_DISCOUNT_SQL
from origenlab_api.v2.finance.venta import DOC_SHARES_SQL, pair_invoices, shared_part

KINDS = ("caso", "empresa", "impuesto", "retiro")

_ORDERS_SQL = """
select so.id::text as id, so.version, so.supplier_name, so.ordered_on, so.paid_on, so.amount_original, so.currency, so.amount_clp,
       so.paid_by, so.opportunity_id::text as opportunity_id, o.title as case_title, org.name as org_name, so.notes
  from crm.supplier_order so left join crm.opportunity o on o.id = so.opportunity_id
  left join crm.organization org on org.id = o.organization_id where so.removed_at is null
"""
_DOCS_SQL = """
select d.id::text as id, d.doc_type, d.supplier_rut, d.supplier_name, d.folio, d.issued_on, d.exempt_amount, d.net_amount,
       d.vat_recoverable, d.vat_non_recoverable, d.total_amount, d.classification, d.opportunity_id::text as opportunity_id,
       d.expense_id::text as expense_id, d.paid_on, d.paid_by, d.version, o.title as case_title, org.name as org_name
  from crm.purchase_document d left join crm.opportunity o on o.id = d.opportunity_id
  left join crm.organization org on org.id = o.organization_id
"""
_EXPENSES_SQL = """
select e.id::text as id, e.version, e.month, e.spent_on, e.paid_on, e.category, e.amount_clp, e.paid_by, e.notes, e.source, e.external_ref
  from crm.expense e where e.removed_at is null
"""
# The discount a factoring company kept of each ceded invoice with a payout: a cost of that sale, money that never arrived.
_FACTORING_SQL = f"""
with d as ({CESSION_DISCOUNT_SQL})
select d.cession_id::text as id, i.folio, d.factor_name, d.paid_on, o.id::text as opportunity_id, o.title as case_title, org.name as org_name, d.discount
  from d join crm.invoice i on i.id = d.invoice_id
  left join crm.opportunity o on o.id = i.opportunity_id left join crm.organization org on org.id = o.organization_id
"""
_PAYMENTS_SQL = """
select p.id::text as id, p.payment_group::text as payment_group, p.subject_kind, p.subject_id::text as subject_id, p.paid_on, p.amount,
       p.paid_by, p.finance_document_id::text as document_id
  from crm.row_payment p where p.removed_at is null order by p.paid_on, p.created_at
"""
_GIROS_SQL = """
select g.id::text as id, g.folio, g.period, g.form, g.issued_on, g.due_on, g.balance, g.status, g.convenio from crm.tax_giro g
"""
_RETIROS_SQL = """
select t.id::text as id, t.transferred_on, t.amount_clp, t.notes, t.version from crm.partner_transfer t
 where t.removed_at is null and t.partner = 'partner_a' and t.direction = 'out'
"""
_LINKS_SQL = """
select l.id::text as id, l.supplier_order_id::text as supplier_order_id, l.purchase_document_id::text as purchase_document_id, l.kind
  from crm.supplier_order_document l where l.removed_at is null order by l.linked_at
"""
_ALLOCS_SQL = """
select a.id::text as id, a.transfer_id::text as transfer_id, t.transferred_on as transfer_date, a.amount_clp,
       case when a.supplier_order_id is not null then 'supplier_order' when a.purchase_document_id is not null then 'purchase_document'
            when a.expense_id is not null then 'expense' end as target_kind,
       coalesce(a.supplier_order_id, a.purchase_document_id, a.expense_id)::text as target_id
  from crm.partner_transfer_allocation a join crm.partner_transfer t on t.id = a.transfer_id
 where a.removed_at is null and """ + ENTREGA_COUNTS_SQL + """ and (a.supplier_order_id is not null or a.purchase_document_id is not null or a.expense_id is not null)
"""


def period_bounds(period: str | None) -> tuple[date, date] | None:
    """`YYYY-MM` or `YYYY` -> [start, end); None = everything."""
    if not period:
        return None
    y, m = int(period[:4]), (int(period[5:7]) if len(period) > 4 else 1)
    end = date(y + (m == 12 or len(period) == 4), 1 if len(period) == 4 or m == 12 else m + 1, 1)
    return date(y, m, 1), end


def _in(bounds: tuple[date, date] | None, day: date | None) -> bool:
    return bounds is None or (day is not None and bounds[0] <= day < bounds[1])


def _case(opportunity_id: str | None, title: str | None, org_name: str | None = None) -> dict[str, Any] | None:
    return {"id": opportunity_id, "title": title, "org_name": org_name} if opportunity_id else None


def _sign(d: dict[str, Any]) -> int:
    return -1 if d["doc_type"] == 61 else 1


def _amounts(d: dict[str, Any]) -> dict[str, int]:
    """A document's amounts, or those of its `share` of them (`_virtual`): neto + exento + IVA recuperable + IVA no recuperable = total."""
    s, share, before = _sign(d), d.get("share", Decimal(1)), d.get("share_before", Decimal(0))
    part = lambda k: s * shared_part(int(d[k]), before, share)  # noqa: E731
    neto, exento, iva = part("net_amount"), part("exempt_amount"), part("vat_recoverable")
    whole = share == 1 and before == 0
    return {"neto": neto, "exento": exento, "iva": iva, "total": s * int(d["total_amount"]) if whole else neto + exento + iva + part("vat_non_recoverable")}


def _order_amounts(o: dict[str, Any]) -> dict[str, int | None]:
    total = o["amount_clp"]
    if total is None:
        return {"neto": None, "exento": None, "iva": None, "total": None}
    total = int(total)
    if o["currency"] != "CLP":
        return {"neto": total, "exento": 0, "iva": 0, "total": total}
    neto = round(total / 1.19)
    return {"neto": neto, "exento": 0, "iva": total - neto, "total": total}


def _virtual(docs: list[dict[str, Any]], shares: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Each document once per case it is allocated to (a copy carrying that case, its share and the share before it), the part
    no case holds as a copy with no case; a document with no allocation keeps its own `opportunity_id` at share 1."""
    by_doc: dict[str, list[dict[str, Any]]] = {}
    for sh in shares:
        by_doc.setdefault(sh["document_id"], []).append(sh)
    out = []
    for d in docs:
        parts = by_doc.get(d["id"])
        if not parts:
            out.append({**d, "share": Decimal(1), "share_before": Decimal(0)})
            continue
        out += [{**d, "opportunity_id": p["case_id"], "case_title": p["case_title"], "org_name": p.get("org_name"), "share": Decimal(p["share"]),
                 "share_before": Decimal(p["share_before"])} for p in parts]
        held = sum((Decimal(p["share"]) for p in parts), Decimal(0))
        if held < 1:
            out.append({**d, "opportunity_id": None, "case_title": None, "org_name": None, "share": 1 - held, "share_before": held})
    return out


def _assign(orders: list[dict[str, Any]], vdocs: list[dict[str, Any]], links: list[dict[str, Any]],
            expense_docs: set[str]) -> dict[int, tuple[dict[str, Any], str]]:
    """Which order each (per-case) document restates: a person's `factura` link first (the linked order of the document's own
    case when it has one), else `venta.pair_invoices` run per case. Keyed by `id(vdoc)`; the kind is `enlace` or `supuesto`."""
    by_id = {o["id"]: o for o in orders}
    distinta = {(l["supplier_order_id"], l["purchase_document_id"]) for l in links if l["kind"] == "distinta"}
    invoiced: dict[str, list[str]] = {}
    for l in links:
        if l["kind"] == "factura" and l["supplier_order_id"] in by_id:
            invoiced.setdefault(l["purchase_document_id"], []).append(l["supplier_order_id"])
    linked = [l for l in links if l["kind"] != "distinta"]
    settled_orders, settled_docs = {l["supplier_order_id"] for l in linked}, {l["purchase_document_id"] for l in linked}
    out: dict[int, tuple[dict[str, Any], str]] = {}
    for v in vdocs:
        if v["id"] not in expense_docs and (ids := invoiced.get(v["id"])):
            out[id(v)] = (by_id[next((i for i in ids if by_id[i]["opportunity_id"] == v["opportunity_id"]), ids[0])], "enlace")
    for case in {v["opportunity_id"] for v in vdocs if v["opportunity_id"]}:
        clp = [(o, int(o["amount_clp"])) for o in orders if o["opportunity_id"] == case and o["currency"] == "CLP" and o["amount_clp"] is not None]
        docs = [(v, _amounts(v)["neto"] + _amounts(v)["iva"]) for v in vdocs
                if v["opportunity_id"] == case and id(v) not in out and v["id"] not in settled_docs and v["id"] not in expense_docs
                and v["doc_type"] != 61 and v.get("classification") in (None, "mercaderia")]
        hits, _, _ = pair_invoices(clp, [(o, t) for o, t in clp if o["id"] not in settled_orders], [(v, t) for v, t in docs if t], distinta)
        for o, ds in hits:
            out.update({id(v): (o, "supuesto") for v in ds})
    return out


def _row(*, kind: str, date_: date | None, supplier: str | None, description: str, amounts: dict[str, int | None], refs: dict[str, Any],
         source: str, amount_kind: str, case: dict[str, Any] | None = None, paid_by: str | None = None, paid_on: date | None = None,
         version: int | None = None, currency: str = "CLP", amount_original: int | None = None) -> dict[str, Any]:
    ref = next((f"{k}:{v}" for k, v in refs.items() if k != "purchase_document_ids" and v), None) or f"purchase_document:{refs['purchase_document_ids'][0]}"
    return {"id": ref, "kind": kind, "date": _iso(date_), "supplier": supplier, "description": description, "currency": currency,
            "amount_original": amount_original, **amounts, "amount_kind": amount_kind, "case": case,
            "paid_by": paid_by and paid_by_to_json(paid_by), "paid_on": _iso(paid_on), "paid_on_source": "a mano" if paid_on else None, "version": version, "source": source, "refs": refs}


def _refs(**kw: Any) -> dict[str, Any]:
    return {"supplier_order_id": None, "purchase_document_ids": [], "expense_id": None, "tax_giro_id": None, "transfer_id": None,
            "invoice_cession_id": None, **kw}


def gastos(orders: list[dict[str, Any]], docs: list[dict[str, Any]], expenses: list[dict[str, Any]], giros: list[dict[str, Any]],
           retiros: list[dict[str, Any]], allocs: list[dict[str, Any]], files: list[dict[str, Any]],
           bounds: tuple[date, date] | None, links: list[dict[str, Any]] | None = None,
           shares: list[dict[str, Any]] | None = None, payments: list[dict[str, Any]] | None = None,
           factoring: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    links = links or []
    paid_rows: dict[tuple[str, str], list[dict[str, Any]]] = {}  # the live payments of each order, expense or purchase document
    for p in payments or []:
        paid_rows.setdefault((p["subject_kind"], p["subject_id"]), []).append(p)
    invoiced: dict[str, list[str]] = {}  # document -> the orders a person linked it to as their factura
    for l in links:
        if l["kind"] == "factura":
            invoiced.setdefault(l["purchase_document_id"], []).append(l["supplier_order_id"])
    reviews: list[dict[str, Any]] = []
    rows: list[dict[str, Any]] = []
    by_expense = {e["id"]: e for e in expenses}
    vdocs = _virtual(docs, shares or [])
    split = {d_id for d_id in {v["id"] for v in vdocs} if sum(1 for v in vdocs if v["id"] == d_id) > 1}
    assigned = _assign(orders, vdocs, links, {v["id"] for v in vdocs if v["expense_id"] in by_expense})
    matched: dict[str, list[dict[str, Any]]] = {}
    own_docs: list[dict[str, Any]] = []
    expense_docs: dict[str, list[dict[str, Any]]] = {}
    for d in vdocs:
        if d["expense_id"] and d["expense_id"] in by_expense:
            expense_docs.setdefault(d["expense_id"], []).append(d)
        elif id(d) in assigned:
            o, how = assigned[id(d)]
            matched.setdefault(o["id"], []).append(d)
            if how == "supuesto":
                reviews.append({"order_id": o["id"], "purchase_document_id": d["id"], "supplier": o["supplier_name"],
                                "order_total": _order_amounts(o)["total"], "document_total": _amounts(d)["total"], "folio": d["folio"]})
        elif d.get("classification") != "gasto":
            own_docs.append(d)
    carriers: dict[str, set[str]] = {}  # document -> the orders whose row carries (a share of) it
    for o_id, ds in matched.items():
        for d in ds:
            carriers.setdefault(d["id"], set()).add(o_id)
    for o in orders:
        ds = matched.get(o["id"], [])
        also = [d for d in docs if o["id"] in invoiced.get(d["id"], []) and carriers.get(d["id"]) and o["id"] not in carriers[d["id"]]]
        amounts, kind_ = (_order_amounts(o), "calculado") if not ds else (
            {k: sum(_amounts(d)[k] for d in ds) for k in ("neto", "exento", "iva", "total")}, "documento")
        if also and not ds:
            amounts, kind_ = {"neto": 0, "exento": 0, "iva": 0, "total": 0}, "incluido"
        row = _row(kind="caso", date_=ds[0]["issued_on"] if ds else o["ordered_on"], supplier=o["supplier_name"],
                   description=o["notes"] or "Pedido al proveedor", amounts=amounts,
                   refs=_refs(supplier_order_id=o["id"], purchase_document_ids=list(dict.fromkeys(d["id"] for d in [*ds, *also]))),
                   source="pedido+sii" if ds or also else "pedido",
                   amount_kind=kind_, case=_case(o["opportunity_id"], o["case_title"], o.get("org_name")),
                   paid_by=o["paid_by"] or next((d.get("paid_by") for d in ds if d.get("paid_by")), None),
                   paid_on=o["paid_on"] or next((d.get("paid_on") for d in ds if d.get("paid_on")), None),
                   version=o["version"], currency=o["currency"], amount_original=int(o["amount_original"]) if o["amount_original"] is not None else None)
        row["_docs"] = ds
        rows.append(row)
    for d in own_docs:
        row = _row(kind="caso" if d["opportunity_id"] or d["classification"] != "gasto" else "empresa", date_=d["issued_on"], supplier=d["supplier_name"],
                   description=f"{d['classification'] or 'compra'} folio {d['folio']}", amounts=_amounts(d), refs=_refs(purchase_document_ids=[d["id"]]),
                   source="sii", amount_kind="documento", case=_case(d["opportunity_id"], d["case_title"], d.get("org_name")),
                   paid_by=d.get("paid_by"), paid_on=d.get("paid_on"), version=d.get("version"))
        if d["id"] in split:  # one row per case of the same document: each its own key
            row["id"] += f":{d['opportunity_id'] or 'sin_caso'}"
        row["_docs"] = [d]
        rows.append(row)
    for e in expenses:
        ds = expense_docs.get(e["id"], [])
        if ds:
            amounts, kind_, day, supplier = ({k: sum(_amounts(d)[k] for d in ds) for k in ("neto", "exento", "iva", "total")}, "documento",
                                             ds[0]["issued_on"], ds[0]["supplier_name"])
        else:
            amounts, kind_, day, supplier = ({"neto": None, "exento": None, "iva": None, "total": int(e["amount_clp"])}, "manual", e.get("spent_on") or e["month"], None)
        row = _row(kind="empresa", date_=day, supplier=supplier, description=e["notes"] or e["category"], amounts=amounts,
                   refs=_refs(expense_id=e["id"], purchase_document_ids=list(dict.fromkeys(d["id"] for d in ds))), source="sii" if ds else "manual",
                   amount_kind=kind_, paid_by=e["paid_by"] or next((d.get("paid_by") for d in ds if d.get("paid_by")), None),
                   paid_on=e.get("paid_on") or next((d.get("paid_on") for d in ds if d.get("paid_on")), None), version=e["version"])
        row["_docs"] = ds
        rows.append(row)
    for g in giros:
        if g["status"] != "vigente":
            continue
        rows.append(_row(kind="impuesto", date_=g["due_on"], supplier="SII / TGR", description=f"Giro F{g['form']} folio {g['folio']}",
                         amounts={"neto": None, "exento": None, "iva": None, "total": int(g["balance"])}, refs=_refs(tax_giro_id=g["id"]),
                         source="tgr", amount_kind="giro"))
    for t in retiros:
        rows.append(_row(kind="retiro", date_=t["transferred_on"], supplier=None, description=t["notes"] or "Retiro",
                         amounts={"neto": None, "exento": None, "iva": None, "total": int(t["amount_clp"])}, refs=_refs(transfer_id=t["id"]),
                         source="transferencia", amount_kind="transferencia", paid_by="partner_a", version=t["version"]))
    for f in factoring or []:
        row = _row(kind="caso", date_=f["paid_on"], supplier=f["factor_name"], description=f"Descuento de factoring · factura {f['folio']}",
                   amounts={"neto": int(f["discount"]), "exento": 0, "iva": 0, "total": int(f["discount"])}, refs=_refs(invoice_cession_id=f["id"]),
                   source="factoring", amount_kind="descuento", case=_case(f["opportunity_id"], f["case_title"], f.get("org_name")), paid_on=f["paid_on"])
        row["_docs"] = []
        rows.append(row)
    by_order: dict[str, list[dict[str, Any]]] = {}
    by_doc: dict[str, list[dict[str, Any]]] = {}
    for l in links:
        item = {"id": l["id"], "kind": l["kind"], "supplier_order_id": l["supplier_order_id"], "purchase_document_id": l["purchase_document_id"]}
        by_order.setdefault(l["supplier_order_id"], []).append(item)
        by_doc.setdefault(l["purchase_document_id"], []).append(item)
    guessed = {(x["order_id"], x["purchase_document_id"]) for x in reviews}
    for row in rows:
        x = row["refs"]
        mine = [*by_order.get(x["supplier_order_id"], []), *(i for d in x["purchase_document_ids"] for i in by_doc.get(d, [])
                                                              if i["supplier_order_id"] != x["supplier_order_id"] or not x["supplier_order_id"])]
        row["links"] = list({i["id"]: i for i in mine}.values())
        row["match"] = ("enlace" if any(i["kind"] == "factura" for i in row["links"]) else
                        "supuesto" if any((x["supplier_order_id"], d) in guessed for d in x["purchase_document_ids"]) else None)
    reviews = [x for x in reviews if any(r["refs"]["supplier_order_id"] == x["order_id"] for r in rows)]
    rows = [r for r in rows if _in(bounds, date.fromisoformat(r["date"]) if r["date"] else None)]

    allocated: dict[tuple[str, str], int] = {}
    for a in allocs:
        allocated[(a["target_kind"], a["target_id"])] = allocated.get((a["target_kind"], a["target_id"]), 0) + int(a["amount_clp"])
    docs_of: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for f in files:
        docs_of.setdefault((f["subject_kind"], f["subject_id"]), []).append(document_item(f))
    for r in rows:
        keys = [("supplier_order", r["refs"]["supplier_order_id"]), ("expense", r["refs"]["expense_id"]), ("tax_giro", r["refs"]["tax_giro_id"]),
                ("partner_transfer", r["refs"]["transfer_id"]), *(("purchase_document", i) for i in r["refs"]["purchase_document_ids"])]
        mine = r.pop("_docs", [])
        mine_payments = [p for k in keys[:2] + keys[4:] for p in paid_rows.get(k, [])]
        mine_payments = list({p["id"]: p for p in mine_payments}.values())
        r["payments"] = [{"id": p["id"], "payment_group": p["payment_group"], "paid_on": _iso(p["paid_on"]), "amount_clp": int(p["amount"]),
                          "paid_by": p["paid_by"] and paid_by_to_json(p["paid_by"]), "document_id": p["document_id"],
                          "subject_kind": p["subject_kind"], "subject_id": p["subject_id"]} for p in mine_payments]
        # What was split to a document counts on each case's row by that case's share of it.
        r["allocated_clp"] = (sum(allocated.get(k, 0) for k in keys[:4])
                              + sum(shared_part(allocated.get(("purchase_document", d["id"]), 0), d["share_before"], d["share"]) for d in mine))
        r["pending_clp"] = r["total"] - r["allocated_clp"] if r["total"] is not None and r["kind"] in ("caso", "empresa") else None
        r["documents"] = [d for k in keys for d in docs_of.get(k, [])]
        # Who paid, in pesos: what was split to the row is Sebastián's own money; the rest follows «Pagó con» (nobody = sin dato).
        if r["kind"] == "impuesto":
            r["paid"] = None
        else:
            total_ = r["total"] or 0
            put = min(max(r["allocated_clp"], 0), max(total_, 0))
            rest, who = total_ - put, r["paid_by"]
            by = {"sebastian": put, "tatiana": 0, "sin_dato": 0}
            for p in mine_payments:  # a payment says who paid its pesos (up to what is left of the row); the rest follows «Pagó con»
                take = min(int(p["amount"]), rest)
                by[paid_by_to_json(p["paid_by"]) if p["paid_by"] else (who if who in ("sebastian", "tatiana") else "sin_dato")] += take
                rest -= take
            if not mine_payments:  # with payments they are the one source of who paid; «Pagó con» is only the shorthand for «paid in full by X»
                by[who if who in ("sebastian", "tatiana") else "sin_dato"] += rest
            r["paid"] = by
            if mine_payments:  # the row's «Pagó con» is derived: the one payer, or both when the payments are split
                payers_ = {paid_by_to_json(p["paid_by"]) if p["paid_by"] else "sin_dato" for p in mine_payments}
                r["paid_by"] = payers_.pop() if len(payers_) == 1 else "ambos"
        # Which bucket the money is in. pagado = a payment date or a payment comprobante; sin_fecha_de_pago = a real document or entry
        # exists but nothing proves or dates the payment; por_pagar = an order not paid nor invoiced, or a giro; estimado = the same in a
        # foreign currency; aduana = the declared value of a customs entry (not an outflow; paid cash under it is pagado).
        # shortcut: «unconfirmed order» = foreign + unpaid + no document.
        # Partial payments: a row is paid in full when its payments reach its total (its date is then the last payment's, unless a
        # person set it); less than that is «pagado en parte» and the row stays in the bucket of its total.
        r["pagado_clp"] = min(sum(p["amount_clp"] for p in r["payments"]), max(r["total"] or 0, 0))
        full = bool(r["payments"]) and r["total"] and r["pagado_clp"] >= r["total"]
        # `set-paid-on` says «paid in full that day» with no transfer to show: the drawer must say the same, never «pagado $0 de X»
        by_date = not r["payments"] and bool(r["paid_on"]) and r["kind"] in ("caso", "empresa") and (r["total"] or 0) > 0
        if by_date:
            r["pagado_clp"], full = int(r["total"]), True
        r["pagado_por"] = "fecha_a_mano" if by_date else "pagos" if r["payments"] else None
        r["pagado_en_parte"] = bool(r["payments"]) and not full
        if full and not r["paid_on"]:
            r["paid_on"], r["paid_on_source"] = max(p["paid_on"] for p in r["payments"]), "pagos"
        proof = bool(r["paid_on"]) or any(d["kind"] == "comprobante" for d in r["documents"])
        r["nota_credito"] = bool(mine) and all(d["doc_type"] == 61 for d in mine)
        r["descuento"] = r["source"] == "factoring"  # money that never arrived: a pagado cost of the case, not an outflow of a partner
        if r["descuento"]:
            r["estado"] = "pagado"
        elif r["kind"] == "impuesto":
            r["estado"] = "por_pagar"
        elif r["kind"] == "retiro":
            r["estado"] = "pagado"
        elif mine and r["source"] == "sii" and all(d.get("classification") == "importacion" for d in mine):
            r["estado"] = "pagado" if proof else "aduana"
        elif r["source"] == "pedido":
            r["estado"] = "pagado" if proof else ("estimado" if r["currency"] != "CLP" else "por_pagar")
        else:
            r["estado"] = "pagado" if proof else "sin_fecha_de_pago"
        r["estimado"] = r["estado"] == "estimado"
        r["group"] = ("aduana" if r["estado"] == "aduana" else "estimado" if r["estado"] == "estimado" else "impuestos" if r["kind"] == "impuesto"
                      else "retiros" if r["kind"] == "retiro" else "empresa" if r["kind"] == "empresa" else "caso" if r["case"] else "falta_el_caso")
    rows.sort(key=lambda r: (r["date"] or "", r["id"]), reverse=True)

    def total(keep: Any) -> dict[str, Any]:
        sel = [r for r in rows if keep(r)]
        s = lambda k: sum(r[k] or 0 for r in sel)  # noqa: E731
        counted = lambda rs: [r for r in rs if r["total"] and not r["nota_credito"]]  # noqa: E731  a 0-peso row and a credit note are not counted
        out_ = [r for r in sel if r["estado"] in ("pagado", "sin_fecha_de_pago") and not r["descuento"]]  # the money-out rows: what paid_by is computed over
        # the counts of paid_by use the same rows as dinero_salido.count: a credit note and a 0-peso row move pesos (or nothing) but are not a payment
        # N1: a part-paid row has paid only what its payments say: those pesos are money out (not 0, not the whole row)
        in_out = {id(r) for r in out_}
        partial = [r for r in sel if r["pagado_en_parte"] and id(r) not in in_out and not r["descuento"] and r["kind"] not in ("impuesto", "retiro")]
        partial_ids = {id(r) for r in partial}
        out_ = [*out_, *partial]
        payers = {k: counted([r for r in out_ if r["paid"] and r["paid"][k]]) for k in ("sebastian", "tatiana", "sin_dato")}
        paid_pesos = lambda r: r["pagado_clp"] if id(r) in partial_ids else r["total"] or 0  # noqa: E731
        return {"neto": s("neto"), "exento": s("exento"), "iva": s("iva"), "total": s("total"), "count": len(counted(sel)),
                "sin_dato": sum(1 for r in sel if r["neto"] is None),
                # dinero_salido = pagado + sin_fecha_de_pago; `paid_by` covers exactly those rows (never estimado nor aduana, no giros)
                "dinero_salido": {"total": sum(paid_pesos(r) for r in out_), "count": len(counted(out_))},
                "paid_by": {k: {"total": sum(r["paid"][k] for r in out_ if r["paid"]), "count": len(rs)} for k, rs in payers.items()},
                # K6: `total` adds every row, the customs row of goods an order already holds included; this one leaves out what is not an outflow
                # (a customs value and an estimate): the figure to compare with the money that left
                "total_sin_duplicar": sum(r["total"] or 0 for r in sel if r["estado"] not in ("aduana", "estimado")),
                # the IVA a customs entry carries was paid in cash at the border (it is in the F29's crédito): money out, shown apart
                "aduana_iva_pagado": {"total": sum(r["iva"] or 0 for r in sel if r["estado"] == "aduana"),
                                      "count": sum(1 for r in sel if r["estado"] == "aduana" and r["iva"])},
                "notas_credito": {"total": sum(r["total"] or 0 for r in sel if r["nota_credito"]), "count": sum(1 for r in sel if r["nota_credito"])},
                "estado": {e: {"total": sum(r["total"] or 0 for r in sel if r["estado"] == e), "count": len(counted([r for r in sel if r["estado"] == e]))}
                           for e in ("pagado", "sin_fecha_de_pago", "por_pagar", "estimado", "aduana")}}

    every = total(lambda r: True)
    return {"rows": rows, "reviews": reviews,
            "totals": {**every, **{k: total(lambda r, k=k: r["kind"] == k) for k in KINDS}, "all": every}}


def compras(orders: list[dict[str, Any]], docs: list[dict[str, Any]], files: list[dict[str, Any]], bounds: tuple[date, date] | None,
            links: list[dict[str, Any]] | None = None, shares: list[dict[str, Any]] | None = None,
            allocs: list[dict[str, Any]] | None = None, payments: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    links = links or []
    pays: dict[str, list[dict[str, Any]]] = {}  # the live payments of each document
    for p in payments or []:
        if p["subject_kind"] == "purchase_document":
            pays.setdefault(p["subject_id"], []).append(p)
    split: dict[str, int] = {}  # what entregas put on each document
    for a in allocs or []:
        if a["target_kind"] == "purchase_document":
            split[a["target_id"]] = split.get(a["target_id"], 0) + int(a["amount_clp"])
    docs_of: dict[str, list[dict[str, Any]]] = {}
    for f in files:
        if f["subject_kind"] == "purchase_document":
            docs_of.setdefault(f["subject_id"], []).append(document_item(f))
    vdocs = _virtual(docs, shares or [])
    assigned = _assign(orders, vdocs, links, set())
    by_id = {o["id"]: o for o in orders}
    rows = []
    for d in docs:
        if not _in(bounds, d["issued_on"]):
            continue
        linked = [l for l in links if l["purchase_document_id"] == d["id"] and l["kind"] != "distinta"]
        o = by_id.get(linked[0]["supplier_order_id"]) if linked else next((assigned[id(v)][0] for v in vdocs if v["id"] == d["id"] and id(v) in assigned), None)
        cases = [{"id": v["opportunity_id"], "title": v["case_title"], "org_name": v.get("org_name"), "share": float(v["share"])} for v in vdocs if v["id"] == d["id"] and v["opportunity_id"]]
        case = _case(d["opportunity_id"], d["case_title"], d.get("org_name")) or (
            _case(cases[0]["id"], cases[0]["title"], cases[0]["org_name"]) if len(cases) == 1 else None)
        tot = _amounts(d)["total"]
        put = min(split.get(d["id"], 0), max(tot, 0))
        by_pay = d.get("paid_by") or (o["paid_by"] if o else None)
        who = by_pay and paid_by_to_json(by_pay) if len(cases) < 2 else None  # a shared factura: whose the rest is is unknown
        rest = tot - put
        paid = {"sebastian": put, "tatiana": 0, "sin_dato": 0}
        for p in pays.get(d["id"], []):
            take = min(int(p["amount"]), max(rest, 0))
            paid[paid_by_to_json(p["paid_by"]) if p["paid_by"] else (who if who in ("sebastian", "tatiana") else "sin_dato")] += take
            rest -= take
        paid[who if who in ("sebastian", "tatiana") else "sin_dato"] += rest
        done = sum(int(p["amount"]) for p in pays.get(d["id"], []))
        rows.append({"id": d["id"], "paid": paid, "doc_type": d["doc_type"], "folio": d["folio"], "date": _iso(d["issued_on"]), "supplier": d["supplier_name"],
                     "supplier_rut": d["supplier_rut"], "classification": d["classification"], **_amounts(d),
                     "iva_no_recuperable": _sign(d) * int(d["vat_non_recoverable"]), "case": case, "cases": cases,
                     "supplier_order_id": o["id"] if o else None, "paid_by": by_pay and paid_by_to_json(by_pay), "paid_on": _iso(d.get("paid_on")),
                     "version": d.get("version"), "pagado_clp": min(done, max(tot, 0)), "pagado_en_parte": 0 < done < tot,
                     "expense_id": d["expense_id"], "documents": docs_of.get(d["id"], []),
                     "links": [{"id": l["id"], "kind": l["kind"], "supplier_order_id": l["supplier_order_id"]} for l in links
                               if l["purchase_document_id"] == d["id"]]})
    rows.sort(key=lambda r: (r["date"] or "", r["folio"]), reverse=True)
    return {"rows": rows, "totals": {k: sum(r[k] for r in rows) for k in ("neto", "exento", "iva", "total")} | {"count": len(rows)}
            | {"paid_by": {k: {"total": sum(r["paid"][k] for r in rows), "count": sum(1 for r in rows if r["paid"][k])} for k in ("sebastian", "tatiana", "sin_dato")}}}


def separar_candidatos(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What an entrega may be split to: one entry per purchase (an order and its invoice are one row), never a credit note, a customs
    declaration, a giro or a retiro, nothing already covered. A document shared by several cases is one entry (the target is the document)."""
    out: dict[tuple[str, str], dict[str, Any]] = {}
    for r in rows:
        x = r["refs"]
        if r["kind"] not in ("caso", "empresa") or r["estado"] in ("aduana", "pagado") or (r["total"] or 0) <= 0 or r["pagado_clp"] >= r["total"]:
            continue
        if x["supplier_order_id"]:
            key = ("supplier_order", x["supplier_order_id"])
        elif x["expense_id"]:
            key = ("expense", x["expense_id"])
        elif len(x["purchase_document_ids"]) == 1:
            key = ("purchase_document", x["purchase_document_ids"][0])
        else:
            continue
        e = out.setdefault(key, {"target_kind": key[0], "target_id": key[1], "label": " · ".join(p for p in (r["supplier"], r["description"]) if p),
                                 "date": r["date"], "total": 0, "pending_clp": 0, "case": r["case"], "cases": [], "estado": r["estado"]})
        e["total"] += r["total"]
        e["pending_clp"] += r["pending_clp"] or 0
        if r["case"] and r["case"] not in e["cases"]:
            e["cases"].append(r["case"])
    return sorted((e for e in out.values() if e["pending_clp"] > 0), key=lambda e: (e["date"] or "", e["target_id"]), reverse=True)


def _load(repo: Any) -> tuple[list[dict[str, Any]], ...]:
    with repo._read() as cur:
        return tuple(run_batch(cur, [(_ORDERS_SQL, None), (_DOCS_SQL, None), (_EXPENSES_SQL, None), (_GIROS_SQL, None), (_RETIROS_SQL, None),
                                     (_ALLOCS_SQL, None), (DOCUMENTS_SQL, None), (_LINKS_SQL, None), (DOC_SHARES_SQL, None),
                                     (_PAYMENTS_SQL, None), (_FACTORING_SQL, None)]))


def build_gastos_and_compras(loaded: tuple[list[dict[str, Any]], ...], period: str | None, want: str = "both") -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """The sections asked for (`want` = gastos, compras or both) from ONE load of the tables; the other one is None, not built."""
    orders, docs, expenses, giros, retiros, allocs, files, links, shares, payments, factoring = loaded
    bounds = period_bounds(period)
    return ({"period": period, **gastos(orders, docs, expenses, giros, retiros, allocs, files, bounds, links, shares, payments, factoring)} if want != "compras" else None,
            {"period": period, **compras(orders, docs, files, bounds, links, shares, allocs, payments)} if want != "gastos" else None)


def read_gastos(repo: Any, period: str | None) -> dict[str, Any]:
    """`GET /v2/workspace/finance/gastos?period=YYYY-MM|YYYY` (no period = everything)."""
    with repo.one_connection():
        return build_gastos_and_compras(_load(repo), period, "gastos")[0]


def read_separar_candidatos(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/separar-candidatos`."""
    with repo.one_connection():
        return {"rows": separar_candidatos(build_gastos_and_compras(_load(repo), None, "gastos")[0]["rows"])}


def read_compras(repo: Any, period: str | None) -> dict[str, Any]:
    """`GET /v2/workspace/finance/compras?period=`: the SII purchase documents."""
    with repo.one_connection():
        return build_gastos_and_compras(_load(repo), period, "compras")[1]
