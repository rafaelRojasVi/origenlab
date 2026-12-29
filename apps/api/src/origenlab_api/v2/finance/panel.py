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
* IVA is outside the split; the facts a person types (`facts.py`: the bank balance, Tesorería agreements and instalments, a cession's client
  due day and client payment, a supplier order's assumed pay day) are read as stored; one nobody typed is `null` with its `falta`;
* every row that can have files carries `documents` (`id`, `kind`, `filename`, `content_type`), taken from what the finance reads already load.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from origenlab_api.v2.case_commands import DEFAULT_PAYMENT_TERMS
from origenlab_api.v2.finance._util import _r
from origenlab_api.v2.finance.calendario import INVOICE_TOLERANCE, all_movements, load_from as calendar_from, load_queries as calendar_queries
from origenlab_api.v2.finance.commands import payee_key
from origenlab_api.v2.finance.caja import _MOVEMENTS_SQL, _POR_PAGAR_SQL, caja
from origenlab_api.v2.finance.gastos import build_gastos_and_compras
from origenlab_api.v2.finance.hoy import _ORDERS_SQL as HOY_ORDERS_SQL, _PAYEES_SQL, _SII_READ_SQL, SII_COMMANDS, sebastian as hoy_sebastian
from origenlab_api.v2.finance.iva import iva_due_on
from origenlab_api.v2.finance.mi_plata import document_item, mi_plata_with
from origenlab_api.v2.finance.partners import paid_by_to_json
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
FALTA_BANCO = "nadie ha anotado el saldo del banco: anótalo con su fecha"
FALTA_TGR = "ningún convenio de la Tesorería anotado: sin dato"
FALTA_VENCE = "falta anotar el día en que el cliente debe pagar a la financiera"
FALTA_PAGO_FACTORA = "nadie ha anotado que el cliente pagó a la financiera"
_ALERTAS_CESION = ("falta_liquidacion", "pago_podria_ser_la_liquidacion", "pagos_de_cliente_no_cuentan")
FALTA_FECHA_IMPORT = "falta el día supuesto en que se pagará el flete, la aduana y el IVA de importación: sin día"

LAPSE_AT = 3  # reglas-chile §10: a Tesorería convenio lapses with 3 unpaid instalments
IDPC_RATE = Decimal("0.125")  # reglas-chile §3 [V]: impuesto de primera categoría 2025-2027, régimen Pro Pyme general
IDPC_FUENTE = "SII Circular 53/2025 (tasa 12,5 % de 2025 a 2027) y la base «ingresos percibidos menos gastos pagados» del régimen Pro Pyme"

# The statements of the panel itself (the rest are the existing reads').
_EXPENSES_SQL = _COST_SQL.replace("select e.category,", "select e.id::text as id, e.notes, e.retencion_clp, e.sin_iva, coalesce(e.paid_on, e.spent_on, e.month) as day, e.category,") + (
    f" and e.month >= date_trunc('month', {_TODO_START}) order by coalesce(e.paid_on, e.spent_on, e.month), e.id")
_CASE_META_SQL = ("select o.id::text as case_id, o.payment_terms, q.quote_number from crm.opportunity o "
                  "left join crm.quote q on q.id = o.won_quote_id where o.stage = 'won'")
_RULE_SQL = "select arriendo_pct_empresa from crm.partner_rule where valid_from <= (now() at time zone 'America/Santiago')::date order by valid_from desc limit 1"
# The facts a person typed (`facts.py`) and the purchase orders / supplier orders of the cases (their files open through the case-document route).
_BANK_SQL = ("select b.id::text as id, b.read_on, b.account, b.amount_clp, b.note, op.display_name as read_by from crm.bank_balance b "
             "join platform.operator op on op.id = b.recorded_by_operator_id where b.removed_at is null order by b.read_on desc, b.created_at desc limit 1")
_SII_BY_COMMAND_SQL = ("select command_name, max(completed_at) as read_at from platform.command_receipt "
                       "where status = 'completed' and command_name = any(%(names)s) group by command_name")
_TGR_SQL = ("select a.id::text as id, a.resolution, a.agreed_on, a.giro_folios, a.total_clp, a.has_condonacion, a.note from crm.tgr_agreement a "
            "where a.removed_at is null order by a.agreed_on, a.resolution")
_TGR_INSTALMENTS_SQL = ("select i.id::text as id, i.agreement_id::text as agreement_id, i.number, i.due_on, i.amount_clp, i.paid_on, i.paid_amount_clp, i.version "
                        "from crm.tgr_agreement_instalment i join crm.tgr_agreement a on a.id = i.agreement_id where a.removed_at is null order by i.agreement_id, i.number")
_CESSION_FACTS_SQL = ("select c.id::text as id, c.client_due_on, c.client_paid_on, op.display_name as client_paid_by from crm.invoice_cession c "
                      "left join platform.operator op on op.id = c.client_paid_recorded_by_operator_id where c.removed_at is null")
_ORDER_FACTS_SQL = ("select so.id::text as id, so.version, so.assumed_pay_on, so.is_estimate, so.import_estimate_clp, so.import_estimate_at, so.import_estimate_by_operator_id::text as import_estimate_by_id, op.display_name as import_estimate_by "
                    "from crm.supplier_order so left join platform.operator op on op.id = so.import_estimate_by_operator_id where so.removed_at is null")
# Every live supplier order (the ones with no pesos yet too), as «Hay que pagar ahora» of `hoy.py` reads them, plus who paid.
_PEDIDOS_SQL = HOY_ORDERS_SQL.replace(" and so.amount_clp is not null and so.amount_clp > 0", "").replace("so.notes,", "so.notes, so.paid_by, so.paid_on as said_on,")
_OC_DOCS_SQL = ("select d.id::text as id, d.opportunity_id::text as case_id, d.kind, d.document_number, d.original_filename, d.content_type, "
                "d.attached_at::text as attached_at from crm.opportunity_document d where d.removed_at is null and d.kind in ('purchase_order', 'supplier_order') "
                "order by d.attached_at, d.id")


def _money(clp: int | None, estimado: bool, fuente: str, nota: str | None = None, **more: Any) -> dict[str, Any]:
    out: dict[str, Any] = {"clp": clp, "estimado": estimado, "fuente": fuente, **more}
    if nota:
        out["nota"] = nota
    return out


def _iso(d: Any) -> str | None:
    return d.isoformat() if isinstance(d, date) else (str(d)[:10] if d else None)


def _docs(items: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """The files of a row as the snapshot shows them (the finance reads call the name `filename`, the case documents `original_filename`)."""
    return [{"id": d["id"], "kind": d.get("kind"), "filename": d.get("filename") or d.get("original_filename"), "content_type": d.get("content_type"),
             "subject_kind": d.get("subject_kind"), "subject_id": d.get("subject_id")} for d in items or []]


def _half(profit: int) -> int:
    """Half of a profit in whole pesos, toward zero: the odd peso stays in the company."""
    return int(profit / 2)


def _share(total: int, weight: Decimal, before: Decimal, whole: Decimal) -> int:
    """The part of `total` that `weight` takes of `whole`, as the DIFFERENCE of running rounded totals, so the parts add up to `total`."""
    return _r(total * (before + weight) / whole) - _r(total * before / whole)


# ── shipments: one freight / customs estimate each ─────────────────────────────────────────────────────────────────────────────

def shipments(fichas: list[dict[str, Any]], orders: list[dict[str, Any]], facts: dict[str, dict[str, Any]] | None = None) -> dict[str, dict[str, Any]]:
    """Per foreign supplier order (one name = one shipment) that has no customs or freight document yet: its sales, the dollars of each
    and ONE estimate split by those dollars. `parts[case_id]` is the neto each sale takes; `estimate` is None when no quote has one.
    `facts` (order id -> version, assumed_pay_on, import_estimate_clp/_at/_by): `assumed_pay_on` is the LATEST day a person assumed for any
    order of the shipment (the import costs are paid after the goods); `pedidos` the orders a person sets it (and the estimate) on. A hand-set
    estimate beats the quotes': when several orders of one shipment carry one, the LATEST typed counts, once, for the whole shipment."""
    facts = facts or {}
    foreign: dict[str, dict[str, Decimal]] = {}  # shipment -> case -> dollars
    of_case: dict[str, list[tuple[str, str]]] = {}  # shipment -> (case, order id)
    currency: dict[str, str] = {}
    for o in orders:
        if o["currency"] != "CLP":
            key = _ship_key(o["supplier_name"])
            foreign.setdefault(key, {}).setdefault(o["case_id"], Decimal(0))
            foreign[key][o["case_id"]] += Decimal(str(o["amount_original"]))
            currency[key] = o["currency"]
            if o.get("id"):
                of_case.setdefault(key, []).append((o["case_id"], o["id"]))
    by_case = {f["case_id"]: f for f in fichas}
    out: dict[str, dict[str, Any]] = {}
    for key, weights in foreign.items():
        members = {c: w for c, w in weights.items() if c in by_case and by_case[c]["cost"]["kind"] in ("real", "mixto", "estimado")
                   and not any(x.get("kind") in ("din", "flete") for x in by_case[c]["cost"]["lines"])}
        if not members:
            continue
        quoted = [(int(x["neto"]), c) for c in members for x in by_case[c]["cost"]["lines"] if x.get("kind") == "est_import" and int(x["neto"]) > 0]
        ids = [i for c, i in of_case.get(key, []) if c in members and i in facts]
        typed = max(((facts[i]["import_estimate_at"], i) for i in ids if facts[i].get("import_estimate_clp") is not None), default=None)
        estimate = int(facts[typed[1]]["import_estimate_clp"]) if typed else (max(quoted)[0] if quoted else None)
        whole, before, parts = sum(members.values()), Decimal(0), {}
        for c in sorted(members):
            parts[c] = _share(estimate, members[c], before, whole) if estimate is not None else None
            before += members[c]
        goods = sum(int(x["neto"]) + int(x.get("iva") or 0) for c in members for x in by_case[c]["cost"]["lines"] if x.get("kind") == "pedido" and _ship_key(x.get("supplier") or "") == key)
        out[key] = {"key": key, "supplier": next(str(o["supplier_name"]) for o in orders if _ship_key(o["supplier_name"]) == key),
                    "currency": currency[key], "weights": members, "dollars": whole, "estimate": estimate, "estimate_typed": ({"por": facts[typed[1]].get("import_estimate_by"), "el": str(typed[0])[:10]} if typed else None), "parts": parts, "goods_clp": goods,
                    "assumed_pay_on": max((facts[i]["assumed_pay_on"] for i in ids if facts[i]["assumed_pay_on"]), default=None),
                    "sin_pedido_real": bool(ids) and all(facts[i].get("is_estimate") for i in ids),  # every order of it is only a cost taken from a quote
                    "pedidos": [{"id": i, "version": int(facts[i]["version"]), "fecha_supuesta": _iso(facts[i]["assumed_pay_on"]),
                                "import_estimate_clp": facts[i].get("import_estimate_clp"),
                                # what the inverse of an edit sends back, so an undone estimate keeps its old day and author
                                "import_estimate_at": facts[i]["import_estimate_at"].isoformat() if facts[i].get("import_estimate_at") else None,
                                "import_estimate_by_id": facts[i].get("import_estimate_by_id")} for i in ids]}
    return out


# ── ventas ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _lineas(f: dict[str, Any], ships: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int, int | None]:
    """The cost lines of a sale (the quote's estimated import line is replaced by the share of EACH shipment the sale is in) -> (lines, costo neto,
    import share: the sum of its shares, None while some shipment has no estimate)."""
    lines, costo = [], 0
    for x in f["cost"]["lines"]:
        kind = x.get("kind")
        if ships and kind == "est_import":
            continue
        est = kind in ("est_import", "est_producto") or (x.get("currency", "CLP") != "CLP" and (x.get("fx") or {}).get("kind") == "estimado") or \
            (x.get("currency", "CLP") != "CLP" and kind == "pedido" and not x.get("paid_on"))
        costo += int(x["neto"])
        lines.append({"concepto": _CONCEPTO.get(kind, "compra"), "proveedor": x["supplier"], "neto": int(x["neto"]), "iva": int(x["iva"]),
                      "con_iva": int(x["total"]), "pagado_el": _iso(x.get("paid_on")), "estimado": est,
                      **({"falta": "estimado de la cotización: falta el costo real"} if kind in ("est_import", "est_producto") else {}),
                      "fuente": x["source"]})
    parts: list[int | None] = []
    for ship in ships:
        part = ship["parts"].get(f["case_id"])
        parts.append(part)
        if part is not None:
            lines.append({"concepto": "importacion_estimada", "proveedor": "Flete + aduana (estimado)", "neto": part, "iva": None, "con_iva": None,
                          "pagado_el": None, "estimado": True,
                          "fuente": f"Envío «{ship['supplier']}»: una sola estimación de ≈ ${_es(ship['estimate'])} neto ({_origen(ship)}), "
                                    f"repartida por valor en dólares: {_es(f_usd(ship['weights'][f['case_id']]))} de {_es(f_usd(ship['dollars']))}"})
        else:
            lines.append({"concepto": "importacion_estimada", "proveedor": "Flete + aduana (sin estimar)", "neto": None, "iva": None, "con_iva": None,
                          "pagado_el": None, "estimado": True, "falta": "ninguna cotización del envío estima el flete y la aduana",
                          "fuente": f"Envío «{ship['supplier']}»: sin estimación"})
    return lines, costo, (None if not parts or None in parts else sum(parts))  # type: ignore[arg-type]


def _origen(ship: dict[str, Any]) -> str:
    t = ship["estimate_typed"]
    return f"estimación anotada por {t['por']} el {t['el']}" if t else "la más alta de las cotizaciones del envío"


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


def _ficha_actual(f: dict[str, Any], neto: int, ganancia: int, part: int | None, ships: list[dict[str, Any]]) -> dict[str, Any]:
    """The profit the current Finanzas ficha (`venta.py`) gives the same sale and why it differs: the ficha adds the freight of THIS sale's own quote and nothing else;
    the panel takes one estimate per shipment, split by dollars (the owners' rule). Only said when there is a shipment, i.e. when the two can differ."""
    suyo = sum(int(x["neto"]) for x in f["cost"]["lines"] if x.get("kind") == "est_import")
    antes = neto - int(f["cost"]["neto"]) - int(f["renta"]["reserva"])
    texto = (f"La ficha anterior de Finanzas daba ≈ ${_es(antes)}: " + (f"sumaba el flete y la aduana de la cotización de esta venta (≈ ${_es(suyo)} neto)" if suyo
                                                                          else "no contaba flete ni aduana de este envío")
             + f". Aquí se cuenta una sola estimación por envío, repartida por dólares: la parte de esta venta es ≈ ${_es(part or 0)} neto"
             + ("" if part is not None else " (el envío no tiene estimación)") + ".")
    return {"ficha_actual": {"neto": antes, "diferencia": ganancia - antes, "texto": texto}}


def venta(f: dict[str, Any], today: date, inicio: date, ships: list[dict[str, Any]], meta: dict[str, Any], rows: list[dict[str, Any]],
          anticipos: list[dict[str, Any]], orders: list[dict[str, Any]]) -> dict[str, Any] | None:
    """One sale of the snapshot, or None while its sale amount is unknown (a quote in dollars with no OC: no neto to split)."""
    if f["sale"] is None:
        return None
    sale, case_id = f["sale"], f["case_id"]
    lineas, costo, part = _lineas(f, ships)
    sin_costo = f["cost"]["kind"] == "sin_costo"
    ppm = int(f["renta"]["reserva"])
    factoring = int(f.get("factoring_clp") or 0)
    # the missing import estimate of a shipment: the profit is only provisional
    import_missing = bool(ships) and part is None
    pagos = _pagos(case_id, rows, anticipos)
    dic = sum(p["monto_con_iva"] for p in pagos if p["fecha"] >= inicio.isoformat())
    antes = sum(p["monto_con_iva"] for p in pagos if p["fecha"] < inicio.isoformat())
    collectable = sale["total"] - factoring
    por_cobrar = max(int(f["por_cobrar"]) if f["por_cobrar"] is not None else collectable - dic - antes, 0)
    ganancia = None if sin_costo else sale["neto"] - costo - (part or 0) - ppm
    estimado = sin_costo or f["cost"]["kind"] != "real" or bool(ships) or any(x["estimado"] for x in lineas)
    half = None if ganancia is None else _half(ganancia)
    ganado = saldo = None
    if half is not None and collectable > 0:
        ganado = _r(Decimal(half) * dic / collectable)
        if half > 0:
            ganado = min(ganado, half)  # more arrived than the sale leaves (an advance next to a ceded invoice): never more than the whole half
        saldo = min(_r(Decimal(half) * min(por_cobrar, collectable) / collectable), max(half - ganado, 0)) if half > 0 else _r(Decimal(half) * min(por_cobrar, collectable) / collectable)
    elif half is not None:
        ganado = saldo = 0
    parte = {"ganado": ganado, "con_el_saldo": saldo, "total": half, "estimado": estimado}
    if ganancia is None:
        parte["falta"] = "falta el costo de la compra: no se reparte hasta saberlo"
    invoices = [r for r in rows if r["case"] and r["case"]["id"] == case_id and r["doc_type"] in (33, 34)]
    facturas = [{"id": r["id"], "version": r.get("version"), "folio": r["folio"], "tipo": r["doc_type"], "fecha": r["date"], "neto": r["neto"], "total_con_iva": r["total"], "pagado": r["cobrado"],
                 "saldo": r["por_cobrar"], "cedida": bool(r.get("cesion")), "documents": _docs(r.get("documents"))} for r in invoices]
    faltan: list[dict[str, Any]] = []
    if not invoices:
        faltan.append({"tipo": "papel", "texto": "Falta la factura de esta venta", "fuente": "facturas del SII ligadas al caso"})
    elif f["facturado"] < sale["total"] - INVOICE_TOLERANCE:
        faltan.append({"tipo": "papel", "texto": f"Falta facturar ${_es(sale['total'] - f['facturado'])} con IVA", "fuente": "venta menos lo ya facturado"})
    if sin_costo:
        faltan.append({"tipo": "costo", "texto": "Falta el costo de la compra: sin pedido, sin facturas de compra y la cotización no lo completa",
                       "fuente": "pedidos y facturas de compra del caso"})
    for ship in ships:
        faltan.append({"tipo": "costo", "fuente": f"envío «{ship['supplier']}»",
                       "texto": ("El flete y la aduana son una estimación del envío; falta el documento real" if ship["parts"].get(case_id) is not None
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
    if collectable > 0 and recibido > collectable + INVOICE_TOLERANCE:
        faltan.append({"tipo": "dato", "texto": f"Lo recibido (${_es(recibido)} con IVA) supera lo que se puede cobrar (${_es(collectable)}): ¿el anticipo ya está dentro de lo que depositó la financiera? Revisa antes de repartir",
                       "fuente": "anticipo + cobros de la venta"})
    for w in f.get("warnings") or []:  # the ficha's own hint: an advance and a payment of the same amount may be one money typed twice
        if w.startswith("revisar: el anticipo y un cobro"):
            faltan.append({"tipo": "dato", "texto": w.removeprefix("revisar: ").capitalize(), "fuente": "anticipo y cobros de la factura"})
        elif w.startswith("revisar: las notas de crédito"):
            faltan.append({"tipo": "dato", "texto": w.removeprefix("revisar: ").capitalize(), "fuente": "notas de crédito de las facturas de la venta"})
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
                  **({"importacion_fuente": next(x["fuente"] for x in lineas if x["concepto"] == "importacion_estimada")} if ships else {}),
                  "ppm_neto": ppm, "ppm_tasa": f["renta"]["rate"], "neto_con_importacion": None if sin_costo else costo + (part or 0)},
        "ganancia": {"neto": ganancia, "estimado": estimado, "formula": "venta neto − costo neto − PPM 0,125 % de la venta neto",
                     "fuente": ("falta el costo de la compra" if sin_costo else
                                "costo real de los pedidos y las facturas de compra" + (" más una estimación de flete y aduana por envío" if ships else "")
                                + "".join(f". Flete y aduana del envío «{s['supplier']}»: ≈ ${_es(s['estimate'])} neto en total ({_origen(s)}), repartido por dólares" if s["estimate"] is not None
                                          else f". Flete y aduana del envío «{s['supplier']}»: ninguna cotización lo estima" for s in ships)),
                     **(_ficha_actual(f, sale["neto"], ganancia, part, ships) if ships and ganancia is not None else {}),
                     **({"falta": "falta el costo de la compra"} if sin_costo else {}),
                     **({"falta": "falta el flete y la aduana del envío (ninguna cotización lo estima): la ganancia es provisoria"} if import_missing else {})},
        "mitad_cada_uno": {"sebastian": half, "tatiana": half, "nota": "Los dos reciben lo mismo; si la ganancia es impar, el peso sobrante queda en la empresa."},
        "por_socio": {"tatiana": parte, "sebastian": dict(parte)},
        "pct_cobrado": min(round(100 * dic / collectable, 1), 100.0) if collectable > 0 else 0.0,
        "cobrado_en_dic_con_iva": dic, "cobrado_antes_del_1_dic_con_iva": antes, "cobrado_total_con_iva": recibido,
        "por_cobrar_con_iva": por_cobrar, "descuento_factoring": factoring,
        "facturas": facturas, "pagos": pagos, "falta": faltan, "estado": estado, "estado_texto": texto,
        # what a save on the case needs, so no command reads it first: the case's version, its advance (one per sale: a new one REPLACES it),
        # the neto the client's OC says (and the quote's), the day the profit was shared out
        "caso_version": (f.get("won_amount") or {}).get("case_version"), "anticipo": f.get("advance_received"), "repartida_el": f.get("distributed_on"),
        "monto_oc": ({"neto": int(f["won_amount"]["oc_net"]), "motivo": "", "antes": int(f["won_amount"]["quoted_net"] or 0)}
                     if (f.get("won_amount") or {}).get("oc_net") is not None else None),
    }
    if ships:  # the orders of each shipment: where its freight + customs estimate and its assumed pay day are set (`envio` = the first, for older screens)
        out["costo"]["envios"] = [{"proveedor": s["supplier"], "estimacion_clp": s["estimate"], "estimacion_anotada": s["estimate_typed"],
                                   "fecha_supuesta": _iso(s["assumed_pay_on"]), "pedidos": s["pedidos"]} for s in ships]
        out["costo"]["envio"] = out["costo"]["envios"][0]
    return out


# ── partners ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _confirmable(items: list[dict[str, Any]], fuente: str, nota: str | None = None) -> dict[str, Any]:
    conf = sum(t["amount_clp"] for t in items if t["status"] == "confirmada")
    pend = sum(t["amount_clp"] for t in items if t["status"] == "por_confirmar")
    out = _money(conf + pend, False, fuente, nota, confirmado=conf, por_confirmar=pend, n=len(items),
                 n_sin_comprobante=sum(1 for t in items if not t["documents"]))
    return out


def _contado(e: dict[str, Any], rent_pct: Decimal) -> int:
    """What a company expense counts for: the rent only by the company's share of it."""
    amount = int(e["amount_clp"])
    return _r(Decimal(amount) * rent_pct) if e["category"] == "arriendo" else amount


def _gastos(expenses: list[dict[str, Any]], rent_pct: Decimal, docs: dict[tuple[str, str], list[dict[str, Any]]]) -> tuple[dict[str, Any], int]:
    items = []
    for e in expenses:
        counted = _contado(e, rent_pct)
        paid = {"partner_a": "cuenta de la empresa, la mueve Tatiana", "partner_b": "plata de Sebastián"}.get(e["paid_by"], "cuenta de la empresa")
        items.append({"id": e.get("id"), "fecha": _iso(e["day"]), "monto": counted, "texto": e["notes"] or e["category"], "pagado_desde": paid, "estimado": False,
                      "documents": _docs(docs.get(("expense", e.get("id")))), "_paid_by": e["paid_by"],
                      "retencion_clp": e.get("retencion_clp"), "sin_iva": bool(e.get("sin_iva"))})
    total = sum(i["monto"] for i in items)
    out = {"total": total, "cada_uno": total // 2, "por_confirmar_con_los_socios": True,
           "items": [{k: v for k, v in i.items() if not k.startswith("_")} for i in items],
           "nota": "Salen UNA vez de la ganancia a repartir, mitad cada socio; nadie se los reembolsa."}
    return out, sum(i["monto"] for i in items if i["_paid_by"] == "partner_a")


def _peso_estimaciones(ventas: list[dict[str, Any]]) -> int:
    """How much of one partner's cashed half rests on an ESTIMATED freight and customs share: half of the estimate of each sale, by the part already collected.
    The real cost can be zero or double, so the half can move this much, either way."""
    return _r(sum(Decimal(v["costo"]["importacion_estimada_neto"] or 0) * Decimal(str(v["pct_cobrado"])) / 100 for v in ventas if v["costo"].get("importacion_estimada_neto")) / 2)


def _titular_tatiana(queda: int, est: bool, peso: int, con_saldo: int, est_saldo: bool, sin_confirmar: int) -> dict[str, Any]:
    """Tatiana's headline as sentences: an advance is not a debt, so «queda_hoy» below zero reads «tu adelanto es mayor», never «retiró de más»."""
    sign = "a_favor" if queda >= 0 else "adelanto_mayor"
    dudoso = est and peso > abs(queda)  # the estimated costs alone can flip the sign
    if sign == "adelanto_mayor":
        frase = f"Tu adelanto es mayor que tu mitad cobrada por ≈ ${_es(-queda)} (un adelanto no es una deuda)."
    else:
        frase = f"Tu mitad cobrada supera el adelanto que tomaste en ≈ ${_es(queda)}."
    detalle = ["Un adelanto no es una deuda: se descuenta de lo que aún te corresponde." if sign == "adelanto_mayor" else None,
               f"Con el flete y la aduana estimados, esta diferencia puede cambiar de signo: su peso en tu mitad es de hasta ≈ ${_es(peso)}." if dudoso else None]
    cuando = f"Cuando se cobre lo que falta: ≈ ${_es(abs(con_saldo))} {'a tu favor' if con_saldo >= 0 else 'de adelanto sobre tu mitad'}"
    motivos = ["la ganancia de lo cobrado usa un flete y una aduana estimados (aún sin documento)" if est else None,
               "lo que falta cobrar son ventas todavía abiertas" if est_saldo else None,
               f"hay ${_es(sin_confirmar)} de adelantos aún sin confirmar" if sin_confirmar else None]
    return {"sentido": sign, "diferencia": abs(queda), "estimado": est, "puede_cambiar_de_signo": dudoso, "peso_de_las_estimaciones": peso, "frase": frase,
            "motivo_corto": next((m for m in ("flete y aduana estimados" if est else None, "ventas aún abiertas" if est_saldo else None, "adelantos sin confirmar" if sin_confirmar else None) if m), None),
            "detalle": [d for d in detalle if d],
            "cuando_se_cobre": {"clp": con_saldo, "estimado": True, "frase": cuando}, "por_que_aproximado": [m for m in motivos if m],
            "fuente": "su mitad cobrada menos el adelanto que tomó, de los traspasos registrados"}


def socios(ventas: list[dict[str, Any]], transfers: list[dict[str, Any]], expenses: list[dict[str, Any]], rent_pct: Decimal, inicio: date,
           capital_por_poner: int, docs: dict[tuple[str, str], list[dict[str, Any]]] | None = None) -> dict[str, Any]:
    live = [t for t in transfers if t["status"] != "quitada" and t["cuenta"]]
    kind = lambda k: [t for t in live if t["kind"] == k]  # noqa: E731
    gastos, tati_pago = _gastos(expenses, rent_pct, docs or {})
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
        # what the headline leaves out: the sales with no cost line, by name and by what they sold and collected (their profit is unknown)
        falta = {"texto": "no incluye " + ("la venta " if len(sin) == 1 else "las ventas ") + ", ".join(v["cliente"] for v in sin) + ": falta su costo",
                 "ventas": [{"caso_id": v["caso_id"], "cliente": v["cliente"], "venta_neto": v["venta"]["neto"], "cobrado_con_iva": v["cobrado_total_con_iva"]} for v in sin],
                 "venta_neto": sum(v["venta"]["neto"] for v in sin), "cobrado_con_iva": sum(v["cobrado_total_con_iva"] for v in sin)} if sin else None
        cobrada = _money(ganado - cada, est_g, "mitad de la ganancia de lo cobrado desde el 1-dic, menos su mitad de los gastos de la empresa", nota,
                         neto=True, antes_de_gastos=ganado, gastos_restados=cada)
        por_cobrar = _money(saldo, est_s, "mitad de la ganancia de lo que falta cobrar", nota)
        su_mitad = _money(cada, False, "mitad de los gastos de la empresa, por confirmar con los socios", neto=True, por_confirmar_con_los_socios=True)
        if who == "tatiana":
            retiros = _confirmable(kind("retiro"), "retiros de Tatiana registrados (confirmados y por confirmar)")
            queda = cobrada["clp"] - retiros["clp"]
            sin_conf = sum(t["amount_clp"] for t in kind("retiro") if t["status"] == "por_confirmar")
            peso = _peso_estimaciones(ventas)
            titular = _titular_tatiana(queda, est_g, peso, queda + saldo, est_g or est_s, sin_conf)
            out[who] = {"falta": falta, "titular": titular, "mitad_cobrada": cobrada, "mitad_por_cobrar": por_cobrar, "adelanto_tomado": retiros,
                        "queda_hoy": _money(queda, est_g, "su mitad cobrada menos el adelanto que tomó"),
                        "queda_con_el_saldo": _money(queda + saldo, est_g or est_s, "lo que le queda hoy más su mitad de lo que falta cobrar"),
                        "gastos_empresa_que_pago": _money(tati_pago, False, "gastos de la empresa pagados desde su cuenta; ya restados, no se reembolsan"),
                        "gastos_empresa_su_mitad": su_mitad}
        else:
            puso, volvio = _confirmable(kind("entrega"), "entregas de Sebastián registradas (confirmadas y por confirmar)"), \
                _confirmable(kind("te_volvio"), "devoluciones a Sebastián registradas (confirmadas y por confirmar)")
            neto_puesto = puso["clp"] - volvio["clp"]
            debemos = neto_puesto + cobrada["clp"]
            solo_conf = puso["confirmado"] - volvio["confirmado"]
            sin_conf = (puso["por_confirmar"] - volvio["por_confirmar"])
            cerrar = debemos + saldo
            out[who] = {"falta": falta, "mitad_cobrada": cobrada, "mitad_por_cobrar": por_cobrar, "capital_puesto": puso, "devuelto": volvio,
                        "puso_menos_le_volvio_confirmado": _money(solo_conf, False, "solo entregas y devoluciones que la otra persona ya confirmó"),
                        "puso_menos_le_volvio_sin_confirmar": _money(sin_conf, False, "entregas menos devoluciones aún sin confirmar (la otra persona no las ha confirmado)"),
                        "le_debemos_hoy_confirmado": _money(solo_conf + cobrada["clp"], est_g, "solo lo confirmado que puso menos lo que le volvió, más su mitad cobrada"),
                        "si_se_cierra_todo": _money(cerrar, est_g or est_s, "lo que se le debe hoy más su mitad de lo que falta cobrar: lo que recibiría si hoy se cobrara todo lo pendiente y se pagara todo lo debido",
                                                    "no incluye el flete, la aduana y el IVA de importación que aún no se pagan: esos los pondría él y se le devolverían"),
                        "le_debemos_hoy": _money(debemos, est_g, "lo que puso menos lo que le volvió, más su mitad cobrada"),
                        "le_debemos_con_el_saldo": _money(debemos + saldo, est_g or est_s, "lo que se le debe hoy más su mitad de lo que falta cobrar"),
                        "capital_por_poner": _money(capital_por_poner, True, "flete, aduana y arancel estimados de los envíos sin documento", neto=True),
                        "puso_menos_le_volvio": _money(neto_puesto, False, "entregas menos devoluciones"),
                        "gastos_empresa_su_mitad": su_mitad}
    return out


def reparto(ventas: list[dict[str, Any]], expenses: list[dict[str, Any]], rent_pct: Decimal, inicio: date) -> dict[str, Any]:
    """«Reparto del mes» and «En qué se fue, por venta»: where each peso collected since the accounts' start went, under the SAME rule as `socios`.

    A sale's partner half, its IVA and its PPM are spread over its collections by running rounded totals (so the months add up to `socios`' `ganado`
    exactly); what is left of a collection is capital that goes back (and the odd peso of an odd profit). A sale with no cost has no profit: its
    collections are listed as «sin ficha», never split. The company's expenses of the month come off once, half each partner."""
    since = inicio.isoformat()
    rows: dict[tuple[str, str], dict[str, Any]] = {}
    for v in ventas:
        collectable = v["venta"]["total_con_iva"] - v["descuento_factoring"]
        half, cum, before = v["mitad_cada_uno"]["tatiana"], 0, {"t": 0, "i": 0, "p": 0}
        for p in (p for p in v["pagos"] if p["fecha"] >= since):
            cum = min(cum + p["monto_con_iva"], max(collectable, 0))  # collected past the sale earns nothing more (same cap as the ficha)
            r = rows.setdefault((p["fecha"][:7], v["caso_id"]), {"caso_id": v["caso_id"], "cliente": v["cliente"], "cobrado": 0, "iva": 0, "ppm": 0, "tatiana": 0, "sebastian": 0,
                                                                  "capital": 0, "estimado": bool(v["por_socio"]["tatiana"]["estimado"]), "sin_ficha": half is None})
            r["cobrado"] += p["monto_con_iva"]
            if half is None or collectable <= 0:
                continue
            now = {"t": _r(Decimal(half) * cum / collectable), "i": _r(Decimal(v["venta"]["iva"]) * cum / collectable), "p": _r(Decimal(v["costo"]["ppm_neto"]) * cum / collectable)}
            r["tatiana"] += now["t"] - before["t"]
            r["sebastian"] += now["t"] - before["t"]
            r["iva"] += now["i"] - before["i"]
            r["ppm"] += now["p"] - before["p"]
            before = now
    for r in rows.values():
        r["capital"] = 0 if r["sin_ficha"] else r["cobrado"] - r["iva"] - r["ppm"] - r["tatiana"] - r["sebastian"]
    gastos: dict[str, int] = {}
    for e in expenses:
        if _iso(e["day"]) >= since:
            gastos[_iso(e["day"])[:7]] = gastos.get(_iso(e["day"])[:7], 0) + _contado(e, rent_pct)
    meses = []
    for mes in sorted({m for m, _ in rows} | set(gastos)):
        mine = sorted((r for (m, _), r in rows.items() if m == mes), key=lambda r: -r["cobrado"])
        fichadas = [r for r in mine if not r["sin_ficha"]]
        half_g = gastos.get(mes, 0) // 2
        sum_ = lambda k, L=fichadas: sum(r[k] for r in L)  # noqa: E731
        meses.append({"mes": mes, "entro": sum(r["cobrado"] for r in mine), "iva": sum_("iva"), "ppm": sum_("ppm"), "capital": sum_("capital"),
                      "ganancia_repartida": sum_("tatiana") + sum_("sebastian"), "gastos_empresa": gastos.get(mes, 0), "gastos_cada_uno": half_g,
                      "tatiana": sum_("tatiana") - half_g, "sebastian": sum_("sebastian") - half_g,
                      "estimado": any(r["estimado"] for r in fichadas), "ventas": [r for r in fichadas], "sin_ficha": [r for r in mine if r["sin_ficha"]]})
    por_venta: dict[str, dict[str, Any]] = {}
    for r in rows.values():
        t = por_venta.setdefault(r["caso_id"], {**{k: 0 for k in ("cobrado", "iva", "ppm", "tatiana", "sebastian", "capital")}, "caso_id": r["caso_id"], "cliente": r["cliente"],
                                                 "estimado": r["estimado"], "sin_ficha": r["sin_ficha"]})
        for k in ("cobrado", "iva", "ppm", "tatiana", "sebastian", "capital"):
            t[k] += r[k]
    return {"regla": "De cada cobro desde el 1-dic: el IVA y el PPM de la venta van al SII, cada socio recibe su mitad de la ganancia, y el resto es capital que vuelve (con el peso sobrante). "
                     "Los gastos de la empresa salen una vez de la ganancia del mes, mitad cada uno, por confirmar con los socios.",
            "meses": meses, "por_venta": sorted(por_venta.values(), key=lambda r: -r["cobrado"])}


def puente_iva(rep: dict[str, Any], imp: dict[str, Any], ventas: list[dict[str, Any]]) -> None:
    """Two correct IVA figures for one month, both kept: «IVA de las ventas cobradas» (`reparto`, each sale when the client pays) and the F29's débito (the
    facturas issued in the month). Adds `puente_iva` to each month that has both, with the pieces that explain the difference and one plain sentence."""
    debito = {p["periodo"]: p["debito"] for p in imp["periodos_f29"] if p["debito"] is not None}
    if imp["proximo_f29"]:
        debito.setdefault(imp["proximo_f29"]["periodo"], imp["proximo_f29"]["debito"])
    by_id = {v["caso_id"]: v for v in ventas}
    for m in rep["meses"]:
        d = debito.get(m["mes"])
        if d is None or d == m["iva"]:
            continue
        fuera = [r for r in m["ventas"] if r["iva"] and not any(f["fecha"][:7] == m["mes"] for f in by_id.get(r["caso_id"], {}).get("facturas", []) if f["tipo"] != 61)]
        partidas = [{"texto": f"{r['cliente']}: cobrado en el mes, sin factura de este mes", "monto": -r["iva"]} for r in fuera]
        resto = d - (m["iva"] - sum(r["iva"] for r in fuera))
        m["puente_iva"] = {"iva_de_lo_cobrado": m["iva"], "debito_f29": d, "diferencia": m["iva"] - d, "partidas": partidas,
                           "otras_diferencias": resto, "texto": (
            f"El IVA de lo cobrado en el mes (${_es(m['iva'])}) cuenta cada venta cuando el cliente paga; el débito del F29 (${_es(d)}) cuenta las facturas emitidas en el mes. "
            f"Diferencia: ${_es(abs(m['iva'] - d))}. " + (f"${_es(-sum(p['monto'] for p in partidas))} son cobros de ventas sin factura de este mes (factura de otro mes o aún sin factura). " if partidas else "")
            + f"El resto (${_es(abs(resto))}) {'es IVA de facturas del mes aún no cobradas del todo' if resto >= 0 else 'es IVA cobrado de facturas ya declaradas antes'}.")}


def fuentes(sii_leido: Any, banco: dict[str, Any] | None, giros: list[dict[str, Any]] | None = None, por_orden: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """How fresh each source is, each with ITS OWN day: the SII robot's three reads (sales invoices, purchases, giros), the Tesorería read (typed from its
    page: the newest day a giro total was recorded), the bank balance (typed by a person) and DHL. `por_orden`: import command -> when it last completed;
    without it (older callers) one «SII» line with the newest of them."""
    iso = lambda v: v.isoformat() if hasattr(v, "isoformat") else v  # noqa: E731
    tgr = max((g["tgr_leido_el"] for g in giros or [] if g.get("tgr_leido_el")), default=None)
    sii = ([{"clave": "sii_ventas", "nombre": "SII · facturas emitidas", "estado": "leido" if por_orden.get("import_invoices") else "sin_lectura", "leido_el": iso(por_orden.get("import_invoices")), "por": None},
            {"clave": "sii_compras", "nombre": "SII · facturas de compra", "estado": "leido" if por_orden.get("import_sii_purchases") else "sin_lectura", "leido_el": iso(por_orden.get("import_sii_purchases")), "por": None},
            {"clave": "sii_giros", "nombre": "SII · giros", "estado": "leido" if por_orden.get("import_sii_giros") else "sin_lectura", "leido_el": iso(por_orden.get("import_sii_giros")), "por": None}]
           if por_orden else [{"clave": "sii", "nombre": "SII (facturas, compras y giros)", "estado": "leido" if sii_leido else "sin_lectura", "leido_el": iso(sii_leido), "por": None}])
    return [*sii,
            {"clave": "tesoreria", "nombre": "Tesorería (deuda y convenios)", "estado": "a_mano" if tgr else "sin_lectura", "leido_el": tgr, "por": None},
            {"clave": "banco", "nombre": "Saldo del banco", "estado": "a_mano" if banco else "sin_dato", "leido_el": _iso(banco["read_on"]) if banco else None,
             "por": banco["read_by"] if banco else None},
            {"clave": "dhl", "nombre": "DHL (flete)", "estado": "sin_conectar", "leido_el": None, "por": None}]


# ── the other blocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

def financiamientos(rows: list[dict[str, Any]], sale_ids: set[str], today: date, facts: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    items = []
    for r in rows:
        c = r.get("cesion")
        if not c:
            continue
        paid = [p for p in c["payouts"] if p["amount_clp"] > 0]
        fact = (facts or {}).get(c["id"]) or {}
        due, client_paid = fact.get("client_due_on"), fact.get("client_paid_on")
        items.append({
            "cesion_id": c["id"], "cesion_version": c.get("version"), "documents": _docs(c.get("documents")),
            "factura": r["folio"], "cliente": r["client"], "caso_id": r["case"]["id"] if r["case"] else None,
            "venta": (r["case"]["org_name"] or r["case"]["title"]) if r["case"] else None,
            "factura_neto": r["neto"], "factura_total_con_iva": r["total"], "cedida_el": c["ceded_on"], "factora": c["factor_name"], "factora_rut": c["factor_rut"],
            "monto_cedido_con_iva": c["amount_ceded"], "depositado": c["recibido_clp"], "depositado_el": max((p["paid_on"] for p in paid), default=None),
            "descuento_perdido": c["descuento_clp"], "descuento_pct": round(100 * c["descuento_clp"] / c["amount_ceded"], 1) if c["amount_ceded"] else 0,
            "descuento_nota": "costo de la venta, exento de IVA; baja la ganancia",
            "vence_cliente_a_factora": _iso(due), "vence_fuente": "día anotado a mano" if due else None, "vence_aviso": None if due else FALTA_VENCE,
            "cliente_pago_a_la_factora": {"fecha": _iso(client_paid), "monto": c["amount_ceded"], "anotado_por": fact.get("client_paid_by")} if client_paid else None,
            "cliente_pago_falta": None if client_paid else FALTA_PAGO_FACTORA,
            "atrasado": bool(due) and not client_paid and due < today,
            "enviado_al_socio": None, "enviado_falta": "ninguna tabla liga el depósito de la financiera con un traspaso a un socio",
            "estado_sii": None, "fuente": "cesiones y depósitos de la financiera registrados en el panel",
            "venta_anterior": not r["case"] or r["case"]["id"] not in sale_ids,
            # the whole cycle: what is still held back, each deposit (to be taken out again), and whether any of it is still expected
            "factura_id": r["id"], "estado": c.get("estado") or ("liquidada" if paid else "cedida_sin_liquidar"), "retenido": int(c.get("retenido_clp") or 0),
            "falta_liquidacion": not any(p["kind"] == "payout" for p in c["payouts"]),
            "alertas": [a for a in r.get("alertas") or [] if a in _ALERTAS_CESION],
            "liquidaciones": [{"id": p["id"], "tipo": "liberacion" if p["kind"] == "release" else "liquidacion", "fecha": _iso(p["paid_on"]), "monto": int(p["amount_clp"]),
                               "retenido": int(p["retained_clp"]), "documento": p.get("document_id")} for p in c["payouts"]]})
    items.sort(key=lambda i: i["factura"])
    return {"items": items, "totales": {"cedido": sum(i["monto_cedido_con_iva"] for i in items), "depositado": sum(i["depositado"] for i in items),
                                         "descuento_perdido": sum(i["descuento_perdido"] for i in items),
                                         # ceded and not settled yet (money that is neither collected nor «por cobrar»), and what the financing companies hold back
                                         "sin_liquidar": {"n": sum(1 for i in items if i["falta_liquidacion"]), "total_con_iva": sum(i["monto_cedido_con_iva"] for i in items if i["falta_liquidacion"])},
                                         "retenido": sum(i["retenido"] for i in items)}}


def banco_real(b: dict[str, Any] | None) -> dict[str, Any] | None:
    """The latest live bank reading as `resumen.saldo_banco_real` says it: the amount, its day, who read it and where from."""
    if b is None:
        return None
    return {"id": b["id"], "clp": int(b["amount_clp"]), "fecha": _iso(b["read_on"]), "cuenta": b["account"], "leido_por": b["read_by"],
            "detalle": b["note"] or f"saldo de «{b['account']}»", "fuente": f"anotado a mano por {b['read_by']}, leído el {b['read_on']:%d-%m-%Y}"}


_REF_ID = re.compile(r"\s*\bID\s+(TEF_[A-Z0-9_]+)\.?", re.I)
_REF_ARCHIVO = re.compile(r"\s*\bArchivo\s+(\S+?\.json)\.?", re.I)


def _referencia(notes: str | None) -> dict[str, Any]:
    """A bank reference typed inside a note («ID TEF_IPE…», «Archivo origenlab-sii/…json») is not a note: it comes out as `referencia_banco` (what the bank calls the
    transfer, and the reading it was copied from) and `notas_sin_referencia` is the note without it, so a screen can show the words and keep the code apart."""
    if not notes:
        return {"referencia_banco": None, "notas_sin_referencia": notes}
    ids, archivos = _REF_ID.findall(notes), _REF_ARCHIVO.findall(notes)
    limpia = _REF_ARCHIVO.sub("", _REF_ID.sub("", notes)).strip() or None
    return {"referencia_banco": {"id": ids[0] if ids else None, "archivo": archivos[0] if archivos else None} if ids or archivos else None, "notas_sin_referencia": limpia}


def alertas_socios(alerts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The current Mi plata's alert «plata de Sebastián en un gasto de la empresa»: money he put in was split to a company expense, or he paid one himself.
    A company expense comes off the profit (half each partner), so money of his that pays one should have paid a sale's cost (his capital)."""
    kinds = {"seba_en_gasto_empresa": "plata que Sebastián entregó, repartida a un gasto de la empresa",
             "seba_pago_gasto_empresa": "gasto de la empresa pagado por Sebastián con su plata"}
    return [{"id": f"seba-{n}", "tipo": a["kind"], "monto": int(a["amount_clp"]), "texto": a["label"], "explicacion": kinds.get(a["kind"], a["kind"]),
             "gasto_id": a.get("expense_id"), "traspaso_id": a.get("transfer_id"), "asignacion_id": a.get("allocation_id"),
             "fuente": "traspasos de Sebastián repartidos y gastos de la empresa registrados"} for n, a in enumerate(alerts, 1)]


def movimientos(transfers: list[dict[str, Any]], ledger: dict[str, Any], banco: dict[str, Any] | None = None,
                docs: dict[tuple[str, str], list[dict[str, Any]]] | None = None, alerts: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    docs = docs or {}
    socios_rows = []
    for t in transfers:
        who = t["partner"]
        socios_rows.append({
            "id": t["id"], "fecha": t["date"], "tipo": t["kind"], "tipo_texto": _TIPO_TRASPASO[t["kind"]], "socio": who, "monto": t["amount_clp"],
            "confirmado": t["status"] == "confirmada", "estado": t["status"], "confirmado_el": t["confirmed"]["at"][:10] if t["confirmed"] else None,
            "comprobante": bool(t["documents"]), "cuenta_en_las_cifras": bool(t["cuenta"]) and t["status"] != "quitada", "antes_del_inicio": t["antes_del_inicio"],
            "pagado_a": "proveedor" if t["paid_to"] == "proveedor" else "empresa", "asignado": t["allocated_clp"], "por_asignar": t["por_separar_clp"],
            "asignaciones": [{"id": a["id"], "monto": a["amount_clp"], "nota": a.get("note"), "destino": {"tipo": a["target"]["kind"], "id": a["target"]["id"], "etiqueta": a["target"]["label"]}}
                             for a in t.get("allocations") or []],
            "notas": t["notes"], "quitada_por": ({"at": t["removed"]["at"], "by": t["removed"]["by"], "reason": t["removed"]["reason"]} if t["removed"] else None),
            **_referencia(t["notes"]),
            "fuente": "traspaso registrado en el panel", "confirma": who if t["kind"] == "te_volvio" else _OTHER[who], "documents": _docs(t["documents"]), "version": t.get("version"),
            # the API refuses a confirmation by the one who registered it or edited it last: the screen offers «Confirmar» to nobody else
            "registrada_por": t.get("registered_by"), "editada_por_id": t.get("updated_by_id")})
    caja_rows = [{"fecha": i["date"], "tipo": i["kind"], "tipo_texto": _TIPO_CAJA.get(i["kind"], i["kind"]), "texto": i["label"], "entra": i["entra"], "sale": i["sale"],
                  "saldo_corrido": i["saldo"], "fecha_estimada": i["fecha_estimada"], "fuente": "movimientos ya registrados en el panel",
                  "documents": _docs(docs.get((i["link"]["kind"], i["link"]["id"]))) if i.get("link") else [],
                  "sujeto": {"tipo": i["link"]["kind"], "id": i["link"]["id"]} if i.get("link") else None} for i in ledger["items"]]
    live = [t for t in socios_rows if t["estado"] != "quitada" and t["cuenta_en_las_cifras"]]
    return {"socios": socios_rows, "caja": caja_rows,
            "resumen": {"n_traspasos": len(live), "n_confirmados": sum(1 for t in live if t["confirmado"]), "n_por_confirmar": sum(1 for t in live if not t["confirmado"]),
                        "n_sin_comprobante": sum(1 for t in live if not t["comprobante"]), "saldo_caja_en_la_base": ledger["saldo"],
                        "saldo_caja_nota": "lo que suman los movimientos ya anotados desde el 1-dic; no es el saldo del banco",
                        "saldo_banco_real": banco_real(banco), "saldo_banco_falta": None if banco else FALTA_BANCO},
            "alertas": alertas_socios(alerts or [])}


def ordenes_de_compra(docs: list[dict[str, Any]], ventas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The live client OC and supplier-order files of the sales shown (`OrdenCompra`): `id` is the case document's id, `caso` the case's UUID
    (the viewer asks the API by case + id, never by path)."""
    by_case = {v["caso_id"]: v for v in ventas}
    return [{"id": d["id"], "tipo": "cliente" if d["kind"] == "purchase_order" else "proveedor", "caso": d["case_id"], "cliente": by_case[d["case_id"]]["cliente"],
             "numero": d.get("document_number"), "archivo": d["original_filename"], "content_type": d.get("content_type"), "fecha": str(d["attached_at"])[:10],
             "fuente": "archivo guardado en el caso (" + ("OC del cliente" if d["kind"] == "purchase_order" else "pedido al proveedor") + ")"}
            for d in docs if d["case_id"] in by_case]


def pedidos_proveedor(orders: list[dict[str, Any]], docs: dict[tuple[str, str], list[dict[str, Any]]], clientes: dict[str, str]) -> list[dict[str, Any]]:
    """The supplier orders of the sales in the panel (and any other with files), each with the papers hung on it (proforma, supplier invoice,
    customs, payment receipts): the «Otros papeles» view. The viewer asks the API by (`supplier_order`, id), never by path."""
    out = []
    for o in orders:
        oid, files = o.get("id"), _docs(docs.get(("supplier_order", o.get("id"))))
        if not oid or (o["case_id"] not in clientes and not files):
            continue
        out.append({"id": oid, "proveedor": o["supplier_name"], "caso": o["case_id"], "cliente": clientes.get(o["case_id"]), "fecha": _iso(o.get("ordered_on")),
                    "moneda": o["currency"], "monto_original": str(o["amount_original"]), "pagado_el": _iso(o.get("paid_on")), "documents": files,
                    "fuente": "pedido a proveedor registrado en el caso"})
    return sorted(out, key=lambda r: r["fecha"] or "", reverse=True)


def _fila_venta(r: dict[str, Any], corto: dict[str, str]) -> dict[str, Any]:
    cid = r["case"]["id"] if r["case"] else None
    return {"id": r["id"], "version": r.get("version"), "folio": r["folio"], "tipo": r["doc_type"], "tipo_texto": _TIPO_FACTURA.get(r["doc_type"], "Documento"), "fecha": r["date"], "cliente": r["client"],
            "caso": (r["case"]["org_name"] or r["case"]["title"]) if r["case"] else None, "caso_id": cid, "razon_social": r["client"], "cliente_corto": corto.get(cid) if cid else None,
            "neto": r["neto"], "iva": r["iva"], "total_con_iva": r["total"],
            "pagado": r["cobrado"], "saldo": r["por_cobrar"], "cedida": bool(r.get("cesion")), "cesion_id": (r.get("cesion") or {}).get("id"),
            # each client payment with its id (to correct or remove it); on a financed invoice the one that looks like the settlement says so
            "pagos": [{"id": p.get("id"), "fecha": p["paid_on"], "monto": p["amount_clp"], "posible_liquidacion": bool(p.get("posible_liquidacion"))} for p in r.get("payments") or []],
            "refiere_a": (r["anula"]["folio"] if r["anula"] else None), "fuente": "registro de ventas del SII y pagos registrados en el panel",
            "documents": _docs(r.get("documents"))}


def _fila_compra(c: dict[str, Any], corto: dict[str, str]) -> dict[str, Any]:
    cid = c["case"]["id"] if c["case"] else None
    return {"id": c["id"], "tipo": c["doc_type"], "proveedor": c["supplier"], "folio": c["folio"], "fecha": c["date"], "neto": c["neto"], "iva_recuperable": c["iva"],
            "total_con_iva": c["total"], "clasificacion": c["classification"], "pagado_por": c["paid_by"], "periodo_sii": None,
            "caso": (c["case"]["org_name"] or c["case"]["title"]) if c["case"] else None, "caso_id": cid, "cliente_corto": corto.get(cid) if cid else None,
            "fuente": "registro de compras del SII", "documents": _docs(c.get("documents"))}


def facturas(rows: list[dict[str, Any]], fichas: list[dict[str, Any]], compras: list[dict[str, Any]], inicio: date, sale_ids: set[str],
             ocs: list[dict[str, Any]] | None = None, pedidos: list[dict[str, Any]] | None = None, corto: dict[str, str] | None = None) -> dict[str, Any]:
    corto = corto or {}
    first = date(inicio.year - (inicio.month <= FACTURAS_FROM_MONTHS), (inicio.month - FACTURAS_FROM_MONTHS - 1) % 12 + 1, 1).isoformat()
    ventas_rows = [_fila_venta(r, corto) for r in rows if r["date"] >= first]
    por_emitir = [{"caso": f["case_id"], "cliente": f["org_name"] or f["title"], "cotizacion": None,
                   "falta_facturar_con_iva": f["sale"]["total"] - f["facturado"], "ya_facturado_con_iva": f["facturado"], "venta_con_iva": f["sale"]["total"],
                   "fuente": "venta con IVA menos lo ya facturado"}
                  for f in fichas if f["case_id"] in sale_ids and f["sale"] and f["sale"]["total"] - f["facturado"] > INVOICE_TOLERANCE]
    compras_rows = [_fila_compra(c, corto) for c in compras if c["date"] and c["date"] >= first]
    return {"ocs": ocs or [], "pedidos": pedidos or [], "ventas": ventas_rows, "por_emitir": por_emitir, "compras": compras_rows}


def anteriores(rows: list[dict[str, Any]], compras: list[dict[str, Any]], inicio: date, ventas: list[dict[str, Any]], corto: dict[str, str]) -> dict[str, Any]:
    """What is from before the accounts' start (1-dic): out of the partners' figures by the owners' decision, but visible and workable. `ventas` are whole
    sale objects (same shape as `ventas[]`, so a screen draws them the same way; «Marcar repartida» works on them: `caso_version`, `repartida_el`), each
    with `estado_reparto` (`repartida` | `por_repartir`); `facturas_venta` / `facturas_compra` are the documents older than the ones `facturas` lists, in the same shape."""
    first = date(inicio.year - (inicio.month <= FACTURAS_FROM_MONTHS), (inicio.month - FACTURAS_FROM_MONTHS - 1) % 12 + 1, 1).isoformat()
    return {"desde_antes_de": inicio.isoformat(), "ventas": ventas, "facturas_venta": [_fila_venta(r, corto) for r in rows if r["date"] < first],
            "facturas_compra": [_fila_compra(c, corto) for c in compras if c["date"] and c["date"] < first],
            "nota": "Las cuentas de los socios parten el 1-dic: lo anterior no entra en sus cifras, pero se ve y se puede marcar como repartido. "
                    "Las facturas de venta y de compra entre octubre y noviembre están en «facturas»."}


# ── supplier orders: the «Pedidos a proveedor» view and «Hay que pagar ahora» ──────────────────────────────────────────────────────

def estimated_orders(salidas: list[dict[str, Any]]) -> set[str]:
    """The supplier orders Gastos calls «estimado» (`gastos.py`): the rows a person flagged `is_estimate` (a cost taken from a quote, never guessed from a
    foreign currency and a missing payment) that nothing proves paid. They count in the sale's profit (flagged «≈») but are no payment to make: not in
    «Hay que pagar ahora», not in the message for Sebastián, not on the calendar. Saving the order as the real one, paying it or attaching its receipt ends it."""
    return {oid for r in salidas if r.get("estado") == "estimado" and (oid := (r.get("refs") or {}).get("supplier_order_id"))}


_ORDER_NUMBER = re.compile(r"(?<![\d-])0*(\d{1,5})\s*-\s*(\d{2})(?![\d-])")


def _ship_key(name: Any) -> str:
    """What identifies a shipment: the supplier and the number of its order («Maker — pedido 2-26» and «MAKER, pedido 002-26» are the same shipment; «… 3-26» is
    another). A name with no order number is keyed by the whole name. shortcut: the number is read from the supplier name only; use an order reference
    column once supplier orders have one."""
    text = " ".join(str(name).casefold().split())
    m = _ORDER_NUMBER.search(text)
    if not m:
        return text
    supplier = " ".join(re.sub(r"[^\w]+", " ", re.sub(r"\b(pedido|orden|oc)\b", " ", _ORDER_NUMBER.sub(" ", text))).split())
    return f"{supplier}#{int(m.group(1))}-{m.group(2)}"


def pedidos(rows: list[dict[str, Any]], ventas: list[dict[str, Any]], ships: dict[str, dict[str, Any]], facts: dict[str, dict[str, Any]],
            salidas: list[dict[str, Any]], docs: dict[tuple[str, str], list[dict[str, Any]]], payees: dict[str, dict[str, Any]], today: date) -> dict[str, Any]:
    """Every live supplier order with what the view needs (original currency and pesos with the dollar it used, paid / arrived, the assumed pay day,
    the shipment's freight and customs estimate, the sales it serves and what each has collected, its papers and payments) and `por_pagar`,
    the unpaid ones grouped as `hoy.sebastian` does (so «Hay que pagar ahora» and its sheet are the same ones the current Finanzas has)."""
    by_case = {v["caso_id"]: v for v in ventas}
    pays: dict[str, list[dict[str, Any]]] = {}
    paid_by: dict[str, Any] = {}
    estimados = estimated_orders(salidas)
    for r in salidas:
        oid = (r.get("refs") or {}).get("supplier_order_id")
        if oid and r.get("kind") == "caso":
            paid_by[oid] = r.get("paid_by")
            pays[oid] = [{"grupo": p["payment_group"], "fecha": _iso(p["paid_on"]), "monto": int(p["amount_clp"]), "pagado_por": p.get("paid_by"), "documento": p.get("document_id")}
                         for p in r.get("payments") or []]
    items = []
    for o in rows:
        oid, clp = o["order_id"], o["amount_clp"]
        ship = ships.get(_ship_key(o["supplier_name"])) if o["currency"] != "CLP" else None
        ship = ship if ship and o["case_id"] in ship["weights"] else None
        served = list(ship["weights"]) if ship else ([o["case_id"]] if o["case_id"] else [])
        ventas_rows = [{"caso_id": c, "cliente": by_case[c]["cliente"], "vendido_con_iva": by_case[c]["venta"]["total_con_iva"],
                        "cobrado_con_iva": by_case[c]["cobrado_total_con_iva"], "por_cobrar_con_iva": by_case[c]["por_cobrar_con_iva"]} for c in served if c in by_case]
        paid = int(o["paid_clp"]) if clp else 0
        who = paid_by.get(oid) or (paid_by_to_json(o["paid_by"]) if o.get("paid_by") else None)
        items.append({
            "id": oid, "version": int(o["version"]), "proveedor": o["supplier_name"], "referencia": o["notes"], "cotizacion_id": o["quote_id"],
            "caso_id": o["case_id"], "cliente": by_case[o["case_id"]]["cliente"] if o["case_id"] in by_case else (o["org_name"] or o["title"]),
            "moneda": o["currency"], "monto_original": float(o["amount_original"]), "monto_clp": int(clp) if clp else None,
            "dolar": {"tasa": round(int(clp) / float(o["amount_original"]), 2), "estimado": o["paid_on"] is None} if clp and o["currency"] != "CLP" else None,
            "pagado_clp": paid, "debe_clp": int(clp) - paid if clp else None, "pedido_el": _iso(o["ordered_on"]), "pagado_el": _iso(o["paid_on"]), "pagado_el_dicho": _iso(o.get("said_on")),
            "pagado_por": who, "estimado": oid in estimados, "esperado_el": _iso(o["expected_arrival_on"]), "recibido_el": _iso(o["received_on"]),
            "fecha_supuesta": _iso((facts.get(oid) or {}).get("assumed_pay_on")),
            "envio": {"proveedor": ship["supplier"], "estimacion_neto": ship["estimate"], "tu_parte_neto": ship["parts"].get(o["case_id"]), "origen": _origen(ship) if ship["estimate"] is not None else None,
                      "ventas": len(ship["weights"])} if ship else None,
            "ventas": ventas_rows, "sin_venta": not ventas_rows, "ya_transfirio_clp": int(o["held_clp"]),
            "documents": _docs(docs.get(("supplier_order", oid))), "pagos": pays.get(oid, [])})
    items.sort(key=lambda i: (i["pedido_el"] or "", i["id"]), reverse=True)
    owed = [o for o in rows if o["amount_clp"] and o["amount_clp"] > 0 and o["order_id"] not in estimados]  # an estimated cost is not a payment to make
    seb = hoy_sebastian(today, owed, {}, payees, {oid: v for (k, oid), v in docs.items() if k == "supplier_order"})
    return {"items": items, "por_pagar": {"transferir": seb["transferir"], "total": seb["transferir_total"], "nosotros": seb["nosotros"]}}


def pagables(salidas: list[dict[str, Any]], estimados: set[str], corto: dict[str, str], sin_fecha: list[dict[str, Any]], orders: list[dict[str, Any]] | None = None,
             payees: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    """The ONE list of what can be paid to a supplier now: an order or a purchase document (freight, customs agent…) with something left to pay and no estimate
    behind it (never an expense, a giro, a customs value or a credit note). «Hay que pagar ahora» and the Registrar's «Pago a proveedor» both read it.
    `por_confirmar_fecha`: what Sebastián will have to put in for imports that no person has given a day (they are in the message for him as «por confirmar fecha»).
    `datos_de_pago`: where to pay each supplier of any order (and «nosotros»), so the door to them exists when nothing is unpaid."""
    items = []
    for r in salidas:
        refs = r.get("refs") or {}
        so, doc = refs.get("supplier_order_id"), (refs.get("purchase_document_ids") or [None])[0]
        if not so and (refs.get("expense_id") or not doc):
            continue  # an expense, a giro, a transfer: nothing to pay a supplier
        total, paid = int(r.get("total") or 0), int(r.get("pagado_clp") or 0)
        if r.get("estado") in ("aduana", "estimado") or r.get("nota_credito") or r.get("estimado") or so in estimados or total <= 0 or paid >= total:
            continue
        case = (r.get("case") or {}).get("id")
        items.append({"id": r["id"], "tipo": "pedido" if so else "compra", "proveedor": r.get("supplier"), "descripcion": r.get("description"), "fecha": r.get("date"),
                      "caso_id": case, "cliente_corto": corto.get(case) or ((r.get("case") or {}).get("org_name")), "moneda": r.get("currency"),
                      "monto_original": r.get("amount_original"), "total_con_iva": total, "pagado_clp": paid, "falta_clp": total - paid,
                      "supplier_order_id": so, "purchase_document_id": None if so else doc, "pagado_por": r.get("paid_by"),
                      "fuente": "pedido al proveedor sin pagar" if so else "factura de compra del SII sin pago anotado"})
    items.sort(key=lambda i: (i["fecha"] or "", i["id"]))
    futuros = [e for e in sin_fecha if e.get("paga") == "sebastian" and e.get("monto")]
    return {"items": items, "total_con_iva": sum(i["falta_clp"] for i in items), "n": len(items),
            "por_confirmar_fecha": [{"texto": e["texto"], "monto": int(e["monto"]), "base": "neto" if e["tipo"] == "importacion_envio" else "con IVA", "estimado": True,
                                     "minimo": bool(e.get("minimo")), "evento": e["id"], "nota": e.get("monto_nota")} for e in futuros],
            "por_confirmar_fecha_total": sum(int(e["monto"]) for e in futuros),
            "datos_de_pago": {"nosotros": (payees or {}).get("nosotros"),
                              "proveedores": [{"supplier_key": k, "proveedor": n, "payee": (payees or {}).get(k)}
                                              for k, n in sorted({payee_key(o["supplier_name"]): str(o["supplier_name"]).split(" — ")[0].strip() for o in orders or []}.items())]},
            "nota": "Lo que se puede pagar hoy a un proveedor: pedidos y facturas de compra con saldo, sin los costos estimados de una cotización. "
                    "«Por confirmar fecha» son pagos de importación (flete, aduana, IVA) que Sebastián tendrá que poner y nadie ha fechado."}


def convenios(agreements: list[dict[str, Any]], instalments: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """The live Tesorería agreements with their instalments: each is `pagada`, `atrasada` (due before today, unpaid) or `por_pagar`; `proxima`
    is the first unpaid one (a late one comes first). `cuota` / `impagas` / `proxima` / `proxima_n` / `ultima` keep the names of the first pass."""
    out = []
    for a in agreements:
        mine = sorted((i for i in instalments if i["agreement_id"] == a["id"]), key=lambda i: i["number"])
        cuotas = [{"id": i["id"], "version": int(i["version"]), "numero": int(i["number"]), "vence": _iso(i["due_on"]), "monto": int(i["amount_clp"]),
                   "pagada_el": _iso(i["paid_on"]), "pagado": int(i["paid_amount_clp"]) if i["paid_amount_clp"] is not None else None,
                   "estado": "pagada" if i["paid_on"] else "atrasada" if i["due_on"] < today else "por_pagar"} for i in mine]
        open_ = [c for c in cuotas if c["estado"] != "pagada"]
        late = [c for c in cuotas if c["estado"] == "atrasada"]
        nxt = open_[0] if open_ else None
        ahead = [c for c in open_ if c["estado"] == "por_pagar"]
        third = ahead[LAPSE_AT - len(late) - 1] if late and len(late) < LAPSE_AT and len(ahead) >= LAPSE_AT - len(late) else None
        caducidad = None
        if len(late) >= LAPSE_AT:
            caducidad = {"nivel": "caducado", "atrasadas": len(late), "limite": LAPSE_AT, "tercera_impaga": None,
                         "texto": f"{len(late)} cuotas impagas: con {LAPSE_AT} el convenio caduca. Mira su estado en Tesorería y regulariza las cuotas."}
        elif late:
            caducidad = {"nivel": "riesgo", "atrasadas": len(late), "limite": LAPSE_AT, "tercera_impaga": third["vence"] if third else None,
                         "texto": f"{'Hay 1 cuota impaga (la ' + str(late[0]['numero']) + ')' if len(late) == 1 else 'Hay ' + str(len(late)) + ' cuotas impagas (las ' + ', '.join(str(c['numero']) for c in late) + ')'}. Con {LAPSE_AT} cuotas impagas el convenio caduca"
                                  + (f"; si no se paga ninguna, la tercera impaga sería la {third['numero']}, del {third['vence'][8:]}-{third['vence'][5:7]}-{third['vence'][:4]}." if third else ".")}
        if caducidad:
            caducidad["nota"] = "Regla general de Tesorería (código «MORA 3 CUOTAS» en su listado). Si la tercera cuota cuenta desde su vencimiento o con plazo de gracia: sin verificar."
        out.append({
            "id": a["id"], "resolucion": a["resolution"], "acordado_el": _iso(a["agreed_on"]), "giros": [int(f) for f in a["giro_folios"]], "total_clp": int(a["total_clp"]),
            "con_condonacion": bool(a["has_condonacion"]), "nota": a["note"], "cuotas": cuotas,
            "pagadas": sum(1 for c in cuotas if c["estado"] == "pagada"), "atrasadas": len(late), "por_pagar": len(open_) - len(late),
            "monto_pagado": sum(c["pagado"] or 0 for c in cuotas if c["estado"] == "pagada"), "monto_atrasado": sum(c["monto"] for c in late),
            "monto_que_falta": sum(c["monto"] for c in open_), "caducidad": caducidad,
            "cuota": nxt["monto"] if nxt else None, "impagas": len(open_),
            "impaga_detalle": f"{len(late)} atrasada(s), {len(open_) - len(late)} por pagar" if open_ else None,
            "proxima": nxt["vence"] if nxt else None, "proxima_n": nxt["numero"] if nxt else None, "ultima": cuotas[-1]["vence"] if cuotas else None,
            "fuente": "convenio de la Tesorería anotado a mano (resolución, giros y cuotas)"})
    return out


def _dia_chile(v: str) -> str:
    """The Chilean calendar day of a moment (`2026-12-23T20:18:55+00:00` -> `2026-12-23`) or of a plain day."""
    return datetime.fromisoformat(v).astimezone(ZoneInfo("America/Santiago")).date().isoformat() if len(v) > 10 else v


def _dmy(iso: Any) -> str:
    d = _iso(iso) or ""
    return f"{d[8:10]}-{d[5:7]}-{d[:4]}"


def impuestos(iva_rows: list[dict[str, Any]], giros: list[dict[str, Any]], today: date, net_by_month: dict[str, int], ppm_rate: float | None,
              convs: list[dict[str, Any]] | None = None, docs: dict[tuple[str, str], list[dict[str, Any]]] | None = None,
              proyecciones: dict[str, int] | None = None) -> dict[str, Any]:
    """The tax block. A giro says what is KNOWN about its agreement: `con_convenio` (a live agreement covers it), `sin_convenio` (Tesorería was read and no
    agreement covers it) or `sin_lectura` (nobody has read Tesorería for it: «sin convenio» is never said as a fact then). `proyecciones` (period -> the
    calendar's IVA projection, which counts the won sales not yet invoiced) is shown next to the F29 figure of the registered documents, with the bridge."""
    convs, docs, proyecciones = convs or [], docs or {}, proyecciones or {}
    in_agreement: dict[int, list[str]] = {}
    for c in convs:
        for f in c["giros"]:
            in_agreement.setdefault(f, []).append(c["resolucion"])
    periodos = []
    for r in iva_rows:
        rec = r.get("recorded")
        if not rec:
            continue
        official = rec.get("source") == "f29"
        periodos.append({"periodo": r["period"], "version": rec.get("version"), "anotado": official, "debito": r["vat_debit"] if official else None, "credito": r["vat_credit"] if official else None,
                         "remanente_anterior": r["carried_credit"] if official else None, "ppm_tasa": float(rec["ppm_rate"]) if rec.get("ppm_rate") is not None else None,
                         "ppm": rec.get("ppm_amount"), "total_f29": int(rec.get("f29_total") or 0), "pagado_el": _iso(rec.get("paid_on")),
                         "pagado": int(rec.get("paid_amount") or 0), **({"nota": rec["notes"]} if rec.get("notes") else {}),
                         "fuente": "declaraciones de IVA (F29) registradas en el panel"})
    giros_out = []
    for g in giros:
        folio, read, total = int(g["folio"]), g.get("tgr_read_on"), g.get("tgr_total_clp")
        estado = "con_convenio" if folio in in_agreement else "sin_convenio" if read else "sin_lectura"
        giros_out.append({
            "id": g.get("id"), "folio": folio, "periodo": g["period"].strftime("%Y-%m"), "emitido": _iso(g["issued_on"]), "vence": _iso(g["due_on"]), "saldo_sii": int(g["balance"]),
            "estado": g["status"], "convenio": ", ".join(in_agreement[folio]) if folio in in_agreement else g.get("convenio") or None,
            "en_convenio_anotado": folio in in_agreement, "vencido": g["due_on"] < today, "estado_convenio": estado,
            "total_con_recargos_tgr": int(total) if total else None, "tgr_leido_el": _iso(read),
            "total_fuente": f"Tesorería, certificado de deuda leído el {_dmy(read)}" if read else None,
            "total_nota": (f"con reajuste, interés y multa, según Tesorería el {_dmy(read)}; el saldo del SII no los incluye" if read
                           else "sin lectura de Tesorería: el saldo del SII no incluye reajuste, interés ni multa, y no sabemos si hay convenio"),
            "sii_leido_el": _iso(g.get("last_seen_on")), "fuente": "giros registrados en el panel",
            "documents": _docs(docs.get(("tax_giro", g.get("id"))))})
    upcoming = [r for r in iva_rows if r["due_on"] >= today.isoformat() and r["status"] != "pagado"]
    cur = upcoming[0] if upcoming else (iva_rows[-1] if iva_rows else None)
    proximo = siguiente = None
    if cur is not None:
        ppm = _r(Decimal(net_by_month.get(cur["period"], 0)) * Decimal(str(ppm_rate or 0)))
        proximo = {"periodo": cur["period"], "vence": cur["due_on"], "debito": cur["vat_debit"], "credito": cur["vat_credit"], "remanente_anterior": cur["carried_credit"],
                   "ppm": ppm, "a_pagar": cur["to_pay"] + ppm, "estimado": True,
                   "fuente": "IVA de las facturas y compras registradas del mes, más el PPM de sus ventas; no incluye el IVA de importaciones aún sin documento"}
        proy = proyecciones.get(cur["period"])
        if proy is not None and proy != cur["to_pay"]:
            proximo["puente"] = {"iva_registrado": cur["to_pay"], "iva_con_ventas_sin_facturar": proy, "diferencia": proy - cur["to_pay"],
                                 "texto": (f"Esta cifra cuenta lo ya facturado y comprado. El calendario suma además el IVA de las ventas ganadas que se facturarían este mes, "
                                           f"menos el IVA de importación estimado: IVA ≈ ${_es(proy)} en vez de ${_es(cur['to_pay'])}, "
                                           f"≈ ${_es(abs(proy - cur['to_pay']))} {'más' if proy > cur['to_pay'] else 'menos'}; con el PPM de ${_es(ppm)} serían ≈ ${_es(proy + ppm)} en total.")}
        nxt = date.fromisoformat(cur["period"] + "-01")
        nxt = date(nxt.year + (nxt.month == 12), nxt.month % 12 + 1, 1)
        key = nxt.strftime("%Y-%m")
        proy_next = proyecciones.get(key)
        siguiente = {"periodo": key, "vence": iva_due_on(nxt).isoformat(), "a_pagar": proy_next, "solo_iva": proy_next is not None,
                     "falta": ("proyección solo del IVA: ventas ganadas aún sin facturar con entrega supuesta ese mes, menos el IVA de importación estimado; "
                               "falta el PPM y las ventas que aún no se ganan" if proy_next is not None
                               else "depende de las ventas y del IVA de importación del mes: aún no hay con qué estimarlo"), "rango": None}
    overdue = [g for g in giros_out if g["vencido"]]
    sin_convenio = next(iter(sorted((g for g in overdue if g["estado_convenio"] == "sin_convenio"), key=lambda g: g["vence"])), None)
    sin_lectura = sorted((g for g in overdue if g["estado_convenio"] == "sin_lectura"), key=lambda g: g["vence"])
    leidos = [g for g in giros_out if g["total_con_recargos_tgr"]]
    deuda = None
    if leidos:
        deuda = {"total_con_recargos": sum(g["total_con_recargos_tgr"] for g in leidos), "saldo_sii": sum(g["saldo_sii"] for g in leidos), "leido_el": min(g["tgr_leido_el"] for g in leidos),
                 "giros_leidos": len(leidos), "giros_total": len(giros_out),
                 "fuente": f"Tesorería, certificado de deuda leído el {_dmy(min(g['tgr_leido_el'] for g in leidos))}",
                 "nota": "El saldo del SII no incluye reajuste, interés ni multa, y no descuenta lo que ya se pagó en convenios: la deuda real es la de Tesorería."}
    return {"periodos_f29": periodos, "giros": giros_out, "convenios": convs, "convenios_falta": None if convs else FALTA_TGR, "deuda_tgr": deuda,
            "giro_sin_convenio": ({"folio": sin_convenio["folio"], "saldo_sii": sin_convenio["saldo_sii"], "total_tgr": sin_convenio["total_con_recargos_tgr"],
                                   "vencido_desde": sin_convenio["vence"], "tgr_leido_el": sin_convenio["tgr_leido_el"],
                                   "fuente": f"Tesorería leída el {_dmy(sin_convenio['tgr_leido_el'])}: ningún convenio cubre este giro"} if sin_convenio else None),
            "giros_sin_lectura": [{"folio": g["folio"], "periodo": g["periodo"], "vencido_desde": g["vence"], "saldo_sii": g["saldo_sii"], "sii_leido_el": g["sii_leido_el"],
                                   "convenio_sii": g["convenio"], "texto": "sin lectura de Tesorería: no sabemos si tiene convenio"} for g in sin_lectura],
            "proximo_f29": proximo, "siguiente_f29": siguiente, "renta_at2027": None, "regimen": None, "alertas_fiscales": []}


def alertas_fiscales(imp: dict[str, Any], meses: list[dict[str, Any]], ships: dict[str, dict[str, Any]], por_pagar_pedidos: int, today: date, caja: dict[str, Any]) -> list[dict[str, Any]]:
    """What a contadora flags and a person would not see: a convenio near its lapse, the April renta, the year end. Each says whether its rule is verified
    (`reglas-chile.md`: only [V] rules are shown as fact), the figure, the day, and where the cash is (it is with Sebastián, who pays suppliers himself)."""
    out: list[dict[str, Any]] = []
    for c in imp["convenios"]:
        k = c.get("caducidad")
        if k:
            out.append({"id": f"convenio-{c['resolucion']}", "tipo": "convenio", "nivel": "bad" if k["nivel"] == "caducado" else "warn", "titulo": f"Convenio {c['resolucion']}: riesgo de caducar",
                        "texto": k["texto"], "monto": c["monto_atrasado"], "base": "impuesto", "estimado": False, "fecha": k["tercera_impaga"], "verificado": True,
                        "fuente": "reglas de Tesorería (convenio general: caduca con 3 cuotas impagas) y las cuotas leídas en su página", "detalle": [k["nota"]]})
    m = next((x for x in reversed(meses) if x["ganancia_repartida"] > 0), None)
    if m:
        base, ppm = int(m["ganancia_repartida"]), int(m["ppm"])
        tax = _r(Decimal(base) * IDPC_RATE)
        mes = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][int(m["mes"][5:7]) - 1]
        out.append({"id": "renta", "tipo": "renta", "nivel": "warn", "titulo": "Renta de abril: el PPM no la cubre",
                    "texto": f"La ganancia cobrada en {mes} (≈ ${_es(base)} neto) pagaría ≈ ${_es(tax)} de impuesto de primera categoría (12,5 %) en abril de 2027; "
                             f"el PPM de esas ventas es ${_es(ppm)}. La caja está con Sebastián: la caja de la empresa el {_dmy(caja['banco']['fecha']) if caja.get('banco') else 'día de la lectura'} era "
                             f"${_es(caja['inicial'])}.",
                    "monto": tax, "base": "neto", "estimado": True, "fecha": None, "verificado": True, "fuente": IDPC_FUENTE,
                    "detalle": [f"Tasa 12,5 % de 2025 a 2027 (régimen Pro Pyme). 12,5 % de ${_es(base)} = ${_es(tax)}; se descuenta el PPM pagado en el año.",
                                "La base real es todo lo cobrado en 2026 menos lo realmente pagado en 2026; aquí solo se mide lo cobrado desde el 1-dic y no se restan los gastos de la empresa ni el costo ya pagado.",
                                "El régimen Pro Pyme se infiere de la tasa de PPM (0,125 %): confírmalo en SII › Mis datos. La fecha de abril de 2027 aún no está publicada.",
                                "Lo que la dueña retire paga además impuesto global complementario, con el de primera categoría como crédito: no está calculado."]})
    if today.month == 12 and today.day <= 31:
        dias = (date(today.year, 12, 31) - today).days
        nombre = lambda sh: "una compra estimada, aún sin pedido" if sh.get("sin_pedido_real") else f"el envío «{sh['supplier']}»"  # noqa: E731
        flete = [{"texto": f"Flete y aduana de {nombre(sh)}", "monto": int(sh["estimate"])} for sh in ships.values() if sh["estimate"]]
        costo = [{"texto": f"Costo de {nombre(sh)}", "monto": int(sh["goods_clp"])} for sh in ships.values() if sh.get("sin_pedido_real") and sh["goods_clp"]]
        pedidos_ = [{"texto": "Pedidos a proveedores sin pagar", "monto": int(por_pagar_pedidos)}] if por_pagar_pedidos else []
        f, c, ped = sum(i["monto"] for i in flete), sum(i["monto"] for i in costo), int(por_pagar_pedidos)
        if f + c + ped:
            partes = ([f"con documento, por pagar ≈ ${_es(ped)} con IVA (pedidos a proveedores)"] if ped else []) + \
                     ([f"estimado, aún sin documento ni pago: ≈ ${_es(f)} neto de flete y aduana"] if f else []) + \
                     ([f"estimado, aún sin pedido: ≈ ${_es(c)} de costo de compras"] if c else [])
            out.append({"id": "cierre_de_ano", "tipo": "cierre_de_ano", "nivel": "warn", "titulo": "Fin de año: un gasto baja el impuesto de 2026 solo si se paga antes del 31-12",
                        "texto": f"Quedan {dias} días. " + "; ".join(partes).capitalize() + ". Lo pagado hasta el 31-12 cuenta en el impuesto de 2026; lo pagado después, en 2027. Hoy lo paga Sebastián con su plata.",
                        "montos": {"por_pagar_con_iva": ped, "flete_y_aduana_estimado_neto": f, "costo_sin_pedido_estimado": c},
                        "monto": f + c + ped, "base": "estimado", "estimado": True, "fecha": date(today.year, 12, 31).isoformat(), "verificado": True,
                        "fuente": "SII, régimen Pro Pyme: la base es lo percibido menos los gastos efectivamente pagados en el año",
                        "detalle": [f"{i['texto']}: ≈ ${_es(i['monto'])} {'neto, estimado' if i in flete else 'estimado' if i in costo else 'con IVA'}" for i in [*flete, *costo, *pedidos_]]
                                   + ["Que una compra de mercadería se descuente en el año en que se paga, la venda o no, viene de una fuente secundaria (Circular 62/2020): sin verificar en el sitio del SII.",
                                      "Pagar antes solo para bajar el impuesto de este año es decisión de los socios: el IVA de importación es crédito y la caja también cuenta.",
                                      "Si un pago hecho por Sebastián desde su cuenta vale como gasto de la empresa: sin verificar."]})
    return out


def _running(start: int, day: dict[str, int]) -> dict[str, int]:
    """The company cash after each day of `day` (day -> net movement), from `start`."""
    run, out = start, {}
    for d in sorted(day):
        run += day[d]
        out[d] = run
    return out


def caja_empresa(ledger: dict[str, Any], banco: dict[str, Any] | None, today: date) -> dict[str, Any]:
    """Where the company cash line starts: the latest bank reading (its day, then the registered movements AFTER that day up to today), else
    what the registered movements since the accounts' start add up to. `origen` says which."""
    if banco is None:
        return {"inicial": int(ledger["saldo"]), "al": today.isoformat(), "origen": "movimientos", "banco": None,
                "nota": FALTA_BANCO + "; se parte de lo que suman los movimientos anotados desde el 1-dic"}
    moved = [i for i in ledger["items"] if banco["fecha"] < i["date"] <= today.isoformat()]
    return {"inicial": banco["clp"] + sum(i["entra"] - i["sale"] for i in moved), "al": today.isoformat(), "origen": "banco", "banco": banco,
            "nota": f"Parte del saldo del banco que {banco['leido_por']} leyó el {banco['fecha'][8:]}-{banco['fecha'][5:7]}-{banco['fecha'][:4]} (${_es(banco['clp'])}), "
                    f"más {len(moved)} movimiento(s) anotado(s) después de ese día"}


def _texto_de_fila(m: dict[str, Any], nombre: str | None) -> str:
    """A calendar row of a sale reads «{short name of the sale} · what it is»: never the email subject of the case nor the client's name twice."""
    if not nombre or m.get("kind") not in ("anticipo", "saldo", "factura", "costo_estimado"):
        return m["label"]  # a retention, a cession, a supplier order, a tax: their own words
    k, label = m["kind"], m["label"]
    folio = re.search(r"· factura (\d+)", label)
    if k == "factura" and folio:
        return f"{nombre} · factura {folio.group(1)}"
    if k == "costo_estimado":
        return f"{nombre} · pedido a proveedor por registrar"
    return f"{nombre} · " + ("anticipo del 50 % de la orden de compra" if k == "anticipo" else "saldo del 50 %" if label.endswith("saldo del 50 %") else "cobro de la venta")


def calendario(moves: list[dict[str, Any]], ships: dict[str, dict[str, Any]], giros: list[dict[str, Any]], today: date, caja: dict[str, Any],
               names: dict[str, str], convs: list[dict[str, Any]] | None = None, financ: list[dict[str, Any]] | None = None,
               estimados: set[str] | None = None, f29_anotados: set[str] | None = None) -> dict[str, Any]:
    """The dated events (`all_movements`, the existing rule) with who pays each outflow. An unpaid supplier order a person gave a day, and the
    import costs of a shipment whose orders carry one, are placed on that day (`fecha_supuesta`, Sebastián's); the others have no day. The
    instalments of a Tesorería agreement are the company's; the day a client must pay a factoring company is informative (nobody pays it)."""
    hasta = today + timedelta(days=90)
    convs = convs or []
    covered = {int(g["folio"]) for g in giros if g.get("convenio")} | {f for c in convs for f in c["giros"]}
    eventos: list[dict[str, Any]] = []
    atrasados: list[dict[str, Any]] = []
    sin_fecha: list[dict[str, Any]] = []
    lejos: list[dict[str, Any]] = []  # dated beyond the window: not listed, but still Sebastián's to put in
    convenio_giros = 0
    sin_pedido_real = 0  # estimated costs: counted in the profit, never a payment to make
    f29_cero = 0  # a month's F29 with no IVA to pay that is already typed: not late, not listed

    def ev(m: dict[str, Any], tipo: str, direccion: str, paga: str | None, fuente: str, falta: str | None, **more: Any) -> dict[str, Any]:
        out = {"id": "", "fecha": m["date"], "direccion": direccion, "tipo": tipo, "monto": m["amount_clp"], "monto_nota": more.pop("monto_nota", None),
               "texto": _texto_de_fila(m, names.get(m.get("case_id") or "")), "estimado": bool(m["estimated"] or m.get("estimado")), "caso": (m["case_id"][:8] if m.get("case_id") in names else None),  # the sale's short id (`ventas[].id`), the one the screens join on
               "fuente": fuente, "falta": falta, **more}
        if paga:
            out["paga"] = paga
        return out

    def place(e: dict[str, Any], overdue: bool) -> None:
        if overdue:
            atrasados.append({**e, "atrasado": True})
        elif e["fecha"] <= hasta.isoformat():
            eventos.append(e)
        elif e.get("paga") == "sebastian":
            lejos.append(e)

    for m in moves:
        k = m["kind"]
        if k == "en_cuenta":
            continue  # money already in the account: it is in the cash, not coming
        if m["direction"] == "entra":
            # an expected collection whose (assumed) day went by is late forever unless somebody registers it: say so, and the «+» registers it
            late_est = m["estimated"] and m["overdue"]
            adv = k == "anticipo"  # the 50 % the client owes when the OC arrives: no factura exists (it is NOT «factura emitida»)
            e = ev(m, "factura" if k == "factura" else "saldo_cliente", "entra", None,
                   ("anticipo del 50 % al recibir la orden de compra; todavía no hay factura" if adv else
                    "factura emitida; el cliente paga a los 30 días" if not m["estimated"] else "plazo de pago de la venta; el día se supone"),
                   (f"se esperaba hacia el {m['date'][8:]}-{m['date'][5:7]}, un día supuesto, y nadie ha anotado el cobro: anótalo con «+» cuando llegue" if late_est
                    else "el día depende de la factura y la entrega: aún no hay documento") if m["estimated"] else
                   (f"el día es el de la orden de compra ({m['date'][8:]}-{m['date'][5:7]}) y nadie ha anotado que el anticipo llegó: anótalo con «+» si ya pagó" if adv else None),
                   fecha_supuesta=bool(m["estimated"]) or adv)
        elif k == "costo_estimado" or (k == "pedido_proveedor" and m.get("order_id") in (estimados or set())):
            sin_pedido_real += 1
            continue
        elif k == "pedido_proveedor":
            assumed = bool(m.get("assumed_pay_on"))
            e = ev(m, "envio_proveedor", "sale", "sebastian", "pedido al proveedor aún sin pagar" + ("; el día de pago lo supuso una persona" if assumed else ""),
                   "los pesos del pedido en dólares son estimados" if m.get("estimado") else None, fecha_supuesta=assumed,
                   **({"pedido": {"id": m["order_id"], "version": m.get("order_version")}} if m.get("order_id") else {}))
        elif k == "iva" and m["label"].startswith("Giro SII"):
            if int(m.get("folio") or 0) in covered:
                convenio_giros += 1
                continue  # covered by a Tesorería convenio: what falls due is an instalment
            read = m.get("tgr_read_on")
            e = ev(m, "giro_vencido" if m["overdue"] else "giro_sii", "sale", "empresa", "giro del SII registrado en el panel", None,
                   monto_nota=(f"total con reajuste, interés y multa según Tesorería al {_dmy(read)}; sin convenio" if read
                               else "saldo del SII, sin recargos; nadie ha leído la Tesorería para este giro"))
        elif k == "iva":
            period = (re.search(r"período (\d{4}-\d{2})", m["label"]) or [None, ""])[1]
            if not m["amount_clp"] and m["overdue"] and period in (f29_anotados or set()):
                f29_cero += 1
                continue  # nothing to pay and the month's F29 is typed: it is not a delay
            e = ev(m, "f29", "sale", "empresa", "IVA de las facturas y compras del período", "el PPM del mes no está incluido" if m["amount_clp"] else None,
                   monto_nota="solo el IVA; el PPM del período no está incluido")
            if not m["amount_clp"]:  # «$0» would read as a bill of zero: the IVA is zero, the PPM is what the F29 may carry, and nobody has typed it
                e["monto"], e["monto_nota"] = None, "sin IVA a pagar este mes; el PPM va en el F29"
                e["falta"] = f"falta anotar el F29 de {period}: su total y el PPM del mes" if period else "falta anotar el F29 del mes"
        else:
            continue
        place(e, bool(m["overdue"]))
    for c in convs:  # an unpaid instalment: the company's, on its due day
        for q in c["cuotas"]:
            if q["estado"] != "pagada":
                place(ev({"date": q["vence"], "amount_clp": q["monto"], "label": f"Cuota {q['numero']} de {len(c['cuotas'])} del convenio {c['resolucion']} de la Tesorería",
                          "estimated": False}, "cuota_convenio_tgr", "sale", "empresa", "convenio de la Tesorería anotado a mano", None,
                         cuota={"id": q["id"], "version": q["version"], "convenio": c["id"]}), q["estado"] == "atrasada")
    sin_cuando = 0
    for f in financ or []:  # a ceded invoice the client has not paid the factor: informative on its due day, late when past
        if f["cliente_pago_a_la_factora"]:
            continue
        if not f["vence_cliente_a_factora"]:
            sin_cuando += 1
            continue
        place(ev({"date": f["vence_cliente_a_factora"], "amount_clp": f["monto_cedido_con_iva"], "label": f"{f['cliente']} · el cliente debe pagar a la financiera la factura {f['factura']}",
                  "estimated": False, "case_id": f["caso_id"]}, "factoring_vence", "informativo", None, "día anotado a mano en la factura cedida", None,
                 monto_nota="con IVA; lo paga el cliente a la financiera, no es plata de la empresa", cesion={"id": f["cesion_id"], "version": f["cesion_version"]}),
              f["atrasado"])
    for f in financ or []:  # what the financing company still holds back comes in when it releases it: the day the client is due to pay it, else no day
        if f["retenido"] <= 0:
            continue
        due, paid = f["vence_cliente_a_factora"], f["cliente_pago_a_la_factora"]
        e = ev({"date": None if paid else due, "amount_clp": f["retenido"], "label": f"{f['cliente']} · {f['factora']} libera la retención de la factura {f['factura']}",
                "estimated": True, "case_id": f["caso_id"]}, "retencion_por_liberar", "entra", None,
               "la financiera libera la retención cuando el cliente le paga; el día es el que anotaron para el cliente" if due and not paid else "retención de la financiera, aún sin día",
               None if due and not paid else ("el cliente ya pagó a la financiera: pídele que libere la retención" if paid else "anota el día en que el cliente debe pagar a la financiera"),
               monto_nota="con IVA; plata de la empresa que la financiera retiene", fecha_supuesta=bool(due and not paid), cesion={"id": f["cesion_id"], "version": f["cesion_version"]})
        if e["fecha"] is None:
            sin_fecha.append(e)
        else:
            place(e, e["fecha"] < today.isoformat())
    for key, sh in sorted(ships.items()):
        if sh.get("sin_pedido_real"):  # its freight and IVA are as much an estimate as the cost: «estimado, sin pedido todavía», not a payment to make
            sin_pedido_real += 1
            continue
        est, day = sh["estimate"], sh["assumed_pay_on"]
        base = {"fecha": _iso(day), "direccion": "sale", "paga": "sebastian", "estimado": True, "caso": None, "falta": None if day else FALTA_FECHA_IMPORT,
                "fecha_supuesta": bool(day), "pedidos": sh["pedidos"]}
        both = [{**base, "id": "", "tipo": "importacion_envio", "monto": est, "monto_nota": "neto; una sola estimación para todo el envío" if est is not None
                 else "ninguna cotización del envío estima el flete y la aduana", "texto": f"Flete y aduana del envío «{sh['supplier']}»",
                 "fuente": "estimación única por envío, repartida por valor en dólares" + (f" ({_origen(sh)})" if sh["estimate_typed"] else "") + ("; el día lo supuso una persona" if day else ""),
                 "import_estimate_clp": est if sh["estimate_typed"] else None, "estimacion": sh["estimate_typed"]},
                {**base, "id": "", "tipo": "iva_importacion", "monto": _r(Decimal(sh["goods_clp"]) * IMPORT_IVA), "minimo": True,
                 "monto_nota": "mínimo: 19 % del valor del pedido; sin arancel ni flete internacional", "texto": f"IVA de importación del envío «{sh['supplier']}»",
                 "fuente": "19 % del valor del pedido al proveedor" + ("; el día lo supuso una persona" if day else "")}]
        for e in both:
            if day is None:
                sin_fecha.append(e)
            else:
                place(e, day < today)
    for n, e in enumerate(sorted(eventos, key=lambda e: (e["fecha"], e["direccion"])), 1):
        e["id"] = f"ev{n:02d}"
    eventos.sort(key=lambda e: (e["fecha"], e["direccion"]))
    for n, e in enumerate(atrasados, 1):
        e["id"] = f"at{n:02d}"
    for n, e in enumerate(sin_fecha, 1):
        e["id"] = f"sf{n:02d}"
    for n, e in enumerate(lejos, 1):
        e["id"] = f"lj{n:02d}"
    seba = [e for e in [*atrasados, *eventos, *lejos, *sin_fecha] if e.get("paga") == "sebastian"]
    aporte_items = [{"evento": e["id"], "fecha": e["fecha"], "monto": e["monto"] or 0, "texto": e["texto"], "estimado": e["estimado"]} for e in seba if e["monto"]]
    # company cash only: it starts from `caja` (the bank reading when there is one)
    day: dict[str, int] = {}
    for e in eventos:
        if e["monto"] and (e["direccion"] == "entra" or e.get("paga") == "empresa"):
            day[e["fecha"]] = day.get(e["fecha"], 0) + (e["monto"] if e["direccion"] == "entra" else -e["monto"])
    run, deficit, low = int(caja["inicial"]), None, None
    for d in sorted(day):
        run += day[d]
        if run < 0 and deficit is None:
            deficit = {"fecha": d, "monto": run}
        if low is None or run < low["monto"]:
            low = {"fecha": d, "monto": run}
    con_fecha = [e for e in eventos if e["monto"]]
    # what the line above leaves out: the company's overdue bills (giros, instalments) it still has to pay, and how much of what comes in is only an assumed day
    vencido = [e for e in atrasados if e["direccion"] == "sale" and e.get("paga") == "empresa" and e["monto"]]
    vencido_total = sum(e["monto"] for e in vencido)
    entradas = [e for e in eventos if e["direccion"] == "entra" and e["monto"] and e["tipo"] != "retencion_por_liberar"]
    supuestas = [e for e in entradas if e.get("fecha_supuesta")]
    hoy_iso = today.isoformat()
    bajo_pagando = min([int(caja["inicial"]) - vencido_total, *[v - vencido_total for v in _running(int(caja["inicial"]), day).values()]])
    pronostico = {
        "vencido_a_pagar": vencido_total, "vencido_n": len(vencido),
        "vencido_texto": "; ".join(f"{e['texto']} (${_es(e['monto'])})" for e in vencido),
        "punto_mas_bajo_pagando_lo_vencido": bajo_pagando,
        "entradas_total": sum(e["monto"] for e in entradas), "entradas_n": len(entradas),
        "entradas_con_dia_supuesto_total": sum(e["monto"] for e in supuestas), "entradas_con_dia_supuesto_n": len(supuestas),
        "entradas_que_llegan_hoy_o_antes": [{"texto": e["texto"], "monto": e["monto"], "fecha": e["fecha"]} for e in supuestas if e["fecha"] <= hoy_iso],
        "sin_supuestos": not supuestas and not vencido_total,
        "nota": ("el mínimo parte del saldo del banco, resta lo ya vencido que la empresa debe pagar (giros y cuotas de convenio) y cuenta lo que entra en el día que se supone, "
                 "no en el día en que de verdad pagará el cliente"),
    }
    notas = []
    if convenio_giros:
        notas.append(f"{convenio_giros} giro(s) cubiertos por un convenio de la Tesorería no se listan" + ("; en su lugar van las cuotas del convenio." if convs else ": sus cuotas no están anotadas."))
    if sin_pedido_real:
        notas.append(f"{sin_pedido_real} costo(s) estimado(s) sin pedido real confirmado no se listan: cuentan en la ganancia (≈), no son un pago que haya que hacer.")
    if f29_cero:
        notas.append(f"{f29_cero} F29 sin IVA a pagar, ya anotado(s), no se listan como atraso.")
    if sin_cuando:
        notas.append(f"{sin_cuando} factura(s) cedida(s) sin día de vencimiento anotado no aparecen: anota cuándo debe pagar el cliente a la financiera.")
    return {
        "hoy": today.isoformat(), "hasta": hasta.isoformat(), "eventos": eventos, "atrasados": atrasados, "sin_fecha": sin_fecha,
        "caja_empresa": caja,
        "primer_deficit": deficit, "punto_mas_bajo": low, "pronostico": pronostico,
        "aporte_sebastian": {"total": sum(i["monto"] for i in aporte_items), "total_con_fecha": sum(i["monto"] for i in aporte_items if i["fecha"]), "items": aporte_items,
                             "nota": "Lo que Sebastián paga con su plata y se le devuelve; los envíos sin día supuesto no tienen fecha."},
        "totales": {"entra_con_fecha": sum(e["monto"] for e in con_fecha if e["direccion"] == "entra"),
                    "sale_con_fecha": sum(e["monto"] for e in con_fecha if e["direccion"] == "sale"),
                    "sale_empresa_con_fecha": sum(e["monto"] for e in con_fecha if e.get("paga") == "empresa"),
                    "sale_sebastian_con_fecha": sum(e["monto"] for e in con_fecha if e.get("paga") == "sebastian")},
        **({"nota": " ".join(notas)} if notas else {}),
    }


def parts_of_payment(v: dict[str, Any], monto: int | None) -> dict[str, int] | None:
    """Whose money an expected payment of `monto` (con IVA) of the sale `v` is: each partner's half, the sale's IVA and PPM, and the rest, which goes back to
    Sebastián as capital. Each part is the payment's share of what the sale can still bring (`venta con IVA − descuento del financiamiento`), the same
    base `ganado` and `con_el_saldo` use, so the parts of every payment of a sale add up to what is left to each partner. None when the profit is not
    known (nothing to split) or the parts do not fit inside the payment."""
    half_t, half_s = v["mitad_cada_uno"]["tatiana"], v["mitad_cada_uno"]["sebastian"]
    collectable = v["venta"]["total_con_iva"] - v["descuento_factoring"]
    if not monto or monto <= 0 or collectable <= 0 or half_t is None or half_s is None:
        return None
    k = Decimal(monto) / Decimal(collectable)
    tatiana, sebastian, impuestos = _r(Decimal(half_t) * k), _r(Decimal(half_s) * k), _r(Decimal(v["venta"]["iva"] + v["costo"]["ppm_neto"]) * k)
    capital = monto - tatiana - sebastian - impuestos
    if capital == -1:  # one peso of rounding: it comes off the taxes, so the parts still add up to the payment
        impuestos, capital = impuestos - 1, 0
    return None if capital < 0 else {"tatiana": tatiana, "sebastian": sebastian, "capital": capital, "impuestos": impuestos}


def parts_of_the_collection(v: dict[str, Any], monto: int | None) -> dict[str, Any]:
    """The bar of «Cobros» of a sale: the next payment when it is known and smaller than the balance, else the whole balance, else (nothing owed) the whole
    sale as it was shared. `base` is con IVA; `cabe` False = the parts do not fit (or the profit is unknown) and the screen says «sin dato»."""
    T, S = v["por_socio"]["tatiana"], v["por_socio"]["sebastian"]
    owed, collectable = v["por_cobrar_con_iva"], v["venta"]["total_con_iva"] - v["descuento_factoring"]
    if T["total"] is None or S["total"] is None or T["con_el_saldo"] is None or S["con_el_saldo"] is None or collectable <= 0:
        return {"base": owed, "tatiana": 0, "sebastian": 0, "impuestos": 0, "capital": 0, "cabe": False, "completa": owed <= 0, "proximo": False}
    rest = owed > 0
    proximo = rest and monto is not None and 0 < monto < owed
    if rest:
        base = int(monto) if proximo else owed
        tatiana = _r(Decimal(T["con_el_saldo"]) * base / owed) if proximo else T["con_el_saldo"]
        sebastian = _r(Decimal(S["con_el_saldo"]) * base / owed) if proximo else S["con_el_saldo"]
    else:
        base, tatiana, sebastian = collectable, T["total"], S["total"]
    impuestos = _r(Decimal(v["venta"]["iva"] + v["costo"]["ppm_neto"]) * base / collectable)
    capital = base - tatiana - sebastian - impuestos
    return {"base": base, "tatiana": tatiana, "sebastian": sebastian, "impuestos": impuestos, "capital": capital, "cabe": capital >= 0, "completa": not rest, "proximo": proximo}


def reparto_de_cobro(panel: dict[str, Any], caso_id: str, monto: int) -> dict[str, Any] | None:
    """The exact split of a client payment of `monto` (con IVA) for one sale of the panel (an open one or one from before the accounts' start), by the same rule as
    every expected payment (`parts_of_payment`): what each partner takes, the sale's IVA and PPM, and the capital that goes back. None = no such sale in the panel."""
    v = next((x for x in (*panel["ventas"], *panel["anteriores"]["ventas"]) if x["caso_id"] == caso_id), None)
    if v is None:
        return None
    partes = parts_of_payment(v, monto)
    falta = v["por_cobrar_con_iva"]
    return {"caso_id": caso_id, "cliente_corto": v["cliente"], "monto": monto, "base": "con_iva", "partes": partes, "estimado": bool(v["por_socio"]["tatiana"]["estimado"]),
            "falta_cobrar_antes": falta, "falta_cobrar_despues": max(falta - monto, 0), "pasa_de_lo_que_falta": monto > falta + INVOICE_TOLERANCE,
            "texto": (None if partes else "sin dato: la ganancia de la venta aún no se conoce o las partes no caben en el pago"),
            "fuente": "la ganancia de la venta y su mitad para cada socio, repartidas según la parte de la venta que este pago cobra"}


def pendientes(ventas: list[dict[str, Any]], skipped: list[dict[str, Any]], transfers: list[dict[str, Any]], financ: list[dict[str, Any]], imp: dict[str, Any],
               ships: dict[str, dict[str, Any]], gastos_total: int, banco: dict[str, Any] | None = None) -> list[dict[str, Any]]:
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
    if banco is None:
        add("dato", FALTA_BANCO[0].upper() + FALTA_BANCO[1:], None, "saldo del banco", False)
    if gastos_total:
        add("regla", f"Los gastos de la empresa (${_es(gastos_total)}, mitad cada socio) están por confirmar con los socios", None, "regla por confirmar", False)
    return out


# ── the whole snapshot ──────────────────────────────────────────────────────────────────────────────────────────────────────────

ACCOUNTS_START = date(2026, 12, 1)  # used only while no `crm.partner_rule` exists


def build_panel(reads: dict[str, Any], today: date) -> dict[str, Any]:
    """The `PanelSnapshot` from plain, already-loaded inputs. `reads`: inicio, fichas, orders, case_meta, facturas (the `facturas-venta` report),
    transfers (the `mi-plata` items), expenses, rent_pct, ledger (the `caja` rule), compras (rows), moves, iva_rows, giros; and the facts a person
    typed: banco (the latest live reading or None), tgr / tgr_instalments, cession_facts (cession id -> client_due_on, client_paid_on, client_paid_by),
    order_facts (order id -> version, assumed_pay_on), docs ((subject kind, id) -> files), oc_docs. Empty inputs give zeros / nulls."""
    inicio = reads.get("inicio") or ACCOUNTS_START
    rent_pct = reads["rent_pct"] if reads.get("rent_pct") is not None else Decimal(1)  # 0 means none of the rent; no rule on file means all of it
    fichas = reads.get("fichas") or []
    orders = reads.get("orders") or []
    rows = (reads.get("facturas") or {}).get("rows") or []
    anticipos = (reads.get("facturas") or {}).get("anticipos_sin_factura") or []
    transfers = reads.get("transfers") or []
    docs = reads.get("docs") or {}
    ships = shipments(fichas, orders, reads.get("order_facts"))
    ships_of: dict[str, list[dict[str, Any]]] = {}  # a sale can be in more than one shipment: each one's share counts
    for s in ships.values():
        for c in s["weights"]:
            ships_of.setdefault(c, []).append(s)
    ventas, skipped, antes = [], [], []
    for f in fichas:
        v = venta(f, today, inicio, ships_of.get(f["case_id"], []), (reads.get("case_meta") or {}).get(f["case_id"], {}), rows, anticipos, orders)
        if v is None:
            skipped.append(f)
        elif v["por_cobrar_con_iva"] > INVOICE_TOLERANCE or v["cobrado_en_dic_con_iva"] > 0 or (v["ganada_el"] or "") >= inicio.isoformat():
            ventas.append(v)
        else:  # won and settled before the accounts' start: out of the partners' figures, still listed
            v["estado_reparto"] = "repartida" if v["repartida_el"] else "por_repartir"
            antes.append(v)
    antes.sort(key=lambda v: v["ganada_el"] or "", reverse=True)
    ventas.sort(key=lambda v: v["ganada_el"] or "", reverse=True)
    ventas.sort(key=lambda v: v["grupo"] != "abierta")
    sale_ids = {v["caso_id"] for v in ventas}
    ledger = reads.get("ledger") or {"items": [], "saldo": 0}
    banco = banco_real(reads.get("banco"))
    por_poner = sum(s["estimate"] or 0 for s in ships.values())
    financ = financiamientos(rows, sale_ids, today, reads.get("cession_facts"))
    net_by_month: dict[str, int] = {}
    for r in rows:
        if r["doc_type"] in (33, 34, 56, 61):
            net_by_month[r["date"][:7]] = net_by_month.get(r["date"][:7], 0) + r["neto"]
    ppm_rate = next((f["renta"]["rate"] for f in fichas if f["renta"]["rate"] is not None), None)
    soc = socios(ventas, transfers, reads.get("expenses") or [], rent_pct, inicio, por_poner, docs)
    convs = convenios(reads.get("tgr") or [], reads.get("tgr_instalments") or [], today)
    proyecciones = {m["period"]: m["amount_clp"] for m in reads.get("moves") or [] if m.get("kind") == "iva" and m.get("period") and not m["label"].startswith("Giro SII")}
    imp = impuestos(reads.get("iva_rows") or [], reads.get("giros") or [], today, net_by_month, ppm_rate, convs, docs, proyecciones)
    cal = calendario(reads.get("moves") or [], ships, reads.get("giros") or [], today, caja_empresa(ledger, banco, today),
                     {v["caso_id"]: v["cliente"] for v in ventas}, convs, financ["items"],
                     estimated_orders((reads.get("gastos") or {}).get("rows") or []), {p["periodo"] for p in imp["periodos_f29"]})
    by_id = {v["id"]: v for v in ventas}
    for lst in (cal["eventos"], cal["atrasados"], cal["sin_fecha"]):  # who owns the money of each expected client payment (the screens never compute it)
        for e in lst:
            pays = e["direccion"] == "entra" and e["tipo"] != "retencion_por_liberar" and e.get("caso") in by_id
            e["reparto"] = parts_of_payment(by_id[e["caso"]], e["monto"]) if pays else None
    for v in antes:
        v["partes_del_cobro"] = parts_of_the_collection(v, None)
    corto = {v["caso_id"]: v["cliente"] for v in (*ventas, *antes)}  # the sale's short name; the invoice's legal name is `razon_social`
    social: dict[str, str] = {}
    for r in sorted(rows, key=lambda r: r["date"]):  # the newest invoice's name wins
        if r["case"] and r["doc_type"] in (33, 34) and r.get("client"):
            social[r["case"]["id"]] = r["client"]
    for v in (*ventas, *antes):
        v["cliente_corto"], v["razon_social"] = v["cliente"], social.get(v["caso_id"])
    for v in ventas:
        nxt = next((e for e in cal["eventos"] if e["direccion"] == "entra" and e["tipo"] != "retencion_por_liberar" and e["fecha"] and e.get("caso") == v["id"]), None)
        v["partes_del_cobro"] = parts_of_the_collection(v, nxt["monto"] if nxt else None)
    rep = reparto(ventas, reads.get("expenses") or [], rent_pct, inicio)
    ped = pedidos(reads.get("pedidos_rows") or [], ventas, ships, reads.get("order_facts") or {}, (reads.get("gastos") or {}).get("rows") or [], docs,
                  reads.get("payees") or {}, today)
    puente_iva(rep, imp, ventas)
    imp["alertas_fiscales"] = alertas_fiscales(imp, rep["meses"], ships, ped["por_pagar"]["total"], today, cal["caja_empresa"])
    fts = fuentes(reads.get("sii_leido"), reads.get("banco"), imp["giros"], reads.get("sii_leido_por_orden"))
    out = {
        "meta": {"fecha_datos": today.isoformat(), "inicio_cuentas": inicio.isoformat(), "datos_al": min((_dia_chile(f["leido_el"]) for f in fts if f.get("leido_el")), default=None),
                 "moneda": "CLP enteros; cada monto dice «neto» o «con IVA» (o su nota) y de dónde sale; «≈» es estimado",
                 "fuentes": fts},
        "socios": soc,
        "reparto": rep,
        "ventas": ventas,
        "financiamientos": financ,
        "movimientos": movimientos(transfers, ledger, reads.get("banco"), docs, reads.get("alertas_mi_plata")),
        "facturas": facturas(rows, fichas, reads.get("compras") or [], inicio, sale_ids, ordenes_de_compra(reads.get("oc_docs") or [], ventas),
                          pedidos_proveedor(orders, docs, {v["caso_id"]: v["cliente"] for v in ventas}), corto),
        "impuestos": imp,
        "pedidos": ped,
        "salidas": reads.get("gastos") or {"period": None, "rows": [], "reviews": [], "totals": None},
        "calendario": cal,
        "pendientes": pendientes(ventas, skipped, transfers, financ["items"], imp, ships, soc["gastos_empresa"]["total"], banco),
    }
    out["pagables"] = pagables(((reads.get("gastos") or {}).get("rows")) or [], estimated_orders((reads.get("gastos") or {}).get("rows") or []), corto, cal["sin_fecha"],
                         reads.get("pedidos_rows") or [], reads.get("payees") or {})
    out["anteriores"] = anteriores(rows, reads.get("compras") or [], inicio, antes, corto)
    # one sale, two names: the short one the sales list shows and the legal one the invoice carries, on every row that names a client
    for i in financ["items"]:
        i["cliente_corto"], i["razon_social"] = corto.get(i["caso_id"]) or i["venta"], i["cliente"]
    for o in ped["items"]:
        o["cliente_corto"], o["razon_social"] = corto.get(o["caso_id"]) or o["cliente"], social.get(o["caso_id"])
    for o in (*out["facturas"]["ocs"], *out["facturas"]["pedidos"]):
        c = o.get("caso")
        o["cliente_corto"], o["razon_social"] = corto.get(c) or o["cliente"], social.get(c)
    return out


# ── the loader ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def read_panel(repo: Any) -> dict[str, Any]:
    """`GET /v2/workspace/finance/panel`: one connection, two round trips (the batch of every read this snapshot reuses, then the paid cases'
    fichas of `mi_plata`)."""
    today = repo._today()
    at = lambda sql: sql.replace("%(desde)s::date", _TODO_START)  # noqa: E731  (the movements since the accounts' start, read in the same batch)
    own = [(_EXPENSES_SQL, None), (_CASE_META_SQL, None), (_RULE_SQL, None), (at(_MOVEMENTS_SQL), None), (_POR_PAGAR_SQL, None),
           (_BANK_SQL, None), (_TGR_SQL, None), (_TGR_INSTALMENTS_SQL, None), (_CESSION_FACTS_SQL, None), (_ORDER_FACTS_SQL, None), (_OC_DOCS_SQL, None),
           (_PEDIDOS_SQL, None), (_PAYEES_SQL, None), (_SII_READ_SQL, {"names": list(SII_COMMANDS)}), (_SII_BY_COMMAND_SQL, {"names": list(SII_COMMANDS)})]
    vq, fq, cq = venta_queries(today, None, False, SALES_DAYS), FACTURAS_VENTA_QUERIES, calendar_queries(today)
    with repo.one_connection():
        mp, gastos_loaded, extra = mi_plata_with(repo, None, extra=[*vq, *fq, *cq, *own])
    venta_rows, fv_rows, cal_rows, (expenses, case_meta, rule, movements, owed, bank, tgr, tgr_instalments, cession_facts, order_facts, oc_docs, pedidos_rows, payee_rows, sii_read, sii_by_command) = \
        extra[:len(vq)], extra[len(vq):len(vq) + len(fq)], extra[len(vq) + len(fq):len(vq) + len(fq) + len(cq)], extra[len(vq) + len(fq) + len(cq):]
    inicio = date.fromisoformat(mp["desde"]) if mp.get("desde") else None
    fichas = venta_from(today, False, venta_rows)
    cal = calendar_from(today, cal_rows)
    moves, _ = all_movements(today, cal, 90)
    ledger = caja(movements, inicio or ACCOUNTS_START, 0, int(owed[0]["por_pagar"]))
    docs: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for d in gastos_loaded[5]:  # `crm.finance_document` rows, live: the files of every finance row
        docs.setdefault((d["subject_kind"], d["subject_id"]), []).append(document_item(d))
    gastos_read, compras_read = build_gastos_and_compras(tuple(gastos_loaded), None)
    return build_panel({
        "sii_leido": sii_read[0]["read_at"] if sii_read else None, "sii_leido_por_orden": {r["command_name"]: r["read_at"] for r in sii_by_command}, "docs": docs, "oc_docs": oc_docs, "pedidos_rows": pedidos_rows, "gastos": gastos_read,
        "payees": {r["supplier_key"]: {"id": r["id"], "details": r["details"], "version": int(r["version"])} for r in payee_rows}, "banco": bank[0] if bank else None, "tgr": tgr, "tgr_instalments": tgr_instalments,
        "cession_facts": {r["id"]: {"client_due_on": r["client_due_on"], "client_paid_on": r["client_paid_on"], "client_paid_by": r["client_paid_by"]} for r in cession_facts},
        "order_facts": {r["id"]: r for r in order_facts},
        "alertas_mi_plata": mp["alerts"], "inicio": inicio, "fichas": fichas, "orders": venta_rows[1], "case_meta": {r["case_id"]: r for r in case_meta},
        "facturas": facturas_venta_report(None, fv_rows), "transfers": mp["transfers"], "expenses": expenses,
        "rent_pct": Decimal(rule[0]["arriendo_pct_empresa"]) if rule and rule[0]["arriendo_pct_empresa"] is not None else Decimal(1), "ledger": ledger,
        "compras": compras_read["rows"], "moves": moves, "iva_rows": cal["iva_rows"], "giros": cal["giros"],
    }, today)


def read_reparto_de_cobro(repo: Any, caso_id: str, monto: int) -> dict[str, Any] | None:
    """`GET /v2/workspace/finance/venta/{id}/reparto?monto=`: the split of a payment before it is saved (read-only; the panel's own sale, so it can never disagree with it)."""
    return reparto_de_cobro(read_panel(repo), caso_id, monto)
