"""«Revisión del contador»: fixed controls over the finance records, run after every SII read (spec 2026-12-07).

`contador` is the one pure function (no database, no clock besides `today`). It takes plain facts and returns
`{controls, findings, passed}`: twelve controls, each either a finding or in `passed`. A finding is
`{rule, severity, title, why, count, amount_clp, route, labels}`; severity is `grave` > `alto` > `medio`, and
findings are ordered by severity, then by the money involved, then by rule. There is no opinion in it: each rule
below is a definition, and `test_v2_finance_contador.py` has one test per rule.

Facts (every key a list; amounts whole CLP with IVA):

* `won` — `{case_id, label, has_cost, has_oc, won_net, invoiced_net, won_on, payment_terms, distributed_on}`: every won case; `has_cost` = it has a supplier order, a
  purchase allocation or a purchase document of its own; `has_oc` = a live client purchase order is stored; `won_net` =
  what it sold for (`won_amount.py`, null when unknown) and `invoiced_net` what its documents invoice, both NET
  (the one rule that is not with IVA: `facturas_sobre_lo_ganado` reports the net excess); `won_on`, `payment_terms` and
  `distributed_on` feed `ventas_sin_anticipo`;
* `giros` — the SII giros vigentes `{folio, period, due_on, balance}`;
* `purchases` — `{label, classification, total, case_id, has_allocation}`: the SII purchase register;
* `moves` — the dated movements of `calendario.all_movements` (only those of a real factura carry an `invoice_id`);
* `orders` — every supplier order `{supplier, ordered_on, amount_clp, paid_on, case_id}`;
* `fichas` — `{label, ganancia_real, cost_kind}` of the won cases of the last 90 days (`venta.ficha`);
* `invoices` — `{label, doc_type, total, case_id}`: the SII sales documents.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from typing import Any

from origenlab_api.v2.case_commands import DEFAULT_PAYMENT_TERMS
from origenlab_api.v2.finance.calendario import INVOICE_TOLERANCE

# Owner rule of 2026-12-07: a sale of $1.000.000 net or more is sold with a 50 % advance. It only warns: the cash
# forecast keeps the terms agreed with the client. Sales won before the rule are not judged by it.
# The amount is `crm.partner_rule.anticipo_min_net` (Ajustes › regla de socios); this is its value with no rule row.
ANTICIPO_MIN_NET = 1_000_000
ANTICIPO_FROM = date(2026, 12, 7)

SEVERITY_ORDER = {"grave": 0, "alto": 1, "medio": 2}
MAX_LABELS = 5


def _finding(rule: str, severity: str, title: str, why: str, items: list[tuple[str, int | None]], route: str) -> dict[str, Any]:
    amounts = [a for _, a in items if a is not None]
    return {"rule": rule, "severity": severity, "title": title, "why": why.format(n=len(items)), "count": len(items),
            "amount_clp": sum(amounts) if amounts else None, "route": route,
            "labels": [label for label, _ in items[:MAX_LABELS]]}


def contador(today: date, facts: dict[str, list[dict[str, Any]]], anticipo_min_net: int = ANTICIPO_MIN_NET) -> dict[str, Any]:
    found: list[dict[str, Any]] = []
    passed: list[str] = []

    def run(rule: str, severity: str, title: str, ok_text: str, why: str, items: list[tuple[str, int | None]], route: str) -> None:
        if items:
            found.append(_finding(rule, severity, title, why, items, route))
        else:
            passed.append(ok_text)

    won = facts["won"]
    run("ventas_sin_costo", "grave", "No se sabe la ganancia real", "Toda venta ganada tiene su costo registrado",
        "{n} de " + str(len(won)) + " ventas ganadas no tienen registrado lo que costaron (ni pedido al proveedor ni "
        "factura de compra). Sin el costo no se puede calcular el reparto entre Sebastián y Tatiana.",
        [(w["label"], None) for w in won if not w["has_cost"]], "ventas")

    run("giros_vencidos", "grave", "Giros de IVA vencidos", "Ningún giro del SII está vencido",
        "{n} giro(s) siguen sin pagar y suman reajuste e intereses cada mes que pasa. Pueden traer multa.",
        [(f"Giro folio {g['folio']} · {g['period']:%Y-%m}", int(g["balance"])) for g in facts["giros"]
         if g["due_on"] < today],  # a giro with a convenio typed by hand still shows its full saldo at the SII: it is overdue
        "impuestos")

    run("compras_sin_asignar", "alto", "Compras de mercadería sin asignar a una venta",
        "Toda compra de mercadería está asignada a una venta",
        "{n} factura(s) de compra no están en ninguna venta: ese costo no entra en ninguna ganancia.",
        [(p["label"], int(p["total"])) for p in facts["purchases"]
         if p["classification"] == "mercaderia" and not p["case_id"] and not p["has_allocation"]], "impuestos")

    run("facturas_vencidas", "alto", "Facturas vencidas sin pagar", "Ninguna factura emitida está vencida",
        "{n} factura(s) pasaron su fecha de pago y el cliente no las ha pagado.",
        [(m["label"], int(m["amount_clp"])) for m in facts["moves"]
         if m["direction"] == "entra" and m["overdue"] and not m["estimated"] and m.get("invoice_id")],
        "movimientos")

    run("ventas_sin_oc", "medio", "Ventas ganadas sin la OC del cliente guardada", "Toda venta ganada tiene su OC guardada",
        "{n} venta(s) no tienen la OC del cliente: sin ella no se prueba lo que pidió ni se factura con respaldo.",
        [(w["label"], None) for w in won if not w["has_oc"]], "ventas")

    run("ventas_sin_monto", "medio", "Ventas ganadas sin monto", "Toda venta ganada tiene su monto",
        "{n} venta(s) no tienen monto: la cotización no trae el neto en pesos y falta anotar «Monto según la OC». "
        "Sin él no cuentan en la meta, el calendario ni el reparto.",
        [(w["label"], None) for w in won if "won_net" in w and w["won_net"] is None], "ventas")

    desde = "$" + f"{anticipo_min_net:,}".replace(",", ".")
    run("ventas_sin_anticipo", "medio", f"Ventas de {desde} o más sin anticipo", "Toda venta grande se vendió con anticipo",
        "{n} venta(s) de " + desde + " neto o más no tienen anticipo en su condición de pago. La regla es pedir 50 % de "
        "anticipo, para que Sebastián no financie la compra completa.",
        [(w["label"], int(w["won_net"])) for w in won
         if (w.get("won_net") or 0) >= anticipo_min_net and w.get("won_on") and w["won_on"] >= ANTICIPO_FROM
         and not (w.get("payment_terms") or DEFAULT_PAYMENT_TERMS).startswith("anticipo") and not w.get("distributed_on")], "ventas")

    run("facturas_sobre_lo_ganado", "medio", "La factura o la OC no calza con lo ganado", "Lo facturado no supera lo ganado",
        "{n} venta(s) tienen facturado más que lo ganado: probablemente la OC pidió más que la cotización y falta "
        "anotar «Monto según la OC» en la ficha de la venta.",
        [(w["label"], int(w["invoiced_net"]) - int(w["won_net"])) for w in won
         if w.get("won_net") is not None and int(w.get("invoiced_net") or 0) > int(w["won_net"]) + INVOICE_TOLERANCE],
        "ventas")

    run("pedidos_sin_venta", "medio", "Pedidos a proveedor sin venta asignada", "Todo pedido por pagar tiene su venta",
        "{n} pedido(s) por pagar no dicen de qué venta son.",
        [(f"{o['supplier']} · {o['ordered_on']:%Y-%m-%d}", int(o["amount_clp"])) for o in facts["orders"]
         if not o["case_id"] and o["paid_on"] is None], "ventas")

    run("ventas_ganancia_negativa", "grave", "Ventas con ganancia negativa", "Ninguna venta pierde plata",
        "{n} venta(s) cuestan más de lo que se vendió, con el costo ya registrado.",
        [(f["label"], int(f["ganancia_real"])) for f in facts["fichas"]
         if f["cost_kind"] == "real" and f["ganancia_real"] is not None and f["ganancia_real"] < 0], "impuestos")

    run("facturas_sin_venta", "alto", "Facturas del SII sin venta", "Todas las facturas del SII están unidas a una venta",
        "{n} factura(s) emitidas no están unidas a ninguna venta.",
        [(i["label"], int(i["total"])) for i in facts["invoices"] if i["doc_type"] in (33, 34) and not i["case_id"]], "impuestos")

    paid: dict[tuple[str, date, int], int] = defaultdict(int)
    for o in facts["orders"]:
        if o["paid_on"] is not None:
            paid[(o["supplier"], o["ordered_on"], int(o["amount_clp"]))] += 1
    run("pedido_pagado_dos_veces", "grave", "Pedido pagado dos veces", "Ningún pedido está pagado dos veces",
        "{n} pedido(s) aparecen pagados más de una vez, con el mismo proveedor, fecha y monto: el monto de más es plata de vuelta.",
        [(f"{s} · {d:%Y-%m-%d}", a * (n - 1)) for (s, d, a), n in sorted(paid.items()) if n > 1], "ventas")

    found.sort(key=lambda f: (SEVERITY_ORDER[f["severity"]], -(f["amount_clp"] or 0), f["rule"]))
    return {"controls": len(found) + len(passed), "findings": found, "passed": passed}
