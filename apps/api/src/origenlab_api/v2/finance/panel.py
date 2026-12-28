"""«Finanzas (nuevo)»: the ONE live snapshot of the whole section (`GET /v2/workspace/finance/panel`, 2026-12-28).

`build_panel(reads, today)` is the pure rule (no database, no clock): it turns what the existing finance reads already load into the
`PanelSnapshot` of `apps/dashboard/src/crm/finanzas/panel/snapshot/types.ts` (Spanish field names). `read_panel(repo)` is the thin loader:
every statement of `venta`, `mi_plata`, `ventas_facturas`, `caja` and `calendario` goes in the batches of ONE connection; no profit
formula lives anywhere else than here and `venta.ficha` (the case's own cost lines).

The new split rule (NOT the reserva / reembolso rule of `reparto.py`):

* profit of a sale = venta neto − costo neto − PPM (0,125 % of the venta neto); the discount a factoring company kept is a cost of that sale;
* each partner's part of what a sale collected = share collected × profit ÷ 2 (the odd peso stays in the company); only the money received
  since the accounts' start counts, a sale's `con_el_saldo` is the same half over what is still to collect;
* the company's expenses come off the profit ONCE, half each partner; nobody is reimbursed; they are «por confirmar con los socios»;
* Tatiana's withdrawals (`retiro`) are an ADVANCE on her half: queda hoy = her collected half − the advance. A partner's `aporte` does not
  reduce it (the owners have not decided it); Sebastián's figure is «puso − le volvió» (entregas − devoluciones);
* an unconfirmed transfer counts and is flagged «por confirmar» (its amount is in `por_confirmar`, never hidden);
* freight and customs are estimated ONCE per shipment (the foreign supplier orders that have no customs or freight document yet, one shipment
  per supplier order name) and split among its sales by dollar value. The estimate is the largest import estimate any of its sales' quotes
  carries (shortcut: the database has no per-shipment estimate; upgrade when `crm.supplier_order` stores one). A shipment where no quote
  has an estimate gets none: `null` and a `falta`, never an invented number;
* IVA is outside the split; a fact with no home in the database (bank balance, Tesorería, a cession's due date, the assumed day of an
  import payment) is `null` with its `falta`.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from origenlab_api.v2.case_commands import DEFAULT_PAYMENT_TERMS
from origenlab_api.v2.finance._util import _r
from origenlab_api.v2.finance.calendario import INVOICE_TOLERANCE, all_movements, load_from as calendar_from, load_queries as calendar_queries
from origenlab_api.v2.finance.caja import _MOVEMENTS_SQL, _POR_PAGAR_SQL, caja
from origenlab_api.v2.finance.gastos import build_gastos_and_compras
from origenlab_api.v2.finance.iva import iva_due_on
from origenlab_api.v2.finance.mi_plata import mi_plata_with
from origenlab_api.v2.finance.reparto import _COST_SQL, _TODO_START
from origenlab_api.v2.finance.venta import load_from as venta_from, load_queries as venta_queries
from origenlab_api.v2.finance.ventas_facturas import FACTURAS_VENTA_QUERIES, facturas_venta_report

SALES_DAYS = 400  # a sale won this long ago still shows while it has something to collect, or was collected since the accounts' start
FACTURAS_FROM_MONTHS = 2  # «Facturas» lists documents from this many months before the accounts' start
IMPORT_IVA = Decimal("0.19")
_TIPO_FACTURA = {33: "Factura", 34: "Factura exenta", 56: "Nota de débito", 61: "Nota de crédito"}
_TIPO_CAJA = {"invoice_payment": "Cobro de un cliente", "advance": "Anticipo de un cliente", "cession": "Depósito de la financiera",
              "transfer_in": "Entrega de un socio", "order": "Pago a proveedor", "purchase": "Compra o flete", "expense": "Gasto de la empresa",
              "transfer_out": "Retiro o devolución", "tax": "Impuestos (F29)"}
_TIPO_TRASPASO = {"entrega": "Entrega de Sebastián", "te_volvio": "Devolución a Sebastián", "retiro": "Adelanto de Tatiana", "aporte": "Aporte de Tatiana"}
_OTHER = {"tatiana": "sebastian", "sebastian": "tatiana"}
_CONCEPTO = {"pedido": "pedido", "compra": "compra", "flete": "flete", "din": "din", "est_import": "est_import", "est_producto": "producto", "factoring": "factoring"}

# What a person types and the snapshot cannot read yet (each needs a column or a table; `docs` of this change name them).
FALTA_BANCO = "el saldo del banco no se guarda en ninguna parte: hoy no hay dónde anotarlo con su fecha"
FALTA_TGR = "los convenios de la Tesorería y sus cuotas no se guardan: sin dato"
FALTA_VENCE = "el día en que el cliente debe pagar a la financiera no se guarda"
FALTA_PAGO_FACTORA = "no se guarda si el cliente ya pagó a la financiera"
FALTA_FECHA_IMPORT = "la fecha en que se pagará el flete, la aduana y el IVA de importación no se guarda: sin día"

# The statements of the panel itself (the rest are the existing reads').
_EXPENSES_SQL = _COST_SQL.replace("select e.category,", "select e.id::text as id, e.notes, coalesce(e.paid_on, e.spent_on, e.month) as day, e.category,") + (
    f" and e.month >= date_trunc('month', {_TODO_START}) order by coalesce(e.paid_on, e.spent_on, e.month), e.id")
_CASE_META_SQL = ("select o.id::text as case_id, o.payment_terms, q.quote_number from crm.opportunity o "
                  "left join crm.quote q on q.id = o.won_quote_id where o.stage = 'won'")
_RULE_SQL = "select arriendo_pct_empresa from crm.partner_rule order by valid_from desc limit 1"


def _money(clp: int | None, estimado: bool, fuente: str, nota: str | None = None, **more: Any) -> dict[str, Any]:
    out: dict[str, Any] = {"clp": clp, "estimado": estimado, "fuente": fuente, **more}
    if nota:
        out["nota"] = nota
    return out


def _iso(d: Any) -> str | None:
    return d.isoformat() if isinstance(d, date) else (str(d)[:10] if d else None)


def _half(profit: int) -> int:
    """Half of a profit in whole pesos, toward zero: the odd peso stays in the company."""
    return int(profit / 2)


def _share(total: int, weight: Decimal, before: Decimal, whole: Decimal) -> int:
    """The part of `total` that `weight` takes of `whole`, as the DIFFERENCE of running rounded totals, so the parts add up to `total`."""
    return _r(total * (before + weight) / whole) - _r(total * before / whole)


# ── shipments: one freight / customs estimate each ─────────────────────────────────────────────────────────────────────────────

def shipments(fichas: list[dict[str, Any]], orders: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Per foreign supplier order (one name = one shipment) that has no customs or freight document yet: its sales, the dollars of each
    and ONE estimate split by those dollars. `parts[case_id]` is the neto each sale takes; `estimate` is None when no quote has one."""
    foreign: dict[str, dict[str, Decimal]] = {}  # shipment -> case -> dollars
    currency: dict[str, str] = {}
    for o in orders:
        if o["currency"] != "CLP":
            key = " ".join(str(o["supplier_name"]).casefold().split())
            foreign.setdefault(key, {}).setdefault(o["case_id"], Decimal(0))
            foreign[key][o["case_id"]] += Decimal(str(o["amount_original"]))
            currency[key] = o["currency"]
    by_case = {f["case_id"]: f for f in fichas}
    out: dict[str, dict[str, Any]] = {}
    for key, weights in foreign.items():
        members = {c: w for c, w in weights.items() if c in by_case and by_case[c]["cost"]["kind"] in ("real", "mixto", "estimado")
                   and not any(x.get("kind") in ("din", "flete") for x in by_case[c]["cost"]["lines"])}
        if not members:
            continue
        quoted = [(int(x["neto"]), c) for c in members for x in by_case[c]["cost"]["lines"] if x.get("kind") == "est_import" and int(x["neto"]) > 0]
        estimate = max(quoted)[0] if quoted else None
        whole, before, parts = sum(members.values()), Decimal(0), {}
        for c in sorted(members):
            parts[c] = _share(estimate, members[c], before, whole) if estimate is not None else None
            before += members[c]
        goods = sum(int(x["neto"]) + int(x.get("iva") or 0) for c in members for x in by_case[c]["cost"]["lines"] if x.get("kind") == "pedido")
        out[key] = {"key": key, "supplier": next(str(o["supplier_name"]) for o in orders if " ".join(str(o["supplier_name"]).casefold().split()) == key),
                    "currency": currency[key], "weights": members, "dollars": whole, "estimate": estimate, "parts": parts, "goods_clp": goods}
    return out


# ── ventas ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _lineas(f: dict[str, Any], ship: dict[str, Any] | None) -> tuple[list[dict[str, Any]], int, int | None]:
    """The cost lines of a sale (the quote's estimated import line is replaced by the shipment's share) -> (lines, costo neto, import share)."""
    lines, costo = [], 0
    for x in f["cost"]["lines"]:
        kind = x.get("kind")
        if ship is not None and kind == "est_import":
            continue
        est = kind in ("est_import", "est_producto") or (x.get("currency", "CLP") != "CLP" and (x.get("fx") or {}).get("kind") == "estimado") or \
            (x.get("currency", "CLP") != "CLP" and kind == "pedido" and not x.get("paid_on"))
        costo += int(x["neto"])
        lines.append({"concepto": _CONCEPTO.get(kind, "compra"), "proveedor": x["supplier"], "neto": int(x["neto"]), "iva": int(x["iva"]),
                      "con_iva": int(x["total"]), "pagado_el": _iso(x.get("paid_on")), "estimado": est,
                      **({"falta": "estimado de la cotización: falta el costo real"} if kind in ("est_import", "est_producto") else {}),
                      "fuente": x["source"]})
    part = None
    if ship is not None:
        part = ship["parts"].get(f["case_id"])
        if part is not None:
            lines.append({"concepto": "importacion_estimada", "proveedor": "Flete + aduana (estimado)", "neto": part, "iva": None, "con_iva": None,
                          "pagado_el": None, "estimado": True,
                          "fuente": f"Envío «{ship['supplier']}»: una sola estimación de ≈ ${_es(ship['estimate'])} neto (la más alta de las cotizaciones del envío), "
                                    f"repartida por valor en dólares: {_es(f_usd(ship['weights'][f['case_id']]))} de {_es(f_usd(ship['dollars']))}"})
        else:
            lines.append({"concepto": "importacion_estimada", "proveedor": "Flete + aduana (sin estimar)", "neto": None, "iva": None, "con_iva": None,
                          "pagado_el": None, "estimado": True, "falta": "ninguna cotización del envío estima el flete y la aduana",
                          "fuente": f"Envío «{ship['supplier']}»: sin estimación"})
    return lines, costo, part


def f_usd(x: Decimal) -> str:
    return f"{x:.2f}"


def _es(x: Any) -> str:
    """1234567 -> «1.234.567»; 1024.61 (as text) -> «1.024,61»."""
    if isinstance(x, str):
        whole, _, dec = x.partition(".")
        return f"{int(whole):,}".replace(",", ".") + (f",{dec}" if dec else "")
    return f"{int(x):,}".replace(",", ".")


def _pagos(case_id: str, rows: list[dict[str, Any]], anticipos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for r in rows:
        if not r["case"] or r["case"]["id"] != case_id or r["doc_type"] not in (33, 34):
            continue
        if r.get("cesion"):
            out += [{"fecha": p["paid_on"], "monto_con_iva": p["amount_clp"], "tipo": "financiamiento de factura (factoring): lo que depositó la financiera",
                     "factura": r["folio"], "fuente": "depósito de la financiera"} for p in r["cesion"]["payouts"] if p["amount_clp"] > 0]
        else:
            out += [{"fecha": p["paid_on"], "monto_con_iva": p["amount_clp"], "tipo": "cobro del cliente", "factura": r["folio"],
                     "fuente": "pago registrado de la factura"} for p in r["payments"]]
    out += [{"fecha": a["received_on"], "monto_con_iva": a["amount_clp"], "tipo": "anticipo recibido", "factura": None,
             "fuente": "anticipo del cliente con la orden de compra"} for a in anticipos if a["case_id"] == case_id]
    return sorted(out, key=lambda p: p["fecha"])


def venta(f: dict[str, Any], today: date, inicio: date, ship: dict[str, Any] | None, meta: dict[str, Any], rows: list[dict[str, Any]],
          anticipos: list[dict[str, Any]], orders: list[dict[str, Any]]) -> dict[str, Any] | None:
    """One sale of the snapshot, or None while its sale amount is unknown (a quote in dollars with no OC: no neto to split)."""
    if f["sale"] is None:
        return None
    sale, case_id = f["sale"], f["case_id"]
    lineas, costo, part = _lineas(f, ship)
    sin_costo = f["cost"]["kind"] == "sin_costo"
    ppm = int(f["renta"]["reserva"])
    factoring = int(f.get("factoring_clp") or 0)
    # the missing import estimate of a shipment: the profit is only provisional
    import_missing = ship is not None and part is None
    pagos = _pagos(case_id, rows, anticipos)
    dic = sum(p["monto_con_iva"] for p in pagos if p["fecha"] >= inicio.isoformat())
    antes = sum(p["monto_con_iva"] for p in pagos if p["fecha"] < inicio.isoformat())
    collectable = sale["total"] - factoring
    por_cobrar = max(int(f["por_cobrar"]) if f["por_cobrar"] is not None else collectable - dic - antes, 0)
    ganancia = None if sin_costo else sale["neto"] - costo - (part or 0) - ppm
    estimado = sin_costo or f["cost"]["kind"] != "real" or ship is not None or any(x["estimado"] for x in lineas)
    half = None if ganancia is None else _half(ganancia)
    ganado = saldo = None
    if half is not None and collectable > 0:
        ganado = _r(Decimal(half) * dic / collectable)
        saldo = min(_r(Decimal(half) * min(por_cobrar, collectable) / collectable), max(half - ganado, 0)) if half > 0 else _r(Decimal(half) * min(por_cobrar, collectable) / collectable)
    elif half is not None:
        ganado = saldo = 0
    parte = {"ganado": ganado, "con_el_saldo": saldo, "total": half, "estimado": estimado}
    if ganancia is None:
        parte["falta"] = "falta el costo de la compra: no se reparte hasta saberlo"
    invoices = [r for r in rows if r["case"] and r["case"]["id"] == case_id and r["doc_type"] in (33, 34)]
    facturas = [{"folio": r["folio"], "tipo": r["doc_type"], "fecha": r["date"], "neto": r["neto"], "total_con_iva": r["total"], "pagado": r["cobrado"],
                 "saldo": r["por_cobrar"], "cedida": bool(r.get("cesion"))} for r in invoices]
    faltan: list[dict[str, Any]] = []
    if not invoices:
        faltan.append({"tipo": "papel", "texto": "Falta la factura de esta venta", "fuente": "facturas del SII ligadas al caso"})
    elif f["facturado"] < sale["total"] - INVOICE_TOLERANCE:
        faltan.append({"tipo": "papel", "texto": f"Falta facturar ${_es(sale['total'] - f['facturado'])} con IVA", "fuente": "venta menos lo ya facturado"})
    if sin_costo:
        faltan.append({"tipo": "costo", "texto": "Falta el costo de la compra: sin pedido, sin facturas de compra y la cotización no lo completa",
                       "fuente": "pedidos y facturas de compra del caso"})
    if ship is not None:
        faltan.append({"tipo": "costo", "fuente": f"envío «{ship['supplier']}»",
                       "texto": ("El flete y la aduana son una estimación del envío; falta el documento real" if part is not None
                                 else "Falta el flete y la aduana: ninguna cotización del envío los estima")})
    faltan += [{"tipo": "plata", "texto": f"Falta pagar el pedido a {x['proveedor']}", "fuente": "pedidos al proveedor"}
               for x in lineas if x["concepto"] == "pedido" and x["con_iva"] and not x["pagado_el"]]
    if any(x["concepto"] == "pedido" and x["estimado"] and x["pagado_el"] for x in lineas):
        faltan.append({"tipo": "dato", "texto": "Los pesos del pedido en dólares son estimados: falta el comprobante de la compra de dólares",
                       "fuente": "pedido al proveedor sin los pesos reales"})
    if por_cobrar > INVOICE_TOLERANCE:
        faltan.append({"tipo": "plata", "texto": f"Falta cobrar ${_es(por_cobrar)} con IVA", "fuente": "venta con IVA menos lo cobrado"})
    if f.get("cedido_sin_liquidar"):
        faltan.append({"tipo": "plata", "texto": "Factura cedida: la financiera aún no deposita", "fuente": "cesión sin liquidación"})
    recibido = dic + antes
    full = recibido >= collectable - INVOICE_TOLERANCE
    waiting = any(o["case_id"] == case_id and o["currency"] != "CLP" and not o.get("received_on") for o in orders)
    if sin_costo:
        estado, texto = "falta_costo", "Falta el costo de la compra"
    elif full:
        estado, texto = "cobrada", "Cobrada por financiamiento de factura (factoring)" if factoring else "Cobrada completa"
    elif not invoices and waiting:
        estado, texto = "esperando_envio", "Esperando el pedido del proveedor; sin factura" + (" y con un anticipo" if recibido else " ni cobro")
    elif not invoices:
        estado, texto = "sin_papeles", "Sin factura"
    else:
        estado, texto = "saldo_abierto", f"Saldo abierto: faltan ${_es(por_cobrar)} con IVA"
    out: dict[str, Any] = {
        "id": case_id[:8], "caso_id": case_id, "cliente": f["org_name"] or f["title"], "cotizacion": meta.get("quote_number"),
        "ganada_el": f.get("closed_on"), "grupo": "cobrada_en_diciembre" if full and recibido else "abierta",
        "condiciones_pago": meta.get("payment_terms") or DEFAULT_PAYMENT_TERMS,
        "venta": {"neto": sale["neto"], "iva": sale["iva"], "total_con_iva": sale["total"],
                  "fuente": "ficha de la venta (OC del cliente o cotización ganada)"},
        "costo": {"neto": None if sin_costo else costo, "lineas": lineas, "importacion_estimada_neto": part,
                  **({"importacion_fuente": next(x["fuente"] for x in lineas if x["concepto"] == "importacion_estimada")} if ship is not None else {}),
                  "ppm_neto": ppm, "ppm_tasa": f["renta"]["rate"], "neto_con_importacion": None if sin_costo else costo + (part or 0)},
        "ganancia": {"neto": ganancia, "estimado": estimado, "formula": "venta neto − costo neto − PPM 0,125 % de la venta neto",
                     "fuente": ("falta el costo de la compra" if sin_costo else
                                "costo real de los pedidos y las facturas de compra" + (" más una estimación de flete y aduana por envío" if ship is not None else "")),
                     **({"falta": "falta el costo de la compra"} if sin_costo else {}),
                     **({"falta": "falta el flete y la aduana del envío (ninguna cotización lo estima): la ganancia es provisoria"} if import_missing else {})},
        "mitad_cada_uno": {"sebastian": half, "tatiana": half, "nota": "Los dos reciben lo mismo; si la ganancia es impar, el peso sobrante queda en la empresa."},
        "por_socio": {"tatiana": parte, "sebastian": dict(parte)},
        "pct_cobrado": round(100 * dic / collectable, 1) if collectable > 0 else 0.0,
        "cobrado_en_dic_con_iva": dic, "cobrado_antes_del_1_dic_con_iva": antes, "cobrado_total_con_iva": recibido,
        "por_cobrar_con_iva": por_cobrar, "descuento_factoring": factoring,
        "facturas": facturas, "pagos": pagos, "falta": faltan, "estado": estado, "estado_texto": texto,
    }
    return out


# ── partners ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _confirmable(items: list[dict[str, Any]], fuente: str, nota: str | None = None) -> dict[str, Any]:
    conf = sum(t["amount_clp"] for t in items if t["status"] == "confirmada")
    pend = sum(t["amount_clp"] for t in items if t["status"] == "por_confirmar")
    out = _money(conf + pend, False, fuente, nota, confirmado=conf, por_confirmar=pend, n=len(items),
                 n_sin_comprobante=sum(1 for t in items if not t["documents"]))
    return out


def _gastos(expenses: list[dict[str, Any]], rent_pct: Decimal) -> tuple[dict[str, Any], int]:
    items = []
    for e in expenses:
        amount = int(e["amount_clp"])
        counted = _r(Decimal(amount) * rent_pct) if e["category"] == "arriendo" else amount
        paid = {"partner_a": "cuenta de la empresa, la mueve Tatiana", "partner_b": "plata de Sebastián"}.get(e["paid_by"], "cuenta de la empresa")
        items.append({"fecha": _iso(e["day"]), "monto": counted, "texto": e["notes"] or e["category"], "pagado_desde": paid, "estimado": False,
                      "_paid_by": e["paid_by"]})
    total = sum(i["monto"] for i in items)
    out = {"total": total, "cada_uno": total // 2, "por_confirmar_con_los_socios": True,
           "items": [{k: v for k, v in i.items() if not k.startswith("_")} for i in items],
           "nota": "Salen UNA vez de la ganancia a repartir, mitad cada socio; nadie se los reembolsa."}
    return out, sum(i["monto"] for i in items if i["_paid_by"] == "partner_a")


def socios(ventas: list[dict[str, Any]], transfers: list[dict[str, Any]], expenses: list[dict[str, Any]], rent_pct: Decimal, inicio: date,
           capital_por_poner: int) -> dict[str, Any]:
    live = [t for t in transfers if t["status"] != "quitada" and t["cuenta"]]
    kind = lambda k: [t for t in live if t["kind"] == k]  # noqa: E731
    gastos, tati_pago = _gastos(expenses, rent_pct)
    cada = gastos["cada_uno"]
    out: dict[str, Any] = {"desde": inicio.isoformat(), "regla": (
        "Ganancia de cada venta = venta neto − costo neto − PPM. Cada socio recibe la mitad de lo cobrado; los gastos de la empresa salen una vez, "
        "mitad cada uno; lo que Tatiana retira es un adelanto de su mitad; el IVA no se reparte."), "gastos_empresa": gastos}
    for who in ("tatiana", "sebastian"):
        counted = [v for v in ventas if v["por_socio"][who]["total"] is not None]
        ganado = sum(v["por_socio"][who]["ganado"] for v in counted)
        saldo = sum(v["por_socio"][who]["con_el_saldo"] for v in counted)
        est_g = any(v["por_socio"][who]["estimado"] and v["por_socio"][who]["ganado"] for v in counted)
        est_s = any(v["por_socio"][who]["estimado"] and v["por_socio"][who]["con_el_saldo"] for v in counted)
        sin = [v for v in ventas if v["por_socio"][who]["total"] is None]
        nota = f"{len(sin)} venta(s) sin costo no se reparten todavía" if sin else None
        cobrada = _money(ganado - cada, est_g, "mitad de la ganancia de lo cobrado desde el 1-dic, menos su mitad de los gastos de la empresa", nota,
                         neto=True, antes_de_gastos=ganado, gastos_restados=cada)
        por_cobrar = _money(saldo, est_s, "mitad de la ganancia de lo que falta cobrar", nota)
        su_mitad = _money(cada, False, "mitad de los gastos de la empresa, por confirmar con los socios", neto=True, por_confirmar_con_los_socios=True)
        if who == "tatiana":
            retiros = _confirmable(kind("retiro"), "retiros de Tatiana registrados (confirmados y por confirmar)")
            queda = cobrada["clp"] - retiros["clp"]
            out[who] = {"mitad_cobrada": cobrada, "mitad_por_cobrar": por_cobrar, "adelanto_tomado": retiros,
                        "queda_hoy": _money(queda, est_g, "su mitad cobrada menos el adelanto que tomó"),
                        "queda_con_el_saldo": _money(queda + saldo, est_g or est_s, "lo que le queda hoy más su mitad de lo que falta cobrar"),
                        "gastos_empresa_que_pago": _money(tati_pago, False, "gastos de la empresa pagados desde su cuenta; ya restados, no se reembolsan"),
                        "gastos_empresa_su_mitad": su_mitad}
        else:
            puso, volvio = _confirmable(kind("entrega"), "entregas de Sebastián registradas (confirmadas y por confirmar)"), \
                _confirmable(kind("te_volvio"), "devoluciones a Sebastián registradas (confirmadas y por confirmar)")
            neto_puesto = puso["clp"] - volvio["clp"]
            debemos = neto_puesto + cobrada["clp"]
            out[who] = {"mitad_cobrada": cobrada, "mitad_por_cobrar": por_cobrar, "capital_puesto": puso, "devuelto": volvio,
                        "le_debemos_hoy": _money(debemos, est_g, "lo que puso menos lo que le volvió, más su mitad cobrada"),
                        "le_debemos_con_el_saldo": _money(debemos + saldo, est_g or est_s, "lo que se le debe hoy más su mitad de lo que falta cobrar"),
                        "capital_por_poner": _money(capital_por_poner, True, "flete, aduana y arancel estimados de los envíos sin documento", neto=True),
                        "puso_menos_le_volvio": _money(neto_puesto, False, "entregas menos devoluciones"),
                        "gastos_empresa_su_mitad": su_mitad}
    return out


# ── the other blocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

def financiamientos(rows: list[dict[str, Any]], sale_ids: set[str]) -> dict[str, Any]:
    items = []
    for r in rows:
        c = r.get("cesion")
        if not c:
            continue
        paid = [p for p in c["payouts"] if p["amount_clp"] > 0]
        items.append({
            "factura": r["folio"], "cliente": r["client"], "caso_id": r["case"]["id"] if r["case"] else None,
            "venta": (r["case"]["org_name"] or r["case"]["title"]) if r["case"] else None,
            "factura_neto": r["neto"], "factura_total_con_iva": r["total"], "cedida_el": c["ceded_on"], "factora": c["factor_name"], "factora_rut": c["factor_rut"],
            "monto_cedido_con_iva": c["amount_ceded"], "depositado": c["recibido_clp"], "depositado_el": max((p["paid_on"] for p in paid), default=None),
            "descuento_perdido": c["descuento_clp"], "descuento_pct": round(100 * c["descuento_clp"] / c["amount_ceded"], 1) if c["amount_ceded"] else 0,
            "descuento_nota": "costo de la venta, exento de IVA; baja la ganancia",
            "vence_cliente_a_factora": None, "vence_aviso": FALTA_VENCE, "cliente_pago_a_la_factora": None, "cliente_pago_falta": FALTA_PAGO_FACTORA,
            "enviado_al_socio": None, "enviado_falta": "ninguna tabla liga el depósito de la financiera con un traspaso a un socio",
            "estado_sii": None, "fuente": "cesiones y depósitos de la financiera registrados en el panel",
            "venta_anterior": not r["case"] or r["case"]["id"] not in sale_ids})
    items.sort(key=lambda i: i["factura"])
    return {"items": items, "totales": {"cedido": sum(i["monto_cedido_con_iva"] for i in items), "depositado": sum(i["depositado"] for i in items),
                                         "descuento_perdido": sum(i["descuento_perdido"] for i in items)}}


def movimientos(transfers: list[dict[str, Any]], ledger: dict[str, Any]) -> dict[str, Any]:
    socios_rows = []
    for t in transfers:
        who = t["partner"]
        socios_rows.append({
            "id": t["id"], "fecha": t["date"], "tipo": t["kind"], "tipo_texto": _TIPO_TRASPASO[t["kind"]], "socio": who, "monto": t["amount_clp"],
            "confirmado": t["status"] == "confirmada", "estado": t["status"], "confirmado_el": t["confirmed"]["at"][:10] if t["confirmed"] else None,
            "comprobante": bool(t["documents"]), "cuenta_en_las_cifras": bool(t["cuenta"]) and t["status"] != "quitada", "antes_del_inicio": t["antes_del_inicio"],
            "pagado_a": "proveedor" if t["paid_to"] == "proveedor" else "empresa", "asignado": t["allocated_clp"], "por_asignar": t["por_separar_clp"],
            "notas": t["notes"], "quitada_por": ({"at": t["removed"]["at"], "by": t["removed"]["by"], "reason": t["removed"]["reason"]} if t["removed"] else None),
            "fuente": "traspaso registrado en el panel", "confirma": _OTHER[who]})
    caja_rows = [{"fecha": i["date"], "tipo": i["kind"], "tipo_texto": _TIPO_CAJA.get(i["kind"], i["kind"]), "texto": i["label"], "entra": i["entra"], "sale": i["sale"],
                  "saldo_corrido": i["saldo"], "fecha_estimada": i["fecha_estimada"], "fuente": "movimientos ya registrados en el panel"} for i in ledger["items"]]
    live = [t for t in socios_rows if t["estado"] != "quitada" and t["cuenta_en_las_cifras"]]
    return {"socios": socios_rows, "caja": caja_rows,
            "resumen": {"n_traspasos": len(live), "n_confirmados": sum(1 for t in live if t["confirmado"]), "n_por_confirmar": sum(1 for t in live if not t["confirmado"]),
                        "n_sin_comprobante": sum(1 for t in live if not t["comprobante"]), "saldo_caja_en_la_base": ledger["saldo"],
                        "saldo_caja_nota": "lo que suman los movimientos ya anotados desde el 1-dic; no es el saldo del banco",
                        "saldo_banco_real": None, "saldo_banco_falta": FALTA_BANCO}}


def facturas(rows: list[dict[str, Any]], fichas: list[dict[str, Any]], compras: list[dict[str, Any]], inicio: date, sale_ids: set[str]) -> dict[str, Any]:
    first = date(inicio.year - (inicio.month <= FACTURAS_FROM_MONTHS), (inicio.month - FACTURAS_FROM_MONTHS - 1) % 12 + 1, 1).isoformat()
    ventas_rows = [{"folio": r["folio"], "tipo": r["doc_type"], "tipo_texto": _TIPO_FACTURA.get(r["doc_type"], "Documento"), "fecha": r["date"], "cliente": r["client"],
                    "caso": (r["case"]["org_name"] or r["case"]["title"]) if r["case"] else None, "neto": r["neto"], "iva": r["iva"], "total_con_iva": r["total"],
                    "pagado": r["cobrado"], "saldo": r["por_cobrar"], "cedida": bool(r.get("cesion")),
                    "refiere_a": (r["anula"]["folio"] if r["anula"] else None), "fuente": "registro de ventas del SII y pagos registrados en el panel"}
                   for r in rows if r["date"] >= first]
    por_emitir = [{"caso": f["case_id"], "cliente": f["org_name"] or f["title"], "cotizacion": None,
                   "falta_facturar_con_iva": f["sale"]["total"] - f["facturado"], "ya_facturado_con_iva": f["facturado"], "venta_con_iva": f["sale"]["total"],
                   "fuente": "venta con IVA menos lo ya facturado"}
                  for f in fichas if f["case_id"] in sale_ids and f["sale"] and f["sale"]["total"] - f["facturado"] > INVOICE_TOLERANCE]
    compras_rows = [{"tipo": c["doc_type"], "proveedor": c["supplier"], "folio": c["folio"], "fecha": c["date"], "neto": c["neto"], "iva_recuperable": c["iva"],
                     "total_con_iva": c["total"], "clasificacion": c["classification"], "pagado_por": c["paid_by"], "periodo_sii": None,
                     "caso": (c["case"]["org_name"] or c["case"]["title"]) if c["case"] else None, "fuente": "registro de compras del SII"}
                    for c in compras if c["date"] and c["date"] >= first]
    return {"ventas": ventas_rows, "por_emitir": por_emitir, "compras": compras_rows}


def impuestos(iva_rows: list[dict[str, Any]], giros: list[dict[str, Any]], today: date, net_by_month: dict[str, int], ppm_rate: float | None) -> dict[str, Any]:
    periodos = []
    for r in iva_rows:
        rec = r.get("recorded")
        if not rec:
            continue
        official = rec.get("source") == "f29"
        periodos.append({"periodo": r["period"], "debito": r["vat_debit"] if official else None, "credito": r["vat_credit"] if official else None,
                         "remanente_anterior": r["carried_credit"] if official else None, "ppm_tasa": float(rec["ppm_rate"]) if rec.get("ppm_rate") is not None else None,
                         "ppm": rec.get("ppm_amount"), "total_f29": int(rec.get("f29_total") or 0), "pagado_el": _iso(rec.get("paid_on")),
                         "pagado": int(rec.get("paid_amount") or 0), **({"nota": rec["notes"]} if rec.get("notes") else {}),
                         "fuente": "declaraciones de IVA (F29) registradas en el panel"})
    giros_out = [{"folio": g["folio"], "periodo": g["period"].strftime("%Y-%m"), "emitido": _iso(g["issued_on"]), "vence": _iso(g["due_on"]), "saldo_sii": int(g["balance"]),
                  "estado": g["status"], "convenio": g.get("convenio") or None, "vencido": g["due_on"] < today, "total_con_recargos_tgr": None,
                  "total_nota": FALTA_TGR, "fuente": "giros registrados en el panel"} for g in giros]
    upcoming = [r for r in iva_rows if r["due_on"] >= today.isoformat() and r["status"] != "pagado"]
    cur = upcoming[0] if upcoming else (iva_rows[-1] if iva_rows else None)
    proximo = siguiente = None
    if cur is not None:
        ppm = _r(Decimal(net_by_month.get(cur["period"], 0)) * Decimal(str(ppm_rate or 0)))
        proximo = {"periodo": cur["period"], "vence": cur["due_on"], "debito": cur["vat_debit"], "credito": cur["vat_credit"], "remanente_anterior": cur["carried_credit"],
                   "ppm": ppm, "a_pagar": cur["to_pay"] + ppm, "estimado": True,
                   "fuente": "IVA de las facturas y compras registradas del mes, más el PPM de sus ventas; no incluye el IVA de importaciones aún sin documento"}
        nxt = date.fromisoformat(cur["period"] + "-01")
        nxt = date(nxt.year + (nxt.month == 12), nxt.month % 12 + 1, 1)
        siguiente = {"periodo": nxt.strftime("%Y-%m"), "vence": iva_due_on(nxt).isoformat(), "a_pagar": None,
                     "falta": "depende de las ventas y del IVA de importación del mes: aún no hay con qué estimarlo", "rango": None}
    sin_convenio = next((g for g in giros_out if not g["convenio"] and g["vencido"]), None)
    return {"periodos_f29": periodos, "giros": giros_out, "convenios": [], "convenios_falta": FALTA_TGR, "deuda_tgr": None,
            "giro_sin_convenio": ({"folio": sin_convenio["folio"], "saldo_sii": sin_convenio["saldo_sii"], "total_tgr": None, "vencido_desde": sin_convenio["vence"],
                                   "fuente": "giros registrados en el panel; el total con recargos de la Tesorería no se guarda"} if sin_convenio else None),
            "proximo_f29": proximo, "siguiente_f29": siguiente, "renta_at2027": None, "regimen": None}


def calendario(moves: list[dict[str, Any]], ships: dict[str, dict[str, Any]], giros: list[dict[str, Any]], today: date, saldo: int,
               names: dict[str, str]) -> dict[str, Any]:
    """The dated events (`all_movements`, the existing rule) with who pays each outflow; the import costs of the shipments without a document
    are Sebastián's and have no day (nothing stores it)."""
    hasta = today + timedelta(days=90)
    covered = {int(g["folio"]) for g in giros if g.get("convenio")}
    eventos: list[dict[str, Any]] = []
    atrasados: list[dict[str, Any]] = []
    sin_fecha: list[dict[str, Any]] = []
    convenio_giros = 0

    def ev(m: dict[str, Any], tipo: str, direccion: str, paga: str | None, fuente: str, falta: str | None, **more: Any) -> dict[str, Any]:
        out = {"id": "", "fecha": m["date"], "direccion": direccion, "tipo": tipo, "monto": m["amount_clp"], "monto_nota": more.pop("monto_nota", None),
               "texto": m["label"], "estimado": bool(m["estimated"] or m.get("estimado")), "caso": names.get(m.get("case_id") or ""), "fuente": fuente, "falta": falta, **more}
        if paga:
            out["paga"] = paga
        return out

    for m in moves:
        k = m["kind"]
        if k == "en_cuenta":
            continue  # money already in the account: it is in the cash, not coming
        if m["direction"] == "entra":
            e = ev(m, "factura" if k == "factura" else "saldo_cliente", "entra", None,
                   "factura emitida; el cliente paga a los 30 días" if not m["estimated"] else "plazo de pago de la venta; el día se supone",
                   "el día depende de la factura y la entrega: aún no hay documento" if m["estimated"] else None, fecha_supuesta=bool(m["estimated"]))
        elif k == "pedido_proveedor":
            e = ev(m, "envio_proveedor", "sale", "sebastian", "pedido al proveedor aún sin pagar",
                   "los pesos del pedido en dólares son estimados" if m.get("estimado") else None)
        elif k == "costo_estimado":
            e = ev(m, "costo_estimado", "sale", "sebastian", "costo estimado de la cotización; el pedido aún no está registrado", "falta registrar el pedido al proveedor",
                   fecha_supuesta=True)
        elif k == "iva" and m["label"].startswith("Giro SII"):
            if int(m.get("folio") or 0) in covered:
                convenio_giros += 1
                continue  # covered by a Tesorería convenio: what falls due is an instalment, which nothing stores
            e = ev(m, "giro_vencido" if m["overdue"] else "giro_sii", "sale", "empresa", "giro del SII registrado en el panel", None)
        elif k == "iva":
            e = ev(m, "f29", "sale", "empresa", "IVA de las facturas y compras del período", "el PPM del mes no está incluido" if m["amount_clp"] else None,
                   monto_nota="solo el IVA; el PPM del período no está incluido")
        else:
            continue
        if m["overdue"]:
            atrasados.append(e)
        elif m["date"] <= hasta.isoformat():
            eventos.append(e)
    for key, s in sorted(ships.items()):
        est = s["estimate"]
        base = {"fecha": None, "direccion": "sale", "paga": "sebastian", "estimado": True, "caso": None, "falta": FALTA_FECHA_IMPORT}
        sin_fecha.append({**base, "id": "", "tipo": "importacion_envio", "monto": est, "monto_nota": "neto; una sola estimación para todo el envío" if est is not None
                          else "ninguna cotización del envío estima el flete y la aduana", "texto": f"Flete y aduana del envío «{s['supplier']}»",
                          "fuente": "estimación única por envío, repartida por valor en dólares"})
        sin_fecha.append({**base, "id": "", "tipo": "iva_importacion", "monto": _r(Decimal(s["goods_clp"]) * IMPORT_IVA), "minimo": True,
                          "monto_nota": "mínimo: 19 % del valor del pedido; sin arancel ni flete internacional", "texto": f"IVA de importación del envío «{s['supplier']}»",
                          "fuente": "19 % del valor del pedido al proveedor"})
    for n, e in enumerate(sorted(eventos, key=lambda e: (e["fecha"], e["direccion"])), 1):
        e["id"] = f"ev{n:02d}"
    eventos.sort(key=lambda e: (e["fecha"], e["direccion"]))
    for n, e in enumerate(atrasados, 1):
        e["id"] = f"at{n:02d}"
    for n, e in enumerate(sin_fecha, 1):
        e["id"] = f"sf{n:02d}"
    seba = [e for e in [*eventos, *sin_fecha] if e.get("paga") == "sebastian"]
    aporte_items = [{"evento": e["id"], "fecha": e["fecha"], "monto": e["monto"] or 0, "texto": e["texto"], "estimado": e["estimado"]} for e in seba if e["monto"]]
    # company cash only (the bank is not stored: the start is what the registered movements add up to)
    day: dict[str, int] = {}
    for e in eventos:
        if e["monto"] and (e["direccion"] == "entra" or e.get("paga") == "empresa"):
            day[e["fecha"]] = day.get(e["fecha"], 0) + (e["monto"] if e["direccion"] == "entra" else -e["monto"])
    run, deficit, low = saldo, None, None
    for d in sorted(day):
        run += day[d]
        if run < 0 and deficit is None:
            deficit = {"fecha": d, "monto": run}
        if low is None or run < low["monto"]:
            low = {"fecha": d, "monto": run}
    con_fecha = [e for e in eventos if e["monto"]]
    return {
        "hoy": today.isoformat(), "hasta": hasta.isoformat(), "eventos": eventos, "atrasados": atrasados, "sin_fecha": sin_fecha,
        "caja_empresa": {"inicial": saldo, "al": today.isoformat(), "nota": FALTA_BANCO + "; se parte de lo que suman los movimientos anotados desde el 1-dic"},
        "primer_deficit": deficit, "punto_mas_bajo": low,
        "aporte_sebastian": {"total": sum(i["monto"] for i in aporte_items), "total_con_fecha": sum(i["monto"] for i in aporte_items if i["fecha"]), "items": aporte_items,
                             "nota": "Lo que Sebastián paga con su plata y se le devuelve; los días de las importaciones no se guardan."},
        "totales": {"entra_con_fecha": sum(e["monto"] for e in con_fecha if e["direccion"] == "entra"),
                    "sale_con_fecha": sum(e["monto"] for e in con_fecha if e["direccion"] == "sale"),
                    "sale_empresa_con_fecha": sum(e["monto"] for e in con_fecha if e.get("paga") == "empresa"),
                    "sale_sebastian_con_fecha": sum(e["monto"] for e in con_fecha if e.get("paga") == "sebastian")},
        "nota": (f"{convenio_giros} giro(s) cubiertos por un convenio de la Tesorería no se listan: sus cuotas no se guardan. " if convenio_giros else "") +
                "Los cobros de facturas cedidas no aparecen: el día en que vence el pago a la financiera no se guarda.",
    }


def pendientes(ventas: list[dict[str, Any]], skipped: list[dict[str, Any]], transfers: list[dict[str, Any]], financ: list[dict[str, Any]], imp: dict[str, Any],
               ships: dict[str, dict[str, Any]], gastos_total: int) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []

    def add(tipo: str, texto: str, caso: str | None, fuente: str, bloquea: bool) -> None:
        out.append({"id": f"p{len(out) + 1:02d}", "tipo": tipo, "texto": texto, "caso": caso, "fuente": fuente, "bloquea_cifras": bloquea})

    live = [t for t in transfers if t["status"] != "quitada" and t["cuenta"]]
    pend = [t for t in live if t["status"] == "por_confirmar"]
    if pend:
        add("plata", f"{len(pend)} traspaso(s) por ${_es(sum(t['amount_clp'] for t in pend))} esperan que la otra persona los confirme", None,
            "traspasos por confirmar en el panel", True)
    sin = [t for t in live if not t["documents"]]
    if sin:
        add("papel", f"{len(sin)} traspaso(s) sin comprobante", None, "traspasos sin archivo adjunto", False)
    if any(t["kind"] == "aporte" for t in live):
        add("regla", "Hay aportes de Tatiana: los socios no han decidido si bajan su adelanto (hoy no lo bajan)", None, "regla por decidir", False)
    for v in ventas:
        for x in v["falta"]:
            if x["tipo"] in ("costo", "dato") and not x["fuente"].startswith("envío «"):
                add(x["tipo"], f"{v['cliente']}: {x['texto']}", v["caso_id"], x["fuente"], x["tipo"] == "costo")
    for sh in ships.values():
        add("costo", (f"Envío «{sh['supplier']}»: el flete y la aduana son una estimación única de ≈ ${_es(sh['estimate'])} neto; falta el documento real" if sh["estimate"] is not None
                      else f"Envío «{sh['supplier']}»: ninguna cotización estima el flete y la aduana; la ganancia de sus ventas es provisoria"),
            None, "pedidos al proveedor sin documento de importación", True)
    for s in skipped:
        add("dato", f"{s['org_name'] or s['title']}: la venta no está en pesos y no tiene orden de compra: no hay neto que repartir", s["case_id"],
            "ficha de la venta", True)
    for f in financ:
        if not f["depositado"]:
            add("plata", f"Factura {f['factura']} cedida: la financiera aún no deposita", f["caso_id"], "cesión sin liquidación", False)
    for g in imp["giros"]:
        if g["vencido"] and not g["convenio"]:
            add("impuesto", f"Giro {g['folio']} vencido y sin convenio registrado: ${_es(g['saldo_sii'])}", None, g["fuente"], False)
    add("dato", FALTA_BANCO[0].upper() + FALTA_BANCO[1:], None, "saldo del banco", False)
    if gastos_total:
        add("regla", f"Los gastos de la empresa (${_es(gastos_total)}, mitad cada socio) están por confirmar con los socios", None, "regla por confirmar", False)
    return out


# ── the whole snapshot ──────────────────────────────────────────────────────────────────────────────────────────────────────────

ACCOUNTS_START = date(2026, 12, 1)  # used only while no `crm.partner_rule` exists


def build_panel(reads: dict[str, Any], today: date) -> dict[str, Any]:
    """The `PanelSnapshot` from plain, already-loaded inputs. `reads`: inicio, fichas, orders, case_meta, facturas (the `facturas-venta` report),
    transfers (the `mi-plata` items), expenses, rent_pct, ledger (the `caja` rule), compras (rows), moves, iva_rows, giros. Empty inputs give zeros / nulls."""
    inicio = reads.get("inicio") or ACCOUNTS_START
    fichas = reads.get("fichas") or []
    orders = reads.get("orders") or []
    rows = (reads.get("facturas") or {}).get("rows") or []
    anticipos = (reads.get("facturas") or {}).get("anticipos_sin_factura") or []
    transfers = reads.get("transfers") or []
    ships = shipments(fichas, orders)
    ship_of = {c: s for s in ships.values() for c in s["weights"]}
    ventas, skipped = [], []
    for f in fichas:
        v = venta(f, today, inicio, ship_of.get(f["case_id"]), (reads.get("case_meta") or {}).get(f["case_id"], {}), rows, anticipos, orders)
        if v is None:
            skipped.append(f)
        elif v["por_cobrar_con_iva"] > INVOICE_TOLERANCE or v["cobrado_en_dic_con_iva"] > 0 or (v["ganada_el"] or "") >= inicio.isoformat():
            ventas.append(v)
    ventas.sort(key=lambda v: v["ganada_el"] or "", reverse=True)
    ventas.sort(key=lambda v: v["grupo"] != "abierta")
    sale_ids = {v["caso_id"] for v in ventas}
    ledger = reads.get("ledger") or {"items": [], "saldo": 0}
    por_poner = sum(s["estimate"] or 0 for s in ships.values())
    financ = financiamientos(rows, sale_ids)
    net_by_month: dict[str, int] = {}
    for r in rows:
        if r["doc_type"] in (33, 34, 56, 61):
            net_by_month[r["date"][:7]] = net_by_month.get(r["date"][:7], 0) + r["neto"]
    ppm_rate = next((f["renta"]["rate"] for f in fichas if f["renta"]["rate"] is not None), None)
    soc = socios(ventas, transfers, reads.get("expenses") or [], reads.get("rent_pct") or Decimal(1), inicio, por_poner)
    imp = impuestos(reads.get("iva_rows") or [], reads.get("giros") or [], today, net_by_month, ppm_rate)
    return {
        "meta": {"fecha_datos": today.isoformat(), "inicio_cuentas": inicio.isoformat(),
                 "moneda": "CLP enteros; cada monto dice «neto» o «con IVA» (o su nota) y de dónde sale; «≈» es estimado"},
        "socios": soc,
        "ventas": ventas,
        "financiamientos": financ,
        "movimientos": movimientos(transfers, ledger),
        "facturas": facturas(rows, fichas, reads.get("compras") or [], inicio, sale_ids),
        "impuestos": imp,
        "calendario": calendario(reads.get("moves") or [], ships, reads.get("giros") or [], today, int(ledger["saldo"]), {v["caso_id"]: v["cliente"] for v in ventas}),
        "pendientes": pendientes(ventas, skipped, transfers, financ["items"], imp, ships, soc["gastos_empresa"]["total"]),
    }


# ── the loader ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def read_panel(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/panel`: one connection, two round trips (the batch of every read this snapshot reuses, then the paid cases'
    fichas of `mi_plata`)."""
    today = repo._today()
    at = lambda sql: sql.replace("%(desde)s::date", _TODO_START)  # noqa: E731  (the movements since the accounts' start, read in the same batch)
    own = [(_EXPENSES_SQL, None), (_CASE_META_SQL, None), (_RULE_SQL, None), (at(_MOVEMENTS_SQL), None), (_POR_PAGAR_SQL, None)]
    vq, fq, cq = venta_queries(today, None, False, SALES_DAYS), FACTURAS_VENTA_QUERIES, calendar_queries(today)
    with repo.one_connection():
        mp, gastos_loaded, extra = mi_plata_with(repo, None, extra=[*vq, *fq, *cq, *own])
    venta_rows, fv_rows, cal_rows, (expenses, case_meta, rule, movements, owed) = extra[:len(vq)], extra[len(vq):len(vq) + len(fq)], \
        extra[len(vq) + len(fq):len(vq) + len(fq) + len(cq)], extra[len(vq) + len(fq) + len(cq):]
    inicio = date.fromisoformat(mp["desde"]) if mp.get("desde") else None
    fichas = venta_from(today, False, venta_rows)
    cal = calendar_from(today, cal_rows)
    moves, _ = all_movements(today, cal, 90)
    ledger = caja(movements, inicio or ACCOUNTS_START, 0, int(owed[0]["por_pagar"]))
    return build_panel({
        "inicio": inicio, "fichas": fichas, "orders": venta_rows[1], "case_meta": {r["case_id"]: r for r in case_meta},
        "facturas": facturas_venta_report(None, fv_rows), "transfers": mp["transfers"], "expenses": expenses,
        "rent_pct": Decimal(rule[0]["arriendo_pct_empresa"]) if rule and rule[0]["arriendo_pct_empresa"] else Decimal(1), "ledger": ledger,
        "compras": build_gastos_and_compras(tuple(gastos_loaded), None, "compras")[1]["rows"], "moves": moves, "iva_rows": cal["iva_rows"], "giros": cal["giros"],
    }, today)
