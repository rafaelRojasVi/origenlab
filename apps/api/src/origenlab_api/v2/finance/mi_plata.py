"""«Mi plata»: what Sebastián handed over, where it went, what came back and what is still owed to him.

`mi_plata` is the pure assembly (no database, no clock); `read_mi_plata` is the thin loader. Two rules live here and
nothing more: the four figures, and where each transfer shows. The profit and the 50 % are NOT computed here:
what is still owed to him comes from `reparto.reparto_total`, the one rule `venta.py` / `reparto.py` already use.

* Entregado = Separado + Por separar. An entrega is a non-removed transfer of partner_b going `in`. It is separated by
  its live allocations; one that paid a supplier directly (`paid_to` proveedor) is separated whole.
* Te volvió = the non-removed transfers of partner_b going `out`: recorded payments to him, nothing else.
* Falta entregártelo (an ESTIMATE, said so): what the reparto gives him on everything collected, before and after the
  company's expenses and PPM, less what came back.
* Tatiana: what corresponds to her after the expenses, what she withdrew (transfers out of partner_a plus allocations
  to «retiro»), what is left.
* Alert: an entrega allocated to a company expense (money of Sebastián should pay a case, not the company).
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

from origenlab_api.v2.finance.partners import paid_by_to_json
from origenlab_api.v2.finance.reads import run_batch
from origenlab_api.v2.finance.reparto import reparto_total
from origenlab_api.v2.finance.venta import DOC_SHARES_SQL, shared_part

_TRANSFERS_SQL = """
select t.id::text as id, t.partner, t.direction, t.transferred_on, t.amount_clp, t.paid_to, t.notes, t.version,
       t.registered_by_operator_id::text as registered_by_id, reg.display_name as registered_by_name,
       t.confirmed_at, t.confirmed_by_operator_id::text as confirmed_by_id, conf.display_name as confirmed_by_name,
       t.removed_at, rem.display_name as removed_by_name, t.remove_reason
  from crm.partner_transfer t
  join platform.operator reg on reg.id = t.registered_by_operator_id
  left join platform.operator conf on conf.id = t.confirmed_by_operator_id
  left join platform.operator rem on rem.id = t.removed_by_operator_id
 order by t.transferred_on desc, t.created_at desc
"""
_ALLOCATIONS_SQL = """
select a.id::text as id, a.transfer_id::text as transfer_id, a.amount_clp, a.note,
       case when a.supplier_order_id is not null then 'supplier_order' when a.purchase_document_id is not null then 'purchase_document'
            when a.expense_id is not null then 'expense' when a.opportunity_id is not null then 'case' else 'retiro' end as target_kind,
       coalesce(a.supplier_order_id, a.purchase_document_id, a.expense_id, a.opportunity_id)::text as target_id,
       coalesce(so.supplier_name, pd.supplier_name || ' · folio ' || pd.folio, e.category || coalesce(' · ' || e.notes, ''), o.title, 'Retiro') as label,
       coalesce(a.opportunity_id, so.opportunity_id, pd.opportunity_id)::text as case_id,
       coalesce(o.title, so_o.title, pd_o.title) as case_title,
       coalesce(o_org.name, so_org.name, pd_org.name) as case_org
  from crm.partner_transfer_allocation a
  left join crm.supplier_order so on so.id = a.supplier_order_id
  left join crm.opportunity so_o on so_o.id = so.opportunity_id
  left join crm.purchase_document pd on pd.id = a.purchase_document_id
  left join crm.opportunity pd_o on pd_o.id = pd.opportunity_id
  left join crm.expense e on e.id = a.expense_id
  left join crm.opportunity o on o.id = a.opportunity_id
  left join crm.organization o_org on o_org.id = o.organization_id
  left join crm.organization so_org on so_org.id = so_o.organization_id
  left join crm.organization pd_org on pd_org.id = pd_o.organization_id
 where a.removed_at is null
"""
#: Live documents of every finance row (a transfer's, an order's, …), with who attached them.
DOCUMENTS_SQL = """
select d.id::text as id, d.subject_kind, d.subject_id::text as subject_id, d.kind, d.original_filename, d.content_type,
       d.byte_size, d.attached_at, op.display_name as attached_by_name
  from crm.finance_document d join platform.operator op on op.id = d.attached_by_operator_id
 where d.removed_at is null order by d.attached_at, d.id
"""

#: THE rule for «does an entrega count as money put in»: confirmed and not removed. Every read and the workbook use it.
ENTREGA_COUNTS_SQL = "t.removed_at is null and t.confirmed_at is not null"


def counts_as_money(t: dict[str, Any]) -> bool:
    return t["removed_at"] is None and bool(t["confirmed_at"])


_KIND = {("partner_b", "in"): "entrega", ("partner_b", "out"): "te_volvio", ("partner_a", "out"): "retiro", ("partner_a", "in"): "aporte"}


def document_item(d: dict[str, Any]) -> dict[str, Any]:
    return {"id": d["id"], "kind": d["kind"], "filename": d["original_filename"], "content_type": d["content_type"],
            "byte_size": d["byte_size"], "attached_at": d["attached_at"].isoformat(), "attached_by": d["attached_by_name"]}


def _person(id_: str | None, name: str | None) -> dict[str, Any] | None:
    return {"id": id_, "name": name} if id_ else None


def _transfer(t: dict[str, Any], allocs: list[dict[str, Any]], docs: list[dict[str, Any]]) -> dict[str, Any]:
    kind = _KIND[(t["partner"], t["direction"])]
    allocated = sum(int(a["amount_clp"]) for a in allocs)
    removed = t["removed_at"] is not None
    return {
        "id": t["id"], "kind": kind, "partner": paid_by_to_json(t["partner"]), "direction": t["direction"],
        "date": t["transferred_on"].isoformat(), "amount_clp": int(t["amount_clp"]), "paid_to": t["paid_to"], "notes": t["notes"],
        "version": int(t["version"]), "registered_by": _person(t["registered_by_id"], t["registered_by_name"]),
        "confirmed": ({"at": t["confirmed_at"].isoformat(), "by": _person(t["confirmed_by_id"], t["confirmed_by_name"])}
                      if t["confirmed_at"] else None),
        "status": "quitada" if removed else "confirmada" if t["confirmed_at"] else "por_confirmar",
        "removed": ({"at": t["removed_at"].isoformat(), "by": t["removed_by_name"], "reason": t["remove_reason"]} if removed else None),
        "allocated_clp": allocated,
        "por_separar_clp": 0 if t["paid_to"] == "proveedor" or t["direction"] != "in" else int(t["amount_clp"]) - allocated,
        "allocations": [{"id": a["id"], "amount_clp": int(a["amount_clp"]), "note": a["note"],
                         "target": {"kind": a["target_kind"], "id": a["target_id"], "label": a["label"]}} for a in allocs],
        "documents": [document_item(d) for d in docs],
    }


_SEBA_EXPENSES_SQL = ("select id::text as id, coalesce(notes, category) as label, amount_clp from crm.expense "
                      "where paid_by = 'partner_b' and removed_at is null order by month desc")


def _spent_per_case(a: dict[str, Any], shares: dict[str, list[dict[str, Any]]]) -> list[tuple[str | None, str | None, str | None, int]]:
    """(case id, title, pesos) an allocation was spent on. A purchase document has no case of its own: its cases are its live
    `purchase_allocation` rows and the amount follows their shares (to the peso); anything else names its case directly."""
    amount = int(a["amount_clp"])
    if a["target_kind"] == "purchase_document" and (parts := shares.get(a["target_id"])):
        out = [(p["case_id"], p["case_title"], p.get("org_name"), shared_part(amount, Decimal(p["share_before"]), Decimal(p["share"]))) for p in parts]
        return [x for x in out if x[3]]
    return [(a["case_id"], a["case_title"], a.get("case_org"), amount)] if a["case_id"] else []


def mi_plata(transfers: list[dict[str, Any]], allocations: list[dict[str, Any]], documents: list[dict[str, Any]],
             repart: dict[str, Any], today: date, shares: list[dict[str, Any]] | None = None,
             seba_expenses: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    by_transfer: dict[str, list[dict[str, Any]]] = {}
    for a in allocations:
        by_transfer.setdefault(a["transfer_id"], []).append(a)
    docs: dict[str, list[dict[str, Any]]] = {}
    for d in documents:
        if d["subject_kind"] == "partner_transfer":
            docs.setdefault(d["subject_id"], []).append(d)
    items = [_transfer(t, by_transfer.get(t["id"], []), docs.get(t["id"], [])) for t in transfers]
    live = [t for t in transfers if t["removed_at"] is None]

    def bit(kind: str) -> list[dict[str, Any]]:
        return [t for t in live if _KIND[(t["partner"], t["direction"])] == kind]

    entregas, pagos = bit("entrega"), bit("te_volvio")
    by_id = {i["id"]: i for i in items}
    confirmed = [t for t in entregas if counts_as_money(t)]  # an unconfirmed entrega is «por confirmar», not also «entregado»
    entregado = sum(int(t["amount_clp"]) for t in confirmed)
    separado = sum(int(t["amount_clp"]) if t["paid_to"] == "proveedor" else by_id[t["id"]]["allocated_clp"] for t in confirmed)
    te_volvio = sum(int(t["amount_clp"]) for t in pagos)
    pending = lambda ts: {"count": sum(1 for t in ts if not t["confirmed_at"]),  # noqa: E731
                          "clp": sum(int(t["amount_clp"]) for t in ts if not t["confirmed_at"])}
    entrega_ids = {t["id"] for t in confirmed}
    live_allocs = [a for a in allocations if a["transfer_id"] in entrega_ids]
    retiros = sum(int(t["amount_clp"]) for t in bit("retiro")) + sum(int(a["amount_clp"]) for a in live_allocs if a["target_kind"] == "retiro")
    corresponde = int(repart["tatiana"]["mitad"])

    por_caso: dict[str, dict[str, Any]] = {}
    for v in repart["ventas"]:
        por_caso[v["case_id"]] = {"case_id": v["case_id"], "title": v["title"], "org_name": v["org_name"], "cobrado_clp": v["entro"],
                                  "compra_clp": v.get("compra_clp"), "gastado_clp": 0, "devuelto_estimado_clp": v["sebastian"]}
    for s in repart["sin_ficha"]:  # money in with no computable cost (an advance on a case with no supplier cost yet) is still a case's cobrado
        if s["case_id"]:
            c = por_caso.setdefault(s["case_id"], {"case_id": s["case_id"], "title": s.get("title"), "org_name": s.get("org_name"),
                                                   "cobrado_clp": 0, "compra_clp": None, "gastado_clp": 0, "devuelto_estimado_clp": 0})
            if c["title"] is None and s.get("title"):
                c["title"], c["org_name"] = s["title"], s.get("org_name")
            if s["case_id"] not in {v["case_id"] for v in repart["ventas"]}:
                c["cobrado_clp"] += int(s["amount"])
    by_doc: dict[str, list[dict[str, Any]]] = {}
    for sh in shares or []:
        by_doc.setdefault(sh["document_id"], []).append(sh)
    for a in live_allocs:
        for case_id, title, org, amount in _spent_per_case(a, by_doc):
            c = por_caso.setdefault(case_id, {"case_id": case_id, "title": title, "org_name": org,
                                              "cobrado_clp": 0, "compra_clp": None, "gastado_clp": 0, "devuelto_estimado_clp": 0})
            c["gastado_clp"] += amount
    return {
        "today": today.isoformat(),
        "figures": {"entregado": entregado, "separado": separado, "por_separar": entregado - separado, "te_volvio": te_volvio},
        "por_confirmar": {"entregas": pending(entregas), "pagos": pending(pagos)},
        # An estimate: it rests on what was collected and on the costs known today (`warnings` say which are estimated).
        "falta_entregar": {
            "estimado": True, "cobrado_clp": int(repart["entro"]), "capital": int(repart["capital"]),
            "antes_de_gastos_y_ppm": int(repart["sebastian_antes"]), "despues_de_gastos": int(repart["sebastian"]["total"]),
            "reembolso": int(repart["sebastian"]["reembolso"]), "te_volvio": te_volvio,
            "falta_antes": int(repart["sebastian_antes"]) - te_volvio, "falta_despues": int(repart["sebastian"]["total"]) - te_volvio,
            "gastos_clp": int(repart["gastos"]), "ppm_clp": int(repart["reserva"]), "warnings": list(repart["warnings"]),
            "sin_ficha": list(repart["sin_ficha"]),
            # every line of the calculation, the halving included, so the screen can show it and the lines add up
            "steps": [{"key": k, "label": lab, "amount_clp": int(v)} for k, lab, v in (
                ("capital", "Su capital (lo que puso en las compras)", repart["capital"]),
                ("ganancia", "Ganancia de lo cobrado, después de PPM", repart["ganancia"]),
                ("gastos", "Gastos de la empresa", repart["gastos"]),
                ("a_repartir", "A repartir (ganancia menos gastos)", repart["a_repartir"]),
                ("mitad", "Su mitad de lo que se reparte", repart["sebastian"]["mitad"]),
                ("reembolso", "Reembolsos de gastos que pagó él", repart["sebastian"]["reembolso"]),
                ("total", "Su total", repart["sebastian"]["total"]))]},
        "tatiana": {"corresponde": corresponde, "retiros": retiros, "queda": corresponde - retiros},
        "alerts": [{"kind": "seba_en_gasto_empresa", "allocation_id": a["id"], "transfer_id": a["transfer_id"],
                    "amount_clp": int(a["amount_clp"]), "expense_id": a["target_id"], "label": a["label"]}
                   for a in live_allocs if a["target_kind"] == "expense"] + [
                      # decision 9: a company expense Sebastián paid with his own money
                      {"kind": "seba_pago_gasto_empresa", "expense_id": x["id"], "amount_clp": int(x["amount_clp"]), "label": x["label"]}
                      for x in seba_expenses or []],
        "transfers": items,
        "por_caso": sorted(por_caso.values(), key=lambda c: (-c["gastado_clp"], c["title"] or "")),
    }


def read_mi_plata(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/mi-plata`."""
    with repo.one_connection():
        repart = reparto_total(repo)
        with repo._read() as cur:
            today = repo._today(cur)
            transfers, allocations, documents, shares, seba = run_batch(
                cur, [(_TRANSFERS_SQL, None), (_ALLOCATIONS_SQL, None), (DOCUMENTS_SQL, None), (DOC_SHARES_SQL, None), (_SEBA_EXPENSES_SQL, None)])
        return mi_plata(transfers, allocations, documents, repart, today, shares, seba)
