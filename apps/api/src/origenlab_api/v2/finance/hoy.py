"""«Hoy»: the Finanzas front page in one read (spec 2026-12-07, owner-approved mockup).

`compose_hoy` is the pure composition (no database, no clock): it adds no money formula, it only groups what
`calendario` (movements, capital), `reads.resumen` (the month's goal), the unpaid supplier orders, the SII
giros and `contador` already say, and guarantees that every headline is the exact sum of the items shown under
it. `read_hoy` loads the inputs.

Shape (amounts whole CLP with IVA, except the goal, which is net):

* `sources` — SII (last read = newest import-sii-purchases / import-invoices / import-sii-giros command), banco
  and DHL (never connected);
* `money` — `series` (91 daily points: `balance`, and `confirmed` without the estimated movements), `cells`
  (30/60/90: entra, sale, saldo), `low` (the lowest point and `recovers_on`, the first later day at 0 or more),
  `events` (the movements behind the line), `meta` (the month's goal: ganado = facturado + sin_facturar,
  per-sale rows, negociación apart) and `ganancia` (the month's profit from the fichas, `ganancia_mes`);
* `sebastian` — unpaid supplier orders grouped by (supplier, order day), each with its `parts` (the orders to
  mark paid) and a `source`; `transferir_total` is their exact sum; `capital` is flagged estimated;
* `tatiana` — `giros` (the SII's, else the estimated IVA) with `giros_total`; `le_deben` (open facturas and the
  advances expected with no factura) with `le_deben_total`; `por_emitir_count` and the `next_f29`;
* `contador` — `contador.contador` plus `checked_at`;
* `pending_count` — the items above, for the tab's badge.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any

from origenlab_api.v2.case_commands import DEFAULT_PAYMENT_TERMS
from origenlab_api.v2.finance._util import order_owed_original, order_paid_clp, order_paid_on
from origenlab_api.v2.finance.commands import payee_key
from origenlab_api.v2.finance.mi_plata import DOCUMENTS_SQL, document_item
from origenlab_api.v2.finance.calendario import HAS_COST_SQL, all_movements, load_from, load_queries, pronostico
from origenlab_api.v2.finance.contador import ANTICIPO_MIN_NET, contador
from origenlab_api.v2.finance.reads import resumen_from, resumen_queries
from origenlab_api.v2.finance.venta import LIST_DAYS, _load as _load_fichas
from origenlab_api.v2.finance.won_amount import won_net_sql

HORIZON_DAYS = 90
#: Movements are loaded further out than the chart so «le deben» holds every open factura.
LOAD_DAYS = 400
CELL_DAYS = (30, 60, 90)
SII_COMMANDS = ("import_sii_purchases", "import_invoices", "import_sii_giros")

_ANTICIPO_SQL = ("select anticipo_min_net from crm.partner_rule "
                 "where valid_from <= (now() at time zone 'America/Santiago')::date order by valid_from desc limit 1")
_ORDERS_SQL = f"""
select so.id::text as order_id, so.version, so.supplier_name, so.ordered_on, {order_paid_on()} as paid_on, so.currency,
       so.amount_original::float8 as amount_original, so.amount_clp, {order_owed_original()} as owed_original,
       so.amount_clp - {order_paid_clp()} as owed_clp, {order_paid_clp()} as paid_clp, so.expected_arrival_on, so.received_on, so.notes,
       so.opportunity_id::text as case_id, so.quote_id::text as quote_id, o.title, org.name as org_name,
       exists (select 1 from crm.opportunity_document d where d.opportunity_id = so.opportunity_id
                and d.kind = 'supplier_order' and d.removed_at is null) as has_pdf,
       (select coalesce(sum(a.amount_clp), 0) from crm.partner_transfer_allocation a
         where a.supplier_order_id = so.id and a.removed_at is null)::bigint as held_clp
  from crm.supplier_order so
  left join crm.opportunity o on o.id = so.opportunity_id
  left join crm.organization org on org.id = o.organization_id
 where so.removed_at is null and so.amount_clp is not null and so.amount_clp > 0
"""
_PAYEES_SQL = "select id::text as id, supplier_key, details, version from crm.supplier_payee"
_ORDER_DOCUMENTS_SQL = f"select * from ({DOCUMENTS_SQL}) d where d.subject_kind = 'supplier_order'"
_WON_FACTS_SQL = f"""
select o.id::text as case_id, coalesce(org.name || ' · ', '') || o.title as label, {won_net_sql()} as won_net,
       (o.closed_at at time zone 'America/Santiago')::date as won_on, o.payment_terms, o.distributed_on,
       {HAS_COST_SQL} as has_cost,
       exists (select 1 from crm.opportunity_document d where d.opportunity_id = o.id
                and d.kind = 'purchase_order' and d.removed_at is null) as has_oc
  from crm.opportunity o left join crm.organization org on org.id = o.organization_id
  left join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
 where o.stage = 'won' order by o.closed_at desc nulls last
"""
_PURCHASES_SQL = """
select pd.supplier_name || ' · folio ' || pd.folio as label, pd.classification, pd.total_amount as total,
       pd.opportunity_id::text as case_id,
       exists (select 1 from crm.purchase_allocation a where a.purchase_document_id = pd.id and a.removed_at is null) as has_allocation
  from crm.purchase_document pd
"""
_INVOICES_FACTS_SQL = """
select i.client_name || ' · factura ' || i.folio as label, i.doc_type, i.total_amount as total, i.opportunity_id::text as case_id
  from crm.invoice i
"""
# What each case has invoiced, net, all time (notas de crédito subtract): a case won this month may have its advance invoiced earlier.
_FACTURADO_SQL = """
select i.opportunity_id::text as case_id,
       sum(case i.doc_type when 61 then -i.net_amount else i.net_amount end)::bigint as net
  from crm.invoice i
 where i.opportunity_id is not null and i.doc_type in (33, 34, 56, 61)
 group by 1
"""
_SII_READ_SQL = """
select max(completed_at) as read_at from platform.command_receipt
 where status = 'completed' and command_name = any(%(names)s)
"""


def _label(org: str | None, title: str | None) -> str:
    return f"{org} · {title}" if org and title else (title or "Sin venta")


def _days_over(today: date, when: date) -> int:
    return max(0, (today - when).days)


def series_and_cells(today: date, moves: list[dict[str, Any]]) -> dict[str, Any]:
    """The cash line: day 0..90 cumulative balance (an overdue movement counts on today), plus the 30/60/90 cells."""
    effective = [(max(date.fromisoformat(m["date"]), today), 1 if m["direction"] == "entra" else -1, m) for m in moves]
    points = []
    for d in range(HORIZON_DAYS + 1):
        day = today + timedelta(days=d)
        upto = [(s, m) for when, s, m in effective if when <= day]
        points.append({"day": d, "date": day.isoformat(), "balance": sum(s * m["amount_clp"] for s, m in upto),
                       "confirmed": sum(s * m["amount_clp"] for s, m in upto if not m["estimated"])})
    cells = []
    for h in CELL_DAYS:
        until = today + timedelta(days=h)
        entra = sum(m["amount_clp"] for when, s, m in effective if s > 0 and when <= until)
        sale = sum(m["amount_clp"] for when, s, m in effective if s < 0 and when <= until)
        cells.append({"days": h, "until": until.isoformat(), "entra": entra, "sale": sale, "saldo": entra - sale})
    low = min(points, key=lambda p: (p["balance"], p["day"]))
    back = next((p["date"] for p in points if p["day"] > low["day"] and p["balance"] >= 0), None) if low["balance"] < 0 else None
    events = [{"date": when.isoformat(), "label": m["label"], "amount_clp": s * m["amount_clp"], "estimated": m["estimated"],
               "kind": m["kind"]} for when, s, m in effective if when <= today + timedelta(days=HORIZON_DAYS)]
    return {"series": points, "cells": cells,
            "low": {"amount_clp": low["balance"], "on": low["date"], "day": low["day"], "recovers_on": back},
            "events": sorted(events, key=lambda e: (e["date"], e["label"]))}


def goal(meta: dict[str, Any], ganado_mes: list[dict[str, Any]], facturado: dict[str, int]) -> dict[str, Any]:
    """The month's goal: ganado = facturado + sin_facturar, summed from the per-sale rows."""
    sales = sorted(({"case_id": g["opportunity_id"], "label": _label(g["org_name"], g["title"]), "net": int(g["net"]),
                     "facturado_net": min(max(int(facturado.get(g["opportunity_id"], 0)), 0), int(g["net"]))}
                    for g in ganado_mes), key=lambda s: (-s["net"], s["label"]))
    ganado = sum(s["net"] for s in sales)
    fact = sum(s["facturado_net"] for s in sales)
    target = int(meta["meta_net"])
    return {"month": meta["mes"], "meta_net": target, "ganado_net": ganado, "facturado_net": fact,
            "sin_facturar_net": ganado - fact, "pct": round(ganado / target * 100) if target > 0 else 0, "sales": sales,
            "ganado_sin_facturar_total_net": int(meta["ganado_sin_facturar_net"]),
            "en_negociacion_net": int(meta["en_negociacion_net"]), "en_negociacion_count": int(meta["en_negociacion_count"])}


def ganancia_mes(ganado_mes: list[dict[str, Any]], fichas: list[dict[str, Any]]) -> dict[str, Any]:
    """«Ganancia del mes»: the fichas (`venta.ficha`) of the cases won this month, summed; no second profit formula.

    Per sale: `venta_net` (the ficha's sale neto), `costo_net` (its cost neto) and `ganancia_net` (its
    `ganancia_real`: sale minus cost minus the renta reserve). The cost is `real` when the case has supplier
    orders or purchase documents, `estimado` when it is the quote's own estimate. A sale with neither is listed
    in `sin_costo` and is NOT in the sum. `ganancia_net` is the exact sum of `rows`, split in `real_net` +
    `estimado_net`; `pct` is that over the `venta_net` of the rows (what was sold with a known cost)."""
    month = {g["opportunity_id"] for g in ganado_mes}
    rows: list[dict[str, Any]] = []
    sin_costo: list[dict[str, Any]] = []
    for f in fichas:
        if f["case_id"] not in month or f["sale"] is None:
            continue
        label = _label(f["org_name"], f["title"])
        if f["cost"]["kind"] == "sin_costo" or f["ganancia_real"] is None:
            sin_costo.append({"case_id": f["case_id"], "label": label, "venta_net": int(f["sale"]["neto"])})
        else:
            rows.append({"case_id": f["case_id"], "label": label, "venta_net": int(f["sale"]["neto"]),
                         "costo_net": int(f["cost"]["neto"]), "ganancia_net": int(f["ganancia_real"]), "kind": f["cost"]["kind"]})
    rows.sort(key=lambda r: (-r["venta_net"], r["label"]))
    sin_costo.sort(key=lambda r: (-r["venta_net"], r["label"]))
    sold = sum(r["venta_net"] for r in rows)
    total = sum(r["ganancia_net"] for r in rows)
    return {"ganancia_net": total, "venta_net": sold, "pct": round(total / sold * 100) if sold > 0 else 0,
            "real_net": sum(r["ganancia_net"] for r in rows if r["kind"] == "real"),
            "estimado_net": sum(r["ganancia_net"] for r in rows if r["kind"] != "real"),
            "rows": rows, "sin_costo": sin_costo}


def sebastian(today: date, orders: list[dict[str, Any]], capital: dict[str, Any], payees: dict[str, dict[str, Any]] | None = None,
              order_documents: dict[str, list[dict[str, Any]]] | None = None) -> dict[str, Any]:
    """`payees`: where to pay each supplier, by `payee_key` («nosotros»: our own account); `order_documents`: each order's papers."""
    payees, order_documents = payees or {}, order_documents or {}
    groups: dict[tuple[str, date], list[dict[str, Any]]] = defaultdict(list)
    for o in orders:
        if o["paid_on"] is None:
            groups[(o["supplier_name"], o["ordered_on"])].append(o)
    items = []
    for (supplier, ordered_on), parts in groups.items():
        items.append({
            "id": parts[0]["order_id"], "supplier": supplier, "ordered_on": ordered_on.isoformat(),
            "supplier_key": payee_key(supplier), "payee": payees.get(payee_key(supplier)),
            "amount_clp": sum(int(p["owed_clp"]) for p in parts), "overdue_days": _days_over(today, ordered_on),
            "source": "pedido_pdf" if all(p["has_pdf"] for p in parts) else "anotado_a_mano",
            "sin_venta": any(not p["case_id"] for p in parts),
            "held_clp": sum(int(p["held_clp"]) for p in parts),  # Sebastián's money already split to these orders: not asked again
            "parts": [{"order_id": p["order_id"], "version": p["version"], "label": _label(p["org_name"], p["title"]),
                       "case_id": p["case_id"], "quote_id": p["quote_id"], "amount_clp": int(p["owed_clp"]), "total_clp": int(p["amount_clp"]), "paid_clp": int(p["paid_clp"]),
                       "currency": p["currency"], "amount_original": p["owed_original"], "ordered_on": ordered_on.isoformat(),
                       "supplier_name": supplier, "expected_arrival_on": p["expected_arrival_on"] and p["expected_arrival_on"].isoformat(),
                       "received_on": p["received_on"] and p["received_on"].isoformat(), "notes": p["notes"],
                       "documents": order_documents.get(p["order_id"], [])} for p in parts]})
    items.sort(key=lambda i: (i["ordered_on"], -i["amount_clp"], i["supplier"]))
    return {"transferir": items, "transferir_total": sum(i["amount_clp"] - min(i["held_clp"], i["amount_clp"]) for i in items),
            "capital": {**capital, "estimated": True}, "nosotros": payees.get("nosotros")}


def apartar_iva(amount: int, f: dict[str, Any] | None) -> int | None:
    """How much of a cobro to set aside for the IVA: the cobro's share of the sale's «IVA a pagar» (IVA of the sale −
    IVA of its purchases), the same share `reparto.py` uses. None with no ficha, no amount or nothing to pay."""
    if not f or not f["sale"] or not f["iva_a_pagar_venta"] or f["iva_a_pagar_venta"] <= 0:
        return None
    return round(amount * f["iva_a_pagar_venta"] / f["sale"]["total"])


def tatiana(today: date, giros: list[dict[str, Any]], giro_cutoff: date | None, moves: list[dict[str, Any]],
            won: list[dict[str, Any]], fichas: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    ivas = sorted((m for m in moves if m["kind"] == "iva" and not m.get("folio")), key=lambda m: m["date"])
    if giro_cutoff is not None:  # the SII is the truth: only its giros
        giro_items = [{"folio": g["folio"], "label": f"Giro IVA · {g['period']:%Y-%m}", "period": g["period"].isoformat(),
                       "amount_clp": int(g["balance"]), "due_on": g["due_on"].isoformat(),
                       "overdue_days": _days_over(today, g["due_on"]), "estimated": False,
                       "convenio": g.get("convenio"), "convenio_a_mano": bool(g.get("convenio"))} for g in giros]
    else:  # no giro ever imported: the IVA estimates (the overdue ones and the next), flagged
        shown = [m for m in ivas if m["overdue"]] + [m for m in ivas if not m["overdue"]][:1]
        giro_items = [{"folio": None, "label": m["label"], "period": None, "amount_clp": m["amount_clp"], "due_on": m["date"],
                       "overdue_days": _days_over(today, date.fromisoformat(m["date"])), "estimated": True,
                       "convenio": None, "convenio_a_mano": False} for m in shown]
    giro_items.sort(key=lambda g: (g["due_on"], g["label"]))
    deben = [{"kind": "factura", "invoice_id": m["invoice_id"], "invoice_version": m["invoice_version"], "label": m["label"],
              "amount_clp": m["amount_clp"], "due_on": m["date"], "overdue_days": _days_over(today, date.fromisoformat(m["date"])),
              "case_id": m["case_id"], "source": "sii", "falta_factura": False} for m in moves if "invoice_id" in m]
    deben += [{"kind": "anticipo", "invoice_id": None, "invoice_version": None, "label": _label(w["org_name"], w["title"]),
               "amount_clp": int(w["amount"]) // 2, "due_on": w["won_on"].isoformat(), "overdue_days": _days_over(today, w["won_on"]),
               "case_id": w["case_id"], "source": "oc", "falta_factura": True}
              for w in won if (w["payment_terms"] or DEFAULT_PAYMENT_TERMS).startswith("anticipo_50") and not w.get("invoiced")
              and not w.get("advance_received_clp")]
    # Money already in the bank but with no factura yet: a to-do for Tatiana, not a debt (not in `le_deben_total`).
    recibidos = [{"case_id": w["case_id"], "label": _label(w["org_name"], w["title"]), "amount_clp": int(w["advance_received_clp"]),
                  "received_on": w["advance_received_on"].isoformat()}
                 for w in won if w.get("advance_received_clp") and not w.get("invoiced")]
    recibidos.sort(key=lambda r: (r["received_on"], r["label"]))
    by_case = {f["case_id"]: f for f in fichas or []}
    for d in deben:
        d["apartar_iva"] = apartar_iva(d["amount_clp"], by_case.get(d["case_id"]))
    deben.sort(key=lambda d: (d["due_on"], d["label"]))
    upcoming = [m for m in ivas if not m["overdue"]]
    return {"giros": giro_items, "giros_total": sum(g["amount_clp"] for g in giro_items),
            # K2: a «convenio» is a note typed by hand (not in the SII giros file); the SII still shows the whole saldo, so it is inside giros_total
            "giros_convenio_total": sum(g["amount_clp"] for g in giro_items if g["convenio"]),
            "le_deben": deben, "le_deben_total": sum(d["amount_clp"] for d in deben),
            "anticipos_recibidos": recibidos, "por_emitir_count": len(won),
            "next_f29": {"date": upcoming[0]["date"], "amount_clp": upcoming[0]["amount_clp"], "estimated": upcoming[0]["estimated"]}
            if upcoming else None}


def compose_hoy(today: date, *, data: dict[str, Any], moves: list[dict[str, Any]], orders: list[dict[str, Any]],
                meta: dict[str, Any], ganado_mes: list[dict[str, Any]], facturado: dict[str, int],
                sii_read_at: datetime | None, facts: dict[str, list[dict[str, Any]]],
                fichas: list[dict[str, Any]] | None = None, iva_fichas: list[dict[str, Any]] | None = None,
                anticipo_min_net: int = ANTICIPO_MIN_NET, payees: dict[str, dict[str, Any]] | None = None,
                order_documents: dict[str, list[dict[str, Any]]] | None = None) -> dict[str, Any]:
    """`fichas` are the sales of the last 90 days (ganancia del mes); `iva_fichas` add the older sales that still
    have something to collect, only for «aparta para el IVA» (default: `fichas`)."""
    capital = pronostico(today, moves)["capital"]
    seb = sebastian(today, orders, capital, payees, order_documents)
    tat = tatiana(today, data["giros"], data["giro_cutoff"], moves, data["won"], iva_fichas if iva_fichas is not None else fichas)
    read_at = sii_read_at.isoformat() if sii_read_at else None
    return {
        "today": today.isoformat(),
        "sources": [{"key": "sii", "connected": read_at is not None, "read_at": read_at},
                    {"key": "banco", "connected": False, "read_at": None},
                    {"key": "dhl", "connected": False, "read_at": None}],
        "money": {**series_and_cells(today, moves), "meta": goal(meta, ganado_mes, facturado),
                  "ganancia": ganancia_mes(ganado_mes, fichas or [])},
        "sebastian": seb, "tatiana": tat,
        "contador": {**contador(today, {**facts, "moves": moves, "giros": data["giros"], "orders": [
            {"supplier": o["supplier_name"], "ordered_on": o["ordered_on"], "amount_clp": int(o["amount_clp"]),
             "paid_on": o["paid_on"], "case_id": o["case_id"]} for o in orders]}, anticipo_min_net), "checked_at": read_at},
        "pending_count": len(seb["transferir"]) + len(tat["giros"]) + len(tat["le_deben"]) + len(tat["anticipos_recibidos"]),
    }


def read_hoy(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/hoy`: one connection for all the loaders."""
    with repo.one_connection():
        return _read_hoy(repo)


def _read_hoy(repo: Any) -> dict[str, Any]:
    today = repo._today()
    # Everything that needs only `today`, in one round trip: the calendar's inputs, the month's goal and the nine reads of Hoy.
    loaded, resumed = load_queries(today), resumen_queries(today)
    results = repo._batch([*loaded, *resumed, (_ORDERS_SQL, None), (_WON_FACTS_SQL, None), (_PURCHASES_SQL, None),
                           (_INVOICES_FACTS_SQL, None), (_FACTURADO_SQL, None), (_SII_READ_SQL, {"names": list(SII_COMMANDS)}),
                           (_ANTICIPO_SQL, None), (_PAYEES_SQL, None), (_ORDER_DOCUMENTS_SQL, None)], last=False)
    data = load_from(today, results[:len(loaded)])
    resumen = resumen_from(today, results[len(loaded):len(loaded) + len(resumed)], data["param_rows"])
    orders, won, purchases, invoices, facturado_rows, sii_rows, anticipo_rows, payee_rows, doc_rows = results[len(loaded) + len(resumed):]
    payees = {r["supplier_key"]: {"id": r["id"], "details": r["details"], "version": int(r["version"])} for r in payee_rows}
    order_documents: dict[str, list[dict[str, Any]]] = {}
    for d in doc_rows:
        order_documents.setdefault(d["subject_id"], []).append(document_item(d))
    facturado = {r["case_id"]: int(r["net"]) for r in facturado_rows}
    for w in won:
        w["invoiced_net"] = facturado.get(w["case_id"], 0)
    sii_read_at = sii_rows[0]["read_at"]
    anticipo_min_net = int(anticipo_rows[0]["anticipo_min_net"]) if anticipo_rows else ANTICIPO_MIN_NET
    moves, _skipped = all_movements(today, data, LOAD_DAYS)
    # «Aparta para el IVA» needs the ficha of every sale with something to collect, also one won over 90 days ago:
    # one load for those and the last 90 days' sales (the ganancia del mes), told apart by the day they were won.
    recent = {w["case_id"] for w in won if w["won_on"] is not None and w["won_on"] >= today - timedelta(days=LIST_DAYS)}
    owed = {m["case_id"] for m in moves if "invoice_id" in m} | {w["case_id"] for w in data["won"]}
    ids = sorted((recent | owed) - {None})
    every = _load_fichas(repo, None, False, only=ids)[1] if ids else []  # the 2nd and last batch (the rollback rides with it)
    fichas = [f for f in every if f["case_id"] in recent]
    iva_fichas = fichas + [f for f in every if f["case_id"] not in recent]
    facts = {"won": won, "purchases": purchases, "invoices": invoices,
             "fichas": [{"label": _label(f["org_name"], f["title"]), "ganancia_real": f["ganancia_real"], "cost_kind": f["cost"]["kind"]}
                        for f in fichas]}
    return compose_hoy(today, data=data, moves=moves, orders=orders, meta=resumen["meta"], ganado_mes=resumen["ganado_mes"],
                       facturado=facturado, sii_read_at=sii_read_at, facts=facts, fichas=fichas, iva_fichas=iva_fichas,
                       anticipo_min_net=anticipo_min_net, payees=payees, order_documents=order_documents)
