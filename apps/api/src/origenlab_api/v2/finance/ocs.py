"""«Ventas»: each won case once, with its documents and the 7-step pipeline OC -> repartido.

`group_ocs` is the pure grouping; `pipeline` is the ONE pure rule for the seven step states (see its docstring);
`read_ocs` loads the won cases, the live `crm.opportunity_document` rows of kind `purchase_order` / `supplier_order`
and, for the money, the ficha of each case (`venta.py`: no profit formula lives here). The files are opened through
the case-document URL route.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from origenlab_api.v2.finance.calendario import INVOICE_TOLERANCE
from origenlab_api.v2.finance.venta import _by_case, _es, load_from, load_queries, sale_totals

ALL_DAYS = 36500  # every won case, not just the last 90 days: a sale stays here until it is collected
STEPS = [("oc", "OC recibida"), ("pedido", "Pedido al proveedor"), ("pagado", "Pagado por Sebastián"), ("llego", "Llegó"),
         ("facturado", "Facturado"), ("cobrado", "Cobrado"), ("repartido", "Repartido")]
_SYMBOL = {"USD": "US$", "EUR": "€"}

_CASES_SQL = """
select o.id::text as opportunity_id, o.title, org.name as org_name,
       (o.closed_at at time zone 'America/Santiago')::date as closed_on, o.distributed_on, o.version as case_version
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


def _day(x: Any) -> str | None:
    return x.isoformat() if isinstance(x, date) else (str(x)[:10] if x else None)


def _amount(o: dict[str, Any]) -> str:
    """What is still owed on the order, in its currency (a part payment lowers it)."""
    cur = o["currency"]
    left = float(o["amount_original"]) * (1 - min(int(o.get("paid_clp") or 0) / int(o["amount_clp"]), 1)) if o.get("amount_clp") else float(o["amount_original"])
    return f"${_es(round(left))}" if cur == "CLP" else f"{_SYMBOL.get(cur, cur)} {_es(round(left, 2), 2)}"


_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]


def _short(iso: str) -> str:
    return f"{int(iso[8:10])} {_MONTHS[int(iso[5:7]) - 1]}"


def pipeline(oc_docs: list[dict[str, Any]], so_docs: list[dict[str, Any]], orders: list[dict[str, Any]],
             invoices: list[dict[str, Any]], sale_total: int | None, cobrado: int,
             purchases: list[dict[str, Any]] | None = None, distributed_on: Any = None, cost_real: bool = True,
             factoring: int = 0) -> dict[str, Any]:
    """The seven step states of one won sale, from plain inputs (no database, no clock). Each state is `hecho`,
    `parcial`, `siguiente` or `pendiente`; `falta` is the one next thing, `terminada` says the sale is fully collected.

    1 OC recibida: hecho with a live client OC document, else pendiente.
    2 Pedido al proveedor: hecho with at least one `crm.supplier_order` row, or with `purchases` (the ficha's cost lines that come
      from SII purchase documents, linked to the case or allocated to it: «compra en el SII», dated by the earliest document);
      parcial with only a supplier-order PDF; else pendiente.
    3 Pagado por Sebastián: hecho when every order has `paid_on`, parcial when some do, else pendiente. With no order rows
      there are no dates to read: pendiente, «sin dato».
    4 Llegó: the same with `received_on`. With no order rows and the sale fully invoiced it is hecho, «entregado: ya se facturó
      completo» (inferred, said so in the note); with no order rows and not fully invoiced it is «sin dato».
    5 Facturado: hecho when the facturas add up to the sale total (within `INVOICE_TOLERANCE`; with no known total, any factura),
      parcial when they add up to less (an advance), else pendiente.
    6 Cobrado: hecho when what was collected reaches the sale total (the invoiced total when the sale has none) less
      `factoring`, the discount a factor kept of its ceded facturas (that money never arrives); parcial when something was
      collected, else pendiente.
    7 Repartido: hecho, dated, when the sale has `distributed_on` («Marcar repartida», `case_distributed.py`); else pendiente.

    A step flagged `sin_dato` is never `siguiente` nor the `falta`, and never keeps a sale out of terminada. The first other
    step 1-6 that is not hecho is the one to work on: it becomes `siguiente` when pendiente, stays `parcial` otherwise, and
    `falta` names it (so a later hecho or parcial step makes the earlier «sin dato» ones irrelevant). Step 7 is the
    `siguiente` only once step 6 is hecho: `falta` is then «Marcar la venta repartida» (action `mark_distributed`), or, when
    `cost_real` is false, registering the real cost first (no action: the reparto would be an estimate). A sale is terminada
    when step 6 is hecho (the client paid it all); the reparto is the partners' own last step."""
    purchases = purchases or []
    paid = [o for o in orders if o.get("paid_on")]
    got = [o for o in orders if o.get("received_on")]
    invoiced = sum(int(i["total_amount"]) for i in invoices)
    target = (sale_total if sale_total else invoiced) - factoring
    first = lambda xs, k: min((x[k] for x in xs), default=None)  # noqa: E731
    last = lambda xs, k: max((x[k] for x in xs), default=None)  # noqa: E731

    def step(i: int, state: str, note: str = "", on: Any = None) -> dict[str, Any]:
        return {"key": STEPS[i][0], "label": STEPS[i][1], "state": state, "note": note, "date": _day(on), "sin_dato": note == "sin dato"}

    full = bool(invoices) and invoiced >= (sale_total or 0) - INVOICE_TOLERANCE
    bought = first([p for p in purchases if p.get("issued_on")], "issued_on")

    unpaid = [o for o in orders if not o.get("paid_on")]
    waiting = [o for o in orders if not o.get("received_on")]
    eta = first([o for o in waiting if o.get("expected_arrival_on")], "expected_arrival_on")
    steps = [
        step(0, "hecho", "", first(oc_docs, "attached_at")) if oc_docs else step(0, "pendiente", "sin OC guardada"),
        (step(1, "hecho", (f"{len(orders)} pedidos" if len(orders) > 1 else f"Pedido a {orders[0]['supplier_name']}"), first(orders, "ordered_on"))
         if orders else step(1, "hecho", "compra en el SII", bought) if purchases
         else step(1, "parcial", "PDF guardado, falta registrar el pedido") if so_docs else step(1, "pendiente", "sin pedido registrado")),
        (step(2, "hecho", "", last(paid, "paid_on")) if orders and not unpaid
         else step(2, "parcial", f"{len(paid)} de {len(orders)} pagados" + (f" · falta {_amount(unpaid[0])}" if len(unpaid) == 1 else ""), last(paid, "paid_on")) if paid
         else step(2, "pendiente", (f"falta {_amount(unpaid[0])}" if len(unpaid) == 1 else "") if orders else "sin dato")),
        (step(3, "hecho", "", last(got, "received_on")) if orders and not waiting
         else step(3, "parcial", f"{len(got)} de {len(orders)} llegaron", last(got, "received_on")) if got
         else step(3, "hecho", "entregado: ya se facturó completo") if not orders and full
         else step(3, "pendiente", (f"se espera ~{_short(_day(eta))}" if eta else "") if orders else "sin dato")),
        (step(4, "hecho", f"{len(invoices)} factura{'s' if len(invoices) > 1 else ''}", first(invoices, "issued_on"))
         if full
         else step(4, "parcial", f"${_es(invoiced)} de ${_es(sale_total)}", first(invoices, "issued_on")) if invoices
         else step(4, "pendiente")),
        (step(5, "hecho", f"${_es(cobrado)}", last([i for i in invoices if i.get("paid_on")], "paid_on"))
         if target > 0 and cobrado >= target - INVOICE_TOLERANCE
         else step(5, "parcial", f"${_es(cobrado)} de ${_es(target)}") if cobrado > 0
         else step(5, "pendiente")),
        step(6, "hecho", "", distributed_on) if distributed_on else step(6, "pendiente"),
    ]
    todo = next((i for i in range(6) if steps[i]["state"] != "hecho" and not steps[i]["sin_dato"]), None)
    falta = None
    if todo is not None:
        if steps[todo]["state"] == "pendiente":
            steps[todo]["state"] = "siguiente"
        nxt_inv = next((i for i in invoices if int(i["balance"]) > 0), None)
        text, action = [
            ("Guardar la OC del cliente", "attach_oc"),
            ("Registrar el pedido al proveedor" + (" (ya hay un PDF guardado)" if so_docs else " y guardar su PDF"), None if so_docs else "attach_supplier_order"),
            ("Transferir " + " + ".join(f"{_amount(o)} a {o['supplier_name']}" for o in unpaid) if unpaid else "", "go_hoy"),
            (f"Esperar que llegue el pedido de {waiting[0]['supplier_name']}" if waiting else "", None),
            ((f"Facturar ${_es((sale_total or 0) - invoiced)}" if sale_total else "Emitir la factura") if sale_total is None or invoiced < sale_total else "", None),
            (("Registrar la liquidación del factoring de la factura " + str(next(i["folio"] for i in invoices if int(i.get("cedido_sin_liquidar") or 0) > 0)), "go_facturas")
             if any(int(i.get("cedido_sin_liquidar") or 0) > 0 for i in invoices) else
             (f"Cobrar ${_es(nxt_inv['balance'])} de la factura {nxt_inv['folio']}" if nxt_inv else "Cobrar la venta", "go_hoy" if nxt_inv else None)),
        ][todo]
        falta = {"step": steps[todo]["key"], "text": text, "action": action}
    if falta is None and steps[5]["state"] == "hecho" and not distributed_on:
        steps[6]["state"] = "siguiente"
        falta = ({"step": "repartido", "text": "Marcar la venta repartida", "action": "mark_distributed"} if cost_real else
                 {"step": "repartido", "text": "Registrar el costo real de la venta para poder repartirla", "action": None})
    return {"steps": steps, "falta": falta, "terminada": steps[5]["state"] == "hecho"}


def read_ocs(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/ocs`: every won case, newest first, each with its pipeline, amount and documents."""
    return _read_ocs(repo)


def _read_ocs(repo: Any) -> dict[str, Any]:
    today = repo._today()
    # One batch: the ficha load takes every won case (`opportunity_closed_shape`), and its orders and invoices (results 1 and 4) are the ones the pipeline needs.
    loaded = load_queries(today, None, False, ALL_DAYS)
    results = repo._batch([*loaded, (_CASES_SQL, None), (_DOCS_SQL, None)])
    fichas = load_from(today, False, results[:len(loaded)])
    cases, docs = results[len(loaded):]
    orders, invoices = _by_case(results[1]), _by_case(results[4])
    by_ficha = {f["case_id"]: f for f in fichas}
    items = group_ocs(cases, docs)
    for c in items:
        cid = c["opportunity_id"]
        f = by_ficha.get(cid)
        total = f["sale"]["total"] if f and f["sale"] else None
        c["closed_on"] = c["closed_on"].isoformat() if c["closed_on"] else None
        paid = sum(int(i["paid"]) for i in invoices.get(cid, []))
        cobrado = f["cobrado"] if f else paid  # the ficha's: an advance counts as collected, exactly as the sale drawer says
        c.update(pipeline(c["purchase_orders"], c["supplier_orders"], orders.get(cid, []), invoices.get(cid, []), total, cobrado,
                         [l for l in (f["cost"]["lines"] if f else []) if l.get("kind") in ("compra", "flete", "din")],
                         c["distributed_on"], bool(f) and f["cost"]["kind"] == "real", f.get("factoring_clp", 0) if f else 0))
        c["distributed_on"] = _day(c["distributed_on"])
        c.update({"total_con_iva": total, "ganancia_real": f["ganancia_real"] if f else None, "cost_kind": f["cost"]["kind"] if f else None,
                  "won_amount": f["won_amount"] if f else None,
                  "sin_monto": bool(f) and f["sale"] is None,
                  "cobrado": cobrado, "por_cobrar": f["por_cobrar"] if f else None,
                  "cedido_sin_liquidar": f["cedido_sin_liquidar"] if f else 0})
    return {"items": items, "totals": sale_totals(fichas)}
