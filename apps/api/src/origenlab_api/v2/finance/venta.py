"""«Ficha de la venta»: what one won sale really leaves, and who gets what (owner request 2026-12-04).

`ficha` is the one pure rule (no database, no clock); `read_venta` / `read_ventas` are the thin loaders.
She invoices as a persona natural, so IVA is never profit and the income tax is reserved per sale:

* sale = the won neto of `won_amount.py` (the client's OC when `won_net_override` is set, else the won revision's neto,
  `quotes/economics.py`, CLP quotes only), IVA at the quote's rate; a quote estimate scales with the OC (`won_amount.py`);
* cost («real») = the case's supplier orders (a CLP order is taken with IVA and netted with / 1.19; a
  foreign-currency order is net with no Chilean IVA, valued at the pesos the operator typed, else at the
  dólar observado of the day it was paid, `catalog.fx_rate`) + its share of each SII purchase document
  (`crm.purchase_allocation`, or the document's own `opportunity_id` at 100 %): neto × share, IVA × share.
  A customs declaration (DIN) restates the goods already paid by the supplier order: with an order only its
  IVA counts; without one its neto is the goods cost. Freight and agency documents add their neto. A local
  purchase invoice from a supplier the case has a CLP order with adds nothing: it is that order's invoice.
  A real order replaces the estimated goods only; the estimated import costs stay («mixto») until a real customs or freight document exists;
  a foreign order with neither says so: the profit leaves freight and customs out.
  No orders and no documents: the quote's own estimate when it has a cost on every line («estimado»);
* reserva de renta = the PPM rate of the latest `crm.tax_period` that has one × the sale's neto;
* ganancia real = sale neto − cost neto − reserva;
* Sebastián gets the capital he put up (everything paid to suppliers, IVA included) plus `split_pct` of
  the ganancia (`crm.partner_rule`, default 0.5); Tatiana the rest of the ganancia;
* IVA a pagar de la venta = IVA de la venta − IVA de la compra (an estimate has no IVA de compra: 0).

shortcuts: the sale amount is the quote's / the OC's, never the facturas' — except what the notas de crédito take off (`credited_by_notes`; an OC amount
edited by hand after the credit note is not told apart: the rule is always applied); a purchase
document with no order is not netted against the quote; upgrade when a real case needs them.
"""

from __future__ import annotations

import re
from itertools import combinations
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from origenlab_api.v2.finance._util import _r, order_paid_clp, order_paid_on
from origenlab_api.v2.finance.calendario import INVOICE_TOLERANCE, _INVOICES_SQL, _ORDERS_SQL, _WON_SQL, expected_movements
from origenlab_api.v2.finance.won_amount import estimate_factor, won_total_sql
from origenlab_api.v2.invoices.balance import CESSION_DISCOUNT_SQL, INVOICE_BALANCE_SQL
from origenlab_api.v2.quotes.economics import frozen_economics
from origenlab_api.v2.quotes.inputs import PARAMETERS_SQL, parameters_from

IVA = Decimal("1.19")
DEFAULT_SPLIT = Decimal("0.5")
LIST_DAYS = 90


FX_WINDOW_DAYS = 7  # a stored dólar up to a week before the day still counts as «del día» (weekends, holidays)


def _es(x: Decimal | int | float, decimals: int = 0) -> str:
    """1024.61 -> «1.024,61» (Chilean thousands and decimal marks)."""
    return f"{x:,.{decimals}f}".translate(str.maketrans(",.", ".,"))


def _fx(inp: dict[str, Any], currency: str, day: date | None, warnings: list[str]) -> dict[str, Any] | None:
    """The dólar (or euro) observado of `day`: the newest stored rate on or before it, within FX_WINDOW_DAYS
    («dólar del día»); else the latest stored rate, marked estimated, with a warning; None with no rate at all."""
    rates: dict[date, Decimal] = (inp.get("fx") or {}).get(currency) or {}
    if not rates:
        return None
    if day is not None:
        near = [d for d in rates if d <= day and (day - d).days <= FX_WINDOW_DAYS]
        if near:
            d = max(near)
            return {"currency": currency, "rate": float(rates[d]), "as_of": d.isoformat(), "kind": "dolar_del_dia", "_rate": rates[d]}
    d = max(rates)
    warnings.append(f"sin dólar para esa fecha ({day.isoformat() if day else 'sin fecha'}): se usa el último, {d.isoformat()}")
    return {"currency": currency, "rate": float(rates[d]), "as_of": d.isoformat(), "kind": "estimado", "_rate": rates[d]}


def _order_line(o: dict[str, Any], inp: dict[str, Any], warnings: list[str]) -> dict[str, Any] | None:
    amount = o.get("amount_clp")
    fx = None
    if amount is None and o["currency"] == "CLP":
        amount = _r(o["amount_original"])
    elif amount is None:
        fx = _fx(inp, o["currency"], o.get("paid_on") or o.get("ordered_on"), warnings)
        if fx is not None:
            amount = _r(Decimal(str(o["amount_original"])) * fx["_rate"])
    if amount is None:
        return None
    amount = int(amount)
    symbol = {"USD": "US$", "EUR": "€"}.get(o["currency"], o["currency"])
    if o["currency"] == "CLP":
        net = _r(Decimal(amount) / IVA)
        iva = amount - net
        source = f"pedido {o['supplier_name']} · ${_es(amount)} con IVA"
    else:
        net, iva = amount, 0
        if fx is not None:
            source = (f"pedido {o['supplier_name']} · {symbol} {_es(Decimal(str(o['amount_original'])), 2)} × ${_es(fx['_rate'], 2)}"
                      f" · {'dólar del día' if fx['kind'] == 'dolar_del_dia' else 'dólar estimado'} {fx['as_of']}")
            fx = {k: v for k, v in fx.items() if k != "_rate"}
        else:
            # «pagados» only for an order that was paid; an unpaid typed amount is an estimate of the pesos (K11)
            source = (f"pedido {o['supplier_name']} · {symbol} {_es(Decimal(str(o['amount_original'])), 2)} · "
                      f"{'pesos pagados' if o.get('paid_on') else 'pesos estimados, aún sin pagar'} ${_es(amount)}")
    return {"supplier": o["supplier_name"], "currency": o["currency"], "total": amount, "neto": net, "iva": iva,
            "paid_on": o.get("paid_on"), "received_on": o.get("received_on"), "source": source, "fx": fx, "kind": "pedido"}


def _supplier_key(name: str | None) -> str:
    # shortcut: matches an order to an SII invoice by supplier name only; use the supplier RUT once orders store one.
    return " ".join((name or "").casefold().split())


def shared_part(total: int, before: Decimal, share: Decimal) -> int:
    """The part of `total` that a share takes: the DIFFERENCE of the running rounded totals, so the shares of one document
    add up to its whole to the peso."""
    return _r(total * (before + share)) - _r(total * before)


def cobrado(paid: int, advance: int) -> int:
    """What a sale has collected: the payments recorded on its facturas PLUS the advance that is still on its own (`crm.opportunity.advance_received_*`).

    THE rule («Ventas», «Mi plata», the reparto, the panel): different money adds. An advance that was already typed as a payment of its factura is
    the same money: it must not be recorded twice. The two ways to say so are «Ligar el anticipo a la factura» (`link-advance-to-invoice`: the advance
    becomes the factura's first payment, with its own day, and stops being a separate figure) or «Quitar» the advance. Until then an advance and a payment
    of the SAME amount only warn («revisar», see `ficha`): a heuristic may warn, only certainty changes a number. Never the larger of the two: that
    hid the rest of a factura issued in full after a 50 % advance."""
    return paid + advance


#: One live `crm.purchase_allocation` row per case, with the share already given to the cases before it (ordered like `_ALLOCATIONS_SQL`).
DOC_SHARES_SQL = """
select a.purchase_document_id::text as document_id, a.opportunity_id::text as case_id, o.title as case_title, org.name as org_name, a.share,
       coalesce(sum(a.share) over (partition by a.purchase_document_id order by a.opportunity_id
                                   rows between unbounded preceding and 1 preceding), 0) as share_before
  from crm.purchase_allocation a join crm.opportunity o on o.id = a.opportunity_id
  left join crm.organization org on org.id = o.organization_id
 where a.removed_at is null order by a.purchase_document_id, a.opportunity_id
"""


def _doc_line(d: dict[str, Any]) -> dict[str, Any]:
    """One purchase document's share of a case. A customs declaration (DIN) states CIF (goods + freight +
    insurance) + duty: its whole neto is the cost, and the foreign order's goods are inside it (`_cost` zeroes
    that order line); its IVA is a purchase IVA (recovered). Whether a local purchase invoice is the invoice of one of the
    case's orders is decided in `_cost`, never by the supplier name alone."""
    share = Decimal(str(d.get("share", 1)))
    sign = -1 if d["doc_type"] == 61 else 1
    # Shared documents take the DIFFERENCE of the running rounded totals, so the cases add up to the whole to the peso.
    before = Decimal(str(d.get("share_before", 0)))
    neto = sign * shared_part(int(d["net_amount"]), before, share)
    iva = sign * shared_part(int(d["vat_recoverable"]), before, share)
    note = ""
    if d.get("classification") == "importacion":
        note = " · valor aduanero (mercadería, flete, seguro y arancel)"
    label = {"importacion": "DIN", "flete": "flete"}.get(d.get("classification") or "", "compra")
    pct = f" · {_es(share * 100, 0 if share * 100 == int(share * 100) else 1)} %"
    return {"supplier": d["supplier_name"], "currency": "CLP", "total": neto + iva, "neto": neto, "iva": iva,
            "paid_on": None, "received_on": None, "share": float(share),
            "kind": {"importacion": "din", "flete": "flete"}.get(d.get("classification") or "", "compra"),
            "issued_on": d["issued_on"].isoformat() if d.get("issued_on") else None,
            "source": f"{d['supplier_name']} {label} folio {d['folio']}{pct}{note}" if d.get("folio") else f"{d['supplier_name']} {label}{pct}{note}"}


def _tol(d: dict[str, Any]) -> int:
    # A whole document is exact. A shared one: 3 pesos of per-column rounding, plus what a share stored to 4 decimals can
    # move (half a ten-thousandth of the document), because the order was typed from the true proportion.
    if Decimal(str(d.get("share", 1))) >= 1:
        return 0
    return 3 + int((int(d["net_amount"]) + int(d["vat_recoverable"])) * Decimal("0.00005"))


def _drop(line: dict[str, Any]) -> None:
    line.update(total=0, neto=0, iva=0, incluido_en="pedido", source=line["source"] + " · factura del pedido: ya cuenta en el pedido")


def pair_invoices(open_orders: list[tuple[dict[str, Any], int]],
                  docs: list[tuple[dict[str, Any], int]], distinta: set[tuple[Any, Any]]
                  ) -> tuple[list[tuple[dict[str, Any], list[dict[str, Any]]]], list[tuple[dict[str, Any], int]], list[tuple[dict[str, Any], int]]]:
    """THE rule that says which local purchase invoices restate which CLP orders of one case (`_cost` here, «Gastos» and
    «Facturas de compra» in `gastos.py`). `open_orders`: the CLP orders of the case no person has linked yet, with their total
    with IVA (an order a person linked to its invoice is settled: the supplier's other invoices are other purchases);
    `docs`: (document, neto + IVA of the case's share) of the unlinked mercadería. Returns (the (order, invoices) pairs
    that are certain, the invoices left, the orders left).

    An invoice replaces an order (the order, taken with IVA, already holds its neto and IVA) only when it is certainly that
    order: its folio (5+ digits, a whole number) in the order's note, or the same supplier and the EXACT same total; several
    invoices of the supplier that add up exactly to the order replace it together. Anything near only asks for a review and
    counts both: a heuristic may warn, only certainty changes a number. One order per invoice, one invoice per order.
    shortcut: orders carry no supplier RUT, so the name (spelling-tolerant: case and spaces) stands in for it."""
    open_orders = list(open_orders)
    asking = {_supplier_key(o["supplier_name"]) for o, _ in open_orders}
    hits: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []
    pending: list[tuple[dict[str, Any], int]] = []
    for d, total in docs:
        same = lambda o: _supplier_key(o["supplier_name"]) == _supplier_key(d.get("supplier_name"))  # noqa: E731
        if _supplier_key(d.get("supplier_name")) not in asking:
            continue
        mine = [(o, ot) for o, ot in open_orders if same(o) and (o.get("id"), d.get("id")) not in distinta]
        if not mine and any(same(o) for o, _ in open_orders):
            continue  # a person decided they are not the same purchase: both count, nothing to review
        folio = str(d.get("folio") or "")
        hit = next(((o, ot) for o, ot in mine if len(folio) >= 5
                    and re.search(rf"(?<!\d)(?<!\d[-/.,]){folio}(?![-/.,]?\d)", o.get("notes") or "")), None) \
            or next(((o, ot) for o, ot in mine if abs(total - ot) <= _tol(d)), None)
        if hit is None:
            pending.append((d, total))
            continue
        open_orders.remove(hit)
        hits.append((hit[0], [d]))
    for o, order_total in list(open_orders):
        mine = [(d, total) for d, total in pending if _supplier_key(d.get("supplier_name")) == _supplier_key(o["supplier_name"])
                and (o.get("id"), d.get("id")) not in distinta]
        sums = [c for n in range(2, min(len(mine), 8) + 1) for c in combinations(mine, n)
                if abs(sum(total for _, total in c) - order_total) <= sum(_tol(d) for d, _ in c)]
        if len(sums) == 1:  # two different exact sums would be a guess
            open_orders.remove((o, order_total))
            hits.append((o, [d for d, _ in sums[0]]))
            pending = [p for p in pending if p not in sums[0]]
    return hits, pending, open_orders


def _cost(inp: dict[str, Any], warnings: list[str], reviews: list[dict[str, Any]]) -> dict[str, Any]:
    lines: list[dict[str, Any]] = []
    order_lines: list[dict[str, Any] | None] = []
    for o in inp["orders"]:
        line = _order_line(o, inp, warnings)
        order_lines.append(line)
        if line is None:
            warnings.append(f"el pedido a {o['supplier_name']} no tiene monto en pesos; no se cuenta")
        else:
            lines.append(line)
    docs = [*inp["docs"], *inp.get("allocations", [])]
    # A person's link (`crm.supplier_order_document`) decides before any guess: a linked invoice or customs document replaces
    # exactly the goods of the orders linked to it (what was paid to the supplier stays in `pagado`); «distinta» says the pair
    # is NOT the same purchase. Anything unlinked keeps the guesses below, with their «revisar» warning.
    doc_ids = {d["id"] for d in docs if d.get("id")}
    order_line = {o["id"]: line for o, line in zip(inp["orders"], order_lines, strict=True) if line is not None and o.get("id")}
    settled_orders: set[str] = set()
    settled_docs: set[str] = set()
    distinta: set[tuple[str, str]] = set()
    for link in inp.get("links") or []:
        o_id, d_id = link["supplier_order_id"], link["purchase_document_id"]
        if link["kind"] == "distinta":
            distinta.add((o_id, d_id))
        elif o_id in order_line:
            if d_id not in doc_ids:
                warnings.append(f"revisar: el pedido a {order_line[o_id]['supplier']} está enlazado a un documento que no es de este caso; se cuenta el pedido")
                continue
            settled_docs.add(d_id)
            if o_id not in settled_orders:
                settled_orders.add(o_id)
                line = order_line[o_id]
                line.update(pagado=line["total"], total=0, neto=0, iva=0, incluido_en="factura" if link["kind"] == "factura" else "aduana",
                            source=line["source"] + (" · reemplazado por su factura (enlazada)" if link["kind"] == "factura" else " · ya cuenta en el valor aduanero (enlazado)"))
    dins = [d for d in docs if d.get("classification") == "importacion" and d.get("id") not in settled_docs]
    foreign_pairs = [(o, line) for o, line in zip(inp["orders"], order_lines, strict=True)
                     if line is not None and line["currency"] != "CLP" and o.get("id") not in settled_orders
                     and not any((o.get("id"), d.get("id")) in distinta for d in dins)]
    foreign = [line for _, line in foreign_pairs]
    if dins and foreign:
        # shortcut: no order<->DIN link in the schema. The DIN's neto (CIF + duty) holds the foreign goods only when it is
        # the case's one DIN, allocated in full and at least as big as the goods; any other shape keeps both and warns.
        # Upgrade when orders can point at their customs document.
        only = dins[0] if len(dins) == 1 else None
        if only is not None and Decimal(str(only.get("share", 1))) == 1 and int(only["net_amount"]) >= sum(x["neto"] for x in foreign):
            for line in foreign:
                line.update(pagado=line["total"], total=0, neto=0, iva=0, incluido_en="aduana", source=line["source"] + " · ya cuenta en el valor aduanero")
        else:
            warnings.append("revisar: pedido y aduana pueden estar contando lo mismo")
            reviews.append({"kind": "aduana",
                            "orders": [{"id": o.get("id"), "supplier": o["supplier_name"], "total": line["total"]} for o, line in foreign_pairs],
                            "documents": [{"id": d.get("id"), "folio": d.get("folio"),
                                           "total": int(d["net_amount"]) + int(d["vat_recoverable"])} for d in dins]})
    # `docs` are documents linked to the whole case (share 1); `allocations` carry their own share.
    doc_lines = [(d, _doc_line(d)) for d in docs]
    lines += [line for _, line in doc_lines]
    # An invoice replaces an order (the order, taken with IVA, already holds its neto and IVA) only when it is certainly that
    # order: its folio (5+ digits, a whole number) in the order's note, or the same supplier and the EXACT same total; several
    # invoices of the supplier that add up exactly to the order replace it together. Anything near only asks for a review and
    # counts both: a heuristic may warn, only certainty changes a number. One order per invoice, one invoice per order.
    # shortcut: orders carry no supplier RUT, so the name (spelling-tolerant: case and spaces) stands in for it.
    clp_orders = [(o, line["total"]) for o, line in zip(inp["orders"], order_lines, strict=True) if line is not None and o.get("currency") == "CLP"]
    open_orders = [(o, total) for o, total in clp_orders if o.get("id") not in settled_orders]
    line_of = {id(d): line for d, line in doc_lines}
    candidates = [(d, line["neto"] + line["iva"]) for d, line in doc_lines
                  if d.get("classification") in (None, "mercaderia") and line["neto"] + line["iva"] != 0 and d.get("id") not in settled_docs]
    hits, pending, open_orders = pair_invoices(open_orders, candidates, distinta)
    for _, ds in hits:
        for d in ds:
            _drop(line_of[id(d)])
    for d, _ in pending:
        warnings.append(f"revisar: ¿esta factura es el mismo pedido? ({d['supplier_name']}" + (f" folio {d['folio']})" if d.get("folio") else ")"))
    # The ids a screen (or a later explicit order<->document link) needs to settle each open order with the invoices left.
    for o, order_total in open_orders:
        docs_left = [(d, total) for d, total in pending if _supplier_key(d.get("supplier_name")) == _supplier_key(o["supplier_name"])
                     and (o.get("id"), d.get("id")) not in distinta]
        if docs_left:
            reviews.append({"order": {"id": o.get("id"), "supplier": o["supplier_name"], "total": order_total},
                            "documents": [{"id": d.get("id"), "folio": d.get("folio"), "total": total} for d, total in docs_left]})
    est = inp["estimate"]
    if lines:
        kind = "real"
        # A real order replaces the estimated GOODS only: the quote's estimated import costs stay until a real customs or freight
        # document of the case exists. They are the quote's expense lines, so a quote line without a cost does not void them.
        landed = any(d.get("classification") in ("importacion", "flete") for d in docs)
        if est is not None and est["import_costs"] and not landed:
            kind = "mixto"
            lines.append({"supplier": "Gastos de importación (estimado)", "currency": "CLP", "total": int(est["import_costs"]), "neto": int(est["import_costs"]),
                          "iva": 0, "paid_on": None, "received_on": None, "source": "Gastos de importación (estimado)", "kind": "est_import"})
            warnings.append("falta el costo real de importación: se cuenta el estimado de la cotización hasta que llegue la aduana o el flete")
        elif not landed and any(x is not None and x["currency"] != "CLP" for x in order_lines):
            warnings.append("falta el flete y la aduana: la cotización no los estima y aún no hay documento; la ganancia no los descuenta")
    elif inp["estimate"] is not None and inp["estimate"]["coverage"] == "full":
        e = inp["estimate"]
        kind = "estimado"
        for label, line_kind, amount in (("Productos (estimado)", "est_producto", e["product_cost"]), ("Gastos de importación (estimado)", "est_import", e["import_costs"])):
            if amount:
                lines.append({"supplier": label, "currency": "CLP", "total": int(amount), "neto": int(amount), "iva": 0,
                              "paid_on": None, "received_on": None, "source": label, "kind": line_kind})
        warnings.append("costo estimado de la cotización: sin IVA de compra, el IVA a pagar es el máximo")
        if e.get("scaled"):
            warnings.append("el costo estimado se escaló al monto de la OC: la cotización lo calculó para menos unidades")
    else:
        warnings.append("sin costo de proveedor: ni pedidos, ni facturas de compra, ni costo completo en la cotización")
        return {"kind": "sin_costo", "neto": None, "iva": None, "total": None, "lines": []}
    # The discount a factoring company kept of a ceded invoice: a real cost of the sale (exempt, no IVA), never capital Sebastián put up
    # and never part of what was collected (`ventas_facturas.cesion`).
    lines += [{"supplier": f"Factoring · {f['factor_name']}", "currency": "CLP", "total": int(f["discount"]), "neto": int(f["discount"]), "iva": 0,
               "paid_on": f["paid_on"], "received_on": None, "source": f"Descuento de la cesión de la factura {f['folio']}", "kind": "factoring"}
              for f in inp.get("factoring") or []]
    neto, iva = sum(x["neto"] for x in lines), sum(x["iva"] for x in lines)
    return {"kind": kind, "neto": neto, "iva": iva, "total": neto + iva, "lines": lines}


def _timeline(inp: dict[str, Any], cost: dict[str, Any]) -> list[dict[str, Any]]:
    steps: list[tuple[date, str, str, bool, int | None]] = []
    if inp.get("oc_on"):
        steps.append((inp["oc_on"], "oc", "Llegó la orden de compra", False, None))
    if inp.get("closed_on"):
        steps.append((inp["closed_on"], "ganada", "Venta ganada", False, None))
    for line in cost["lines"]:
        if line["paid_on"]:
            steps.append((line["paid_on"], "pago_proveedor", f"Pagado a {line['supplier']}", False, line.get("pagado", line["total"])))
        if line["received_on"]:
            steps.append((line["received_on"], "llegada", f"Llegó de {line['supplier']}", False, None))
    for o in inp["orders"]:
        if not o.get("received_on") and o.get("expected_arrival_on"):
            steps.append((o["expected_arrival_on"], "llegada", f"Llegada esperada de {o['supplier_name']}", True, None))
    paid_by_invoice: dict[str, int] = {}
    for p in inp["payments"]:
        paid_by_invoice[p["invoice_id"]] = paid_by_invoice.get(p["invoice_id"], 0) + 1
        steps.append((p["paid_on"], "cobro", "Cobrado", False, int(p["amount"])))
    for i in inp["invoices"]:
        steps.append((i["issued_on"], "factura", f"Factura {i['folio']}", False, int(i["total_amount"])))
        if i["paid_on"] and int(i["paid"]) > 0 and not paid_by_invoice.get(i["invoice_id"]):
            steps.append((i["paid_on"], "cobro", f"Factura {i['folio']} marcada pagada", False, int(i["paid"])))
    case = inp["case"]
    if case.get("advance_received_clp"):  # an advance is money received even with no factura: the line says its amount
        steps.append((case["advance_received_on"], "anticipo", "Anticipo recibido", False, int(case["advance_received_clp"])))
    for m in inp.get("movements") or []:
        if m["direction"] == "entra":
            steps.append((date.fromisoformat(m["date"]), "cobro_esperado", "Cobro esperado", bool(m["estimated"]),
                          int(m["amount_clp"])))
    steps.sort(key=lambda s: s[0])
    return [{"date": d.isoformat(), "kind": k, "label": t, "estimated": e, "amount": a} for d, k, t, e, a in steps]


def credited_by_notes(invoices: list[dict[str, Any]]) -> int:
    """What the notas de crédito take off the sale, con IVA: for each factura, total_amount − billed. A factura annulled in full (billed 0) while another factura of
    the same sale has the same total_amount and was issued on or after it is a RE-ISSUE and lowers nothing; every other credit is a refund. The one rule every
    reader of the sale amount follows (the ficha lowers the sale with it; Ventas, Resumen and the split all read the ficha)."""
    total = 0
    for i in invoices:
        if i.get("billed") is None:
            continue
        credit = int(i["total_amount"]) - int(i["billed"])
        if credit <= INVOICE_TOLERANCE:
            continue
        if int(i["billed"]) == 0 and any(o is not i and (o.get("billed") is None or int(o["billed"]) > 0) and int(o["total_amount"]) == int(i["total_amount"]) and o["issued_on"] >= i["issued_on"] for o in invoices):
            continue
        total += credit
    return total


def ficha(inp: dict[str, Any]) -> dict[str, Any]:
    """One sale's ficha from plain inputs (see the module docstring); every amount is whole CLP."""
    warnings: list[str] = []
    reviews: list[dict[str, Any]] = []
    case = inp["case"]
    out: dict[str, Any] = {"case_id": case["id"], "title": case["title"], "org_name": case["org_name"],
                           "closed_on": inp["closed_on"].isoformat() if inp.get("closed_on") else None,
                           # «Marcar repartida» (`case_distributed.py`): the day the profit was shared out, else None.
                           "distributed_on": case["distributed_on"].isoformat() if case.get("distributed_on") else None,
                           # What each partner took that day (stored by the command): a later cost changes the ficha, not this.
                           "distributed": {"sebastian": case.get("distributed_sebastian"), "tatiana": case.get("distributed_tatiana")}
                           if case.get("distributed_on") else None}
    sale_net = inp["sale_net"]
    credited = credited_by_notes(inp["invoices"])
    out["won_amount"] = {"quoted_net": inp.get("quoted_net"), "oc_net": inp.get("won_net_override"),
                         "case_version": case.get("case_version")}
    # The cost needs no sale: a historical-import quote (no currency, no net) with live allocations still has its real lines.
    cost = _cost(inp, warnings, reviews)
    if sale_net is None:
        warnings.append(f"cotización en {inp['quote_currency']}: no se calcula")
        sale = None
    else:
        rate = inp["tax_rate"] if inp["tax_rate"] is not None else Decimal("0.19")
        if credited > INVOICE_TOLERANCE:  # neto and IVA fall in the same proportion as the total (an exempt sale: neto only); never below 0
            old_total = sale_net + _r(sale_net * rate)
            sale_net = _r(Decimal(sale_net) * max(old_total - credited, 0) / old_total)
            warnings.append(f"La venta bajó ${_es(min(credited, old_total))} con IVA por nota(s) de crédito")
        iva = _r(sale_net * rate)
        sale = {"neto": sale_net, "iva": iva, "total": sale_net + iva}
    ppm = inp["ppm_rate"]
    if ppm is None:
        warnings.append("sin tasa PPM registrada: la reserva de renta es 0")
    reserva = _r(sale_net * ppm) if (sale_net is not None and ppm is not None) else 0
    ganancia = split = None
    factoring = sum(int(f["discount"]) for f in inp.get("factoring") or [])  # not from the cost lines: a sale with no cost has none
    out["factoring_clp"] = factoring
    if sale is not None and cost["neto"] is not None:
        ganancia = sale["neto"] - cost["neto"] - reserva
        pct = inp["split_pct"]
        half_seba = _r(ganancia * pct)
        # «capital» is what he is owed back for this sale; «capital_puesto» only what was already paid to suppliers.
        puesto = sum(line.get("pagado", line["total"]) for line in cost["lines"] if line.get("paid_on") and line.get("kind") != "factoring") if cost["kind"] in ("real", "mixto") else 0
        split = {"sebastian": {"capital": cost["total"] - factoring, "capital_puesto": puesto, "mitad": half_seba,
                               "total": cost["total"] + half_seba},
                 "tatiana": {"mitad": ganancia - half_seba}}
    invoiced = sum(int(i["billed"] if i.get("billed") is not None else i["total_amount"]) for i in inp["invoices"])  # after notas de crédito: an annulled factura invoices nothing
    paid = sum(int(i["paid"]) for i in inp["invoices"])
    advance = int(case.get("advance_received_clp") or 0)
    collected = cobrado(paid, advance)
    if not inp["invoices"]:
        warnings.append("faltan facturas: aún no hay factura de esta venta")
        por_cobrar = sale["total"] if sale else None
    else:
        por_cobrar = sum(int(i["balance"]) for i in inp["invoices"])
        if sale is not None and invoiced < sale["total"] - INVOICE_TOLERANCE:
            warnings.append("faltan facturas: lo facturado es menos que el total de la venta")
            por_cobrar += sale["total"] - invoiced
    if advance and por_cobrar is not None:
        por_cobrar = max(por_cobrar - advance, 0)  # the advance is money in hand that no factura shows
    # The advance and a payment of the same amount may be one and the same money typed twice: say so (nothing changes until a person links or removes it).
    same = next((p for p in inp["payments"] if advance and int(p["amount"]) == advance), None)
    if same is not None:
        folio = next((i["folio"] for i in inp["invoices"] if i["invoice_id"] == same["invoice_id"]), None)
        warnings.append(f"revisar: el anticipo y un cobro de la factura {folio} son del mismo monto; si es la misma plata, liga el anticipo a esa factura o quítalo (hoy se cuentan los dos)")
    # What the screen needs to word the state without guessing (L6): a cost line that is only «in» another document, and whether the
    # profit is final (a real cost, every line paid, everything collected) or still an estimate.
    pending_cost = [x for x in cost["lines"] if x.get("kind") in ("est_producto", "est_import") or (x.get("kind") == "pedido" and x["total"] and not x.get("paid_on"))]
    # The discount a factor kept never arrives (it is already a cost line): the same rule as `reparto._collectable`.
    fully_collected = sale is not None and collected >= sale["total"] - factoring - INVOICE_TOLERANCE
    out.update({
        "sale": sale, "cost": cost,
        "ganancia_final": ganancia is not None and cost["kind"] == "real" and not pending_cost and fully_collected,
        "estado_cobro": "completo" if fully_collected else "parcial" if collected else "nada",
        "estado_factura": "sin_factura" if not inp["invoices"] else "parcial" if invoiced < (sale["total"] if sale else invoiced) - INVOICE_TOLERANCE else "completa",
        "iva_a_pagar_venta": None if sale is None or cost["iva"] is None else sale["iva"] - cost["iva"],
        "renta": {"rate": None if ppm is None else float(ppm), "reserva": reserva},
        "ganancia_real": ganancia, "split_pct": float(inp["split_pct"]),
        "sebastian": split and split["sebastian"], "tatiana": split and split["tatiana"],
        "cobrado": collected, "por_cobrar": por_cobrar, "facturado": invoiced,  # with IVA, as `sale.total`
        "cedido_sin_liquidar": sum(int(i.get("cedido_sin_liquidar") or 0) for i in inp["invoices"]),  # sold, ceded, the factor has paid nothing yet
        "advance_received": {"on": case["advance_received_on"].isoformat(), "clp": advance} if advance else None,
        "timeline": _timeline(inp, cost) if inp.get("movements") is not None else [],
        "warnings": warnings, "reviews": reviews,
        # The person's decisions this cost followed: `kind` factura / aduana (linked) or distinta (not the same purchase).
        "links": [{k: l[k] for k in ("id", "supplier_order_id", "purchase_document_id", "kind")} for l in inp.get("links") or []],
    })
    return out


# -- loaders -------------------------------------------------------------------

# The list keeps a case past the 90 days while money is still owed on it — an open invoice, or less invoiced than it sold for
# (nothing invoiced yet, or only an advance) — or when it was won on/after the accounts' start day (the first `crm.partner_rule`),
# so a sale is never dropped while it has something to collect and the cards keep matching Facturas.
_WON_WHERE = f"""o.stage = 'won' and (%(id)s::uuid is null or o.id = %(id)s::uuid)
   and (%(only)s::text[] is null or o.id::text = any(%(only)s))
   and (%(id)s::uuid is not null or %(only)s::text[] is not null
        or (o.closed_at at time zone 'America/Santiago')::date >= %(since)s::date
        or (o.closed_at at time zone 'America/Santiago')::date >= (select min(valid_from) from crm.partner_rule)
        or exists (select 1 from ({INVOICE_BALANCE_SQL}) b join crm.invoice bi on bi.id = b.invoice_id
                    where bi.opportunity_id = o.id and b.balance > 0)
        or coalesce((select sum(case when bi.doc_type = 61 then -bi.total_amount else bi.total_amount end) from crm.invoice bi
                      where bi.opportunity_id = o.id and bi.doc_type in (33, 34, 61)), 0)
           < (select {won_total_sql("o", "qr")} from crm.quote_revision qr
               where qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no) - {INVOICE_TOLERANCE})"""
_CASES_SQL = f"""
select o.id::text as id, o.title, org.name as org_name, o.won_quote_id::text as quote_id,
       (o.closed_at at time zone 'America/Santiago')::date as closed_on,
       qr.id::text as revision_id, qr.quote_currency, qr.tax_rate, qr.tax_base, qr.expense_allocation_mode,
       o.won_net_override, o.version as case_version, o.distributed_on, o.distributed_sebastian, o.distributed_tatiana,
       o.advance_received_on, o.advance_received_clp
  from crm.opportunity o
  left join crm.organization org on org.id = o.organization_id
  left join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
 where {_WON_WHERE}
 order by o.closed_at desc
"""
# The cases the statements below belong to, as a subquery: they need no round trip to learn the ids from the cases read.
_CASE_IDS = f"array(select o.id::text from crm.opportunity o where {_WON_WHERE})"
_REVISION_IDS = ("array(select qr.id::text from crm.opportunity o join crm.quote_revision qr "
                 f"on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no where {_WON_WHERE})")
# The person's order <-> document links of the cases' orders (a link is read by the case that holds the order; the document
# must also be one of that case's, see `_cost`).
_LINKS_SQL = """
select l.id::text as id, l.supplier_order_id::text as supplier_order_id, l.purchase_document_id::text as purchase_document_id,
       l.kind, so.opportunity_id::text as case_id
  from crm.supplier_order_document l join crm.supplier_order so on so.id = l.supplier_order_id
 where l.removed_at is null and so.opportunity_id::text = any(%(ids)s) order by l.linked_at
"""
_LINES_SQL = "select l.* from crm.quote_line l where l.quote_revision_id::text = any(%(ids)s) order by l.quote_revision_id, l.line_no"
_ORDERS_BY_CASE_SQL = f"""
select id::text as id, opportunity_id::text as case_id, supplier_name, notes, currency, amount_original, amount_clp, {order_paid_clp('so')} as paid_clp, ordered_on, {order_paid_on('so')} as paid_on,
       received_on, expected_arrival_on
  from crm.supplier_order so where removed_at is null and opportunity_id::text = any(%(ids)s) order by ordered_on
"""
_DOCS_SQL = """
select d.id::text as id, d.opportunity_id::text as case_id, d.doc_type, d.supplier_name, d.folio, d.classification, d.net_amount, d.vat_recoverable, d.issued_on
  from crm.purchase_document d
 where d.opportunity_id::text = any(%(ids)s)
   and not exists (select 1 from crm.purchase_allocation a where a.purchase_document_id = d.id and a.removed_at is null)
"""
_ALLOCATIONS_SQL = """
select * from (
  select d.id::text as id, a.opportunity_id::text as case_id, a.share, d.doc_type, d.supplier_name, d.folio, d.classification,
         d.net_amount, d.vat_recoverable, d.issued_on,
         coalesce(sum(a.share) over (partition by a.purchase_document_id order by a.opportunity_id
                                     rows between unbounded preceding and 1 preceding), 0) as share_before
    from crm.purchase_allocation a join crm.purchase_document d on d.id = a.purchase_document_id
   where a.removed_at is null) x
 where x.case_id = any(%(ids)s)
 order by x.issued_on, x.folio
"""
# One row per day and currency, a manual rate before Banco Central, BDE before mindicador (as `quotes/inputs.py`).
_FX_SQL = """
select distinct on (currency, rate_date) currency, rate_date, clp_per_unit
  from catalog.fx_rate
 order by currency, rate_date, (source = 'manual') desc, (provider = 'bde') desc, created_at desc, id desc
"""
_INVOICES_BY_CASE_SQL = f"""
with invoice_balance as ({INVOICE_BALANCE_SQL})
select i.opportunity_id::text as case_id, i.id::text as invoice_id, i.folio, i.issued_on, i.paid_on,
       i.total_amount, b.billed, b.paid, b.balance, b.cedido_sin_liquidar
  from crm.invoice i join invoice_balance b on b.invoice_id = i.id
 where i.opportunity_id::text = any(%(ids)s)
"""
_PAYMENTS_SQL = """
select i.opportunity_id::text as case_id, p.invoice_id::text as invoice_id, p.paid_on, p.amount
  from crm.invoice_payment p join crm.invoice i on i.id = p.invoice_id
 where p.removed_at is null and i.doc_type in (33, 34) and i.opportunity_id::text = any(%(ids)s)
"""
# What the factor kept of each ceded invoice that already has a payout: amount ceded less what it paid and still retains. It is a cost of the sale.
_FACTORING_SQL = f"""
with d as ({CESSION_DISCOUNT_SQL})
select i.opportunity_id::text as case_id, i.folio, d.factor_name, d.paid_on, d.discount
  from d join crm.invoice i on i.id = d.invoice_id where i.opportunity_id::text = any(%(ids)s)
"""
_OC_SQL = """
select opportunity_id::text as case_id, min((attached_at at time zone 'America/Santiago')::date) as oc_on
  from crm.opportunity_document
 where kind = 'purchase_order' and removed_at is null and opportunity_id::text = any(%(ids)s) group by 1
"""
_PPM_SQL = ("select ppm_rate from crm.tax_period where ppm_rate is not null "
            "and period <= date_trunc('month', (now() at time zone 'America/Santiago')::date) order by period desc limit 1")
_SPLIT_SQL = "select split_pct from crm.partner_rule where valid_from <= (now() at time zone 'America/Santiago')::date order by valid_from desc limit 1"


# `_FX_SQL` only when a live order of the cases is in another currency with no pesos yet (the only case that reads it).
_FX_IF_NEEDED_SQL = (f"select * from ({_FX_SQL}) fx where exists (select 1 from crm.supplier_order so where so.removed_at is null "
                     f"and so.currency <> 'CLP' and so.amount_clp is null and so.opportunity_id::text = any({_CASE_IDS}))")


def _by_case(rows: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        out.setdefault(r["case_id"], []).append(r)
    return out


def load_queries(today: date, case_id: str | None, with_timeline: bool, days: int = LIST_DAYS,
                 only: list[str] | None = None) -> list[tuple[str, Any]]:
    """The statements of `load_from`, all known up front (the dependent ones select by the cases' own filter), so a caller may batch them with others."""
    p = {"id": case_id, "only": only, "since": today - timedelta(days=days)}
    queries = [(_CASES_SQL, p)]
    queries += [(sql.replace("%(ids)s", _CASE_IDS), p) for sql in (_ORDERS_BY_CASE_SQL, _DOCS_SQL, _ALLOCATIONS_SQL, _INVOICES_BY_CASE_SQL,
                                                                  _PAYMENTS_SQL, _OC_SQL, _LINKS_SQL, _FACTORING_SQL)]
    queries += [(_LINES_SQL.replace("%(ids)s", _REVISION_IDS), p), (PARAMETERS_SQL, None), (_PPM_SQL, None), (_SPLIT_SQL, None),
                (_FX_IF_NEEDED_SQL, p)]
    if with_timeline:
        queries += [(_INVOICES_SQL, None), (_WON_SQL, None), (_ORDERS_SQL, None)]
    return queries


def _load(repo: Any, case_id: str | None, with_timeline: bool, days: int = LIST_DAYS,
          only: list[str] | None = None, last: bool = True) -> tuple[date, list[dict[str, Any]]]:
    """The ficha of one won case, of the won cases in `only`, or of every case won in the last `days` days
    (default `LIST_DAYS`; no timeline). One round trip; `last=False` when the read goes on with another batch."""
    today = repo._today()
    return today, load_from(today, with_timeline, repo._batch(load_queries(today, case_id, with_timeline, days, only), last=last))


def load_from(today: date, with_timeline: bool, results: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """The fichas over the results of `load_queries`."""
    cases, orders, docs, allocs, invs, pays, oc_rows, link_rows, factoring_rows, line_rows, param_rows, ppm_rows, split_rows, fx_rows, *timeline = results
    if not cases:
        return []
    orders, docs, allocs, invs, pays, links, factoring = (_by_case(r) for r in (orders, docs, allocs, invs, pays, link_rows, factoring_rows))
    lines = _by_case([{**r, "case_id": str(r["quote_revision_id"])} for r in line_rows])
    params = parameters_from([tuple(r.values()) for r in param_rows])
    fx: dict[str, dict[date, Decimal]] = {}
    for r in fx_rows:
        fx.setdefault(r["currency"], {})[r["rate_date"]] = Decimal(r["clp_per_unit"])
    oc = {r["case_id"]: r["oc_on"] for r in oc_rows}
    ppm = ppm_rows[0]["ppm_rate"] if ppm_rows else None
    split = split_rows[0]["split_pct"] if split_rows else None
    cal: tuple[list, list, list] | None = tuple(timeline) if with_timeline else None  # type: ignore[assignment]
    out = []
    for c in cases:
        cid = c["id"]
        sale_net = estimate = None
        override = int(c["won_net_override"]) if c["won_net_override"] else None
        quoted_net = int(c["tax_base"]) if c["tax_base"] is not None and c["quote_currency"] == "CLP" else None
        if c["quote_currency"] == "CLP":
            e = None
            if c["tax_rate"] is not None and c["expense_allocation_mode"] is not None:
                e = frozen_economics(c, lines.get(c["revision_id"], []), params)
            if e is not None and e["sale_net_clp"] > 0:
                sale_net = int(e["sale_net_clp"])
                # An OC that sold more than the quote priced scales the per-quoted-quantity estimate (`won_amount.py`).
                k = estimate_factor(override, quoted_net)
                estimate = {"coverage": e["cost_coverage"]["state"], "product_cost": _r(e["product_cost_clp"] * k),
                            "import_costs": _r(e["import_costs_clp"] * k), "scaled": k > 1}
            elif quoted_net is not None:
                sale_net = quoted_net
        if override:
            sale_net = override
        movements = None
        if cal is not None:
            movements = [m for m in expected_movements(today, *cal) if m["case_id"] == cid]
        out.append(ficha({
            "case": c, "closed_on": c["closed_on"], "quote_currency": c["quote_currency"] or "?",
            "tax_rate": c["tax_rate"], "sale_net": sale_net, "estimate": estimate,
            "orders": orders.get(cid, []), "links": links.get(cid, []), "docs": docs.get(cid, []), "allocations": allocs.get(cid, []), "fx": fx, "invoices": invs.get(cid, []),
            "payments": pays.get(cid, []), "factoring": factoring.get(cid, []), "ppm_rate": ppm,
            "split_pct": Decimal(split) if split is not None else DEFAULT_SPLIT,
            "oc_on": oc.get(cid), "movements": movements,
            "quoted_net": quoted_net, "won_net_override": override,
        }))
    return out


def read_venta(repo: Any, case_id: str) -> dict[str, Any] | str | None:
    """`GET /v2/workspace/finance/venta/{id}`: the ficha; None when the case does not exist, `"not_won"` when
    it is not won yet (the route says 404 / 409: no projection is computed)."""
    today = repo._today()
    *results, exists = repo._batch([*load_queries(today, case_id, True), ("select 1 from crm.opportunity where id = %(id)s::uuid", {"id": case_id})])
    if fichas := load_from(today, True, results):
        return fichas[0]
    return "not_won" if exists else None


def read_ventas(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/ventas`: a ficha summary per case won in the last 90 days (or still owed, or won since the accounts' start), newest first."""
    today, fichas = _load(repo, None, False)
    return {"today": today.isoformat(), "days": LIST_DAYS, "items": fichas, "totals": sale_totals(fichas)}


def sale_totals(fichas: list[dict[str, Any]]) -> dict[str, Any]:
    """In pesos with IVA. vendido is NOT exactly cobrado + por_cobrar + cedido_sin_liquidar: the factoring discount (a cost of the sale) is in none of the three."""
    return {"vendido": sum(f["sale"]["total"] for f in fichas if f["sale"]), "cobrado": sum(f["cobrado"] for f in fichas),
            "por_cobrar": sum(f["por_cobrar"] or 0 for f in fichas),
            "cedido_sin_liquidar": {"count": sum(1 for f in fichas if f["cedido_sin_liquidar"]), "total": sum(f["cedido_sin_liquidar"] for f in fichas)}}
