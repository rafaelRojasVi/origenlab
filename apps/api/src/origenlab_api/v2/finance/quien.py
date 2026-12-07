"""«Quién hace qué»: what Sebastián must transfer and what Tatiana must do, in one read (owner request 2026-12-06).

`quien_hace_que` is the pure grouping (no database, no clock); it adds no money formula: the dated movements
come from `calendario.all_movements`, Sebastián's capital from `calendario.pronostico`, and the unpaid supplier
orders from `crm.supplier_order`. Every item is `{kind, label, amount_clp, date, overdue, estimated, case_id}`;
overdue items come first, then by date. The dashboard decides where each kind links to.

* `transferir` (Sebastián): unpaid supplier orders, on their `ordered_on` day (the order has no due day of its own);
* `te_vuelve` (Sebastián): the capital the forecast says he must put up and the day it is back, plus the cobros
  still expected for the cases whose supplier orders are unpaid;
* `emitir_factura` (Tatiana): won cases with no factura yet, on their assumed delivery day;
* `iva` (Tatiana): the SII's real giros (`crm.tax_giro`: balance, due date) and, for the periods not yet
  declared, the overdue IVA estimates and the next one;
* `cobrar` (Tatiana): client cobros already overdue.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from origenlab_api.v2.finance.calendario import (
    DEFAULT_DELIVERY_GAP_DAYS, PRONOSTICO_MONTHS, _load, _month, _next_month, _rows, all_movements, pronostico,
)

_TRANSFER_SQL = """
select so.id::text as order_id, so.supplier_name, so.ordered_on, so.amount_clp, so.opportunity_id::text as case_id,
       o.title, org.name as org_name
  from crm.supplier_order so
  left join crm.opportunity o on o.id = so.opportunity_id
  left join crm.organization org on org.id = o.organization_id
 where so.paid_on is null and so.amount_clp is not null and so.amount_clp > 0
"""


def _item(kind: str, label: str, amount: int, when: date, today: date, case_id: str | None, estimated: bool = False,
          detail: str | None = None) -> dict[str, Any]:
    return {"kind": kind, "label": label, "detail": detail, "amount_clp": amount, "date": when.isoformat(),
            "overdue": when < today, "estimated": estimated, "case_id": case_id}


def _sorted(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(items, key=lambda i: (not i["overdue"], i["date"], -i["amount_clp"], i["label"]))


def quien_hace_que(today: date, orders: list[dict[str, Any]], moves: list[dict[str, Any]],
                   won: list[dict[str, Any]], capital: dict[str, Any]) -> dict[str, Any]:
    transferir = _sorted([
        _item("transferir", o["supplier_name"], int(o["amount_clp"]), o["ordered_on"], today, o["case_id"],
              detail=(f"{o['org_name'] + ' · ' if o['org_name'] else ''}{o['title']}" if o["title"] else "sin caso"))
        for o in orders])
    cases = {o["case_id"] for o in orders if o["case_id"]}
    vuelve = _sorted([
        _item("te_vuelve", m["label"], m["amount_clp"], date.fromisoformat(m["date"]), today, m["case_id"], m["estimated"])
        for m in moves if m["direction"] == "entra" and m["case_id"] in cases])
    emitir = _sorted([
        _item("emitir_factura", f"{w['org_name'] + ' · ' if w['org_name'] else ''}{w['title']}", int(w["amount"]),
              w["expected_delivery_on"] or w["won_on"] + timedelta(days=DEFAULT_DELIVERY_GAP_DAYS), today,
              w["case_id"], estimated=w["expected_delivery_on"] is None)
        for w in won])
    ivas = sorted((m for m in moves if m["kind"] == "iva"), key=lambda m: m["date"])
    # Every real giro (the SII's folio) is listed; of the estimates, the overdue ones and the next one.
    giros = [m for m in ivas if m.get("folio")]
    estimates = [m for m in ivas if not m.get("folio")]
    due = giros + [m for m in estimates if m["overdue"]] + [m for m in estimates if not m["overdue"]][:1]
    iva = _sorted([_item("iva", m["label"], m["amount_clp"], date.fromisoformat(m["date"]), today, None, m["estimated"],
                         detail=f"giro del SII · folio {m['folio']}" if m.get("folio") else None) for m in due])
    cobrar = _sorted([
        _item("cobrar", m["label"], m["amount_clp"], date.fromisoformat(m["date"]), today, m["case_id"])
        for m in moves if m["direction"] == "entra" and m["overdue"]])
    return {
        "today": today.isoformat(),
        "sebastian": {"transferir": transferir, "transferir_total": sum(i["amount_clp"] for i in transferir),
                      "transferir_desde": transferir[0]["date"] if transferir else None,
                      "capital": capital, "te_vuelve": vuelve},
        "tatiana": {"emitir_factura": emitir, "iva": iva, "cobrar": cobrar},
    }


def read_quien_hace_que(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/quien-hace-que`: the block shown on top of every Finanzas tab."""
    today, data = _load(repo)
    end = _month(today)
    for _ in range(PRONOSTICO_MONTHS):
        end = _next_month(end)
    moves, _skipped = all_movements(today, data, (end - today).days)
    with repo._read() as cur:
        cur.execute(_TRANSFER_SQL)
        orders = _rows(cur)
    return quien_hace_que(today, orders, moves, data["won"], pronostico(today, moves)["capital"])
