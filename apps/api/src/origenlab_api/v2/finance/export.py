"""`GET /v2/workspace/finance/export.xlsx`: one workbook, one sheet per section and the Registro.

Amounts are numbers and dates are dates (never text), so the accountant can sort and sum them.
"""

from __future__ import annotations

import io
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo


from origenlab_api.v2.finance import calendario, venta
from origenlab_api.v2.finance.calendario import calendario_report
from origenlab_api.v2.finance.gastos import _in, build_gastos_and_compras, period_bounds
from origenlab_api.v2.finance.iva import iva_report
from origenlab_api.v2.finance.mi_plata import mi_plata_with
from origenlab_api.v2.finance.registro import registro_queries, registro_report
from origenlab_api.v2.finance.ventas_facturas import FACTURAS_VENTA_QUERIES, facturas_venta_report

SHEETS = ("Mi plata", "Ventas", "Entregas", "Gastos", "Facturas de compra", "Facturas de venta", "Impuestos", "IVA por mes", "Calendario", "Registro")
_KIND = {"caso": "Compra de caso", "empresa": "Empresa", "impuesto": "Impuesto", "retiro": "Retiro"}
_PAID = {"tatiana": "Tatiana", "sebastian": "Sebastián", "ambos": "Tatiana y Sebastián"}
_SANTIAGO = ZoneInfo("America/Santiago")
# Every token the screens use, in the words of the people who read the workbook.
_TIPO_TRANSFER = {"entrega": "Entrega de Sebastián", "te_volvio": "Pago a Sebastián", "retiro": "Retiro de Tatiana", "aporte": "Aporte de Tatiana"}
_ESTADO_TRANSFER = {"por_confirmar": "Por confirmar", "confirmada": "Confirmada", "quitada": "Quitada"}
_ESTADO = {"pagado": "Pagado", "sin_fecha_de_pago": "Sin fecha de pago", "por_pagar": "Por pagar", "estimado": "Estimado", "aduana": "Valor de aduana"}
_ORIGEN = {"factoring": "Descuento de factoring", "pedido": "Pedido", "pedido+sii": "Pedido y factura SII", "sii": "Factura SII", "manual": "A mano", "tgr": "Giro de la TGR", "transferencia": "Transferencia"}
_DOC_TYPE = {33: "Factura", 34: "Factura exenta", 46: "Factura de compra", 56: "Nota de débito", 61: "Nota de crédito", 110: "Factura de exportación",
             914: "Declaración de ingreso (importación)"}
_IVA_ESTADO = {"pagado": "Pagado", "a_favor": "A favor", "vencido": "Vencido", "por_pagar": "Por pagar"}
_COSTO = {"real": "Real", "mixto": "Real y estimado", "estimado": "Estimado", "sin_costo": "Sin costo"}


def _doc_type(n: Any) -> str:
    return _DOC_TYPE.get(n, "Otro documento")  # never the raw SII code


def _pdf(docs: list[Any] | None) -> str:
    return "Sí" if docs else "No"
_CLASE = {"mercaderia": "Mercadería", "flete": "Flete", "importacion": "Importación", "gasto": "Gasto", "nota_credito": "Nota de crédito"}
_GIRO = {"vigente": "Vigente", "cerrado": "Cerrado"}
_MONEY = '#,##0;[Red]-#,##0'


def _d(iso: str | None) -> date | None:
    return date.fromisoformat(iso[:10]) if iso else None


def _safe(v: Any) -> Any:
    """True for a text that a spreadsheet would run as a formula (spreadsheet injection)."""
    return isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r")


def _bold() -> Any:
    from openpyxl.styles import Font  # imported when a workbook is built, not when the API starts

    return Font(bold=True)


def _sheet(wb: Any, title: str, header: list[str], rows: list[list[Any]]) -> None:
    ws = wb.create_sheet(title)
    ws.append(header)
    for c in ws[1]:
        c.font = _bold()
    for r in rows:
        ws.append(r)
        for c in ws[ws.max_row]:
            if _safe(c.value):  # kept as typed, stored as text with the quote prefix: no visible apostrophe, nothing runs
                c.data_type, c.quotePrefix = "s", True
    for col in ws.columns:
        ws.column_dimensions[col[0].column_letter].width = min(60, max(10, *(len(str(c.value or "")) + 2 for c in col)))
    for row in ws.iter_rows(min_row=2):
        for c in row:
            if isinstance(c.value, bool):
                continue
            if isinstance(c.value, int):
                c.number_format = _MONEY
            elif isinstance(c.value, datetime):
                c.number_format = "yyyy-mm-dd hh:mm"
            elif isinstance(c.value, date):
                c.number_format = "yyyy-mm-dd"
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


def _refs(r: dict[str, Any]) -> str:
    x = r["refs"]
    parts = [f"pedido {x['supplier_order_id']}" if x["supplier_order_id"] else "", *(f"SII {i}" for i in x["purchase_document_ids"]),
             f"gasto {x['expense_id']}" if x["expense_id"] else "", f"giro {x['tax_giro_id']}" if x["tax_giro_id"] else "",
             f"transferencia {x['transfer_id']}" if x["transfer_id"] else "", f"cesión {x['invoice_cession_id']}" if x.get("invoice_cession_id") else ""]
    return " · ".join(p for p in parts if p)


def _nota_venta(v: dict[str, Any]) -> str | None:
    if v.get("cesion"):
        c = v["cesion"]
        return (f"Cedida a {c['factor_name']}: " + {"cedida_sin_liquidar": "falta la liquidación", "liquidada": "liquidada", "con_retencion": "con retención"}[c["estado"]]
                + f"; recibido ${c['recibido_clp']:,}; descuento ${c['descuento_clp']:,}".replace(",", "."))
    if v["anulada_por"]:
        return f"Anulada por la nota de crédito {v['anulada_por']['folio']}"
    if v["anula"]:
        return f"Anula la factura {v['anula']['folio']}" + (f"; devuelve ${v['devuelve_clp']:,}".replace(",", ".") if v["devuelve_clp"] else "")
    return "; ".join(x for x in ("Pagada sin comprobante" if v["pagada_sin_comprobante"] else "", "Pago anterior a la emisión" if v["alertas"] else "") if x) or None


def workbook(period: str | None, mi: dict[str, Any], gas: dict[str, Any], com: dict[str, Any], ventas: list[dict[str, Any]],
             giros: list[dict[str, Any]], reg: dict[str, Any], *, fichas: list[dict[str, Any]] | None = None, iva: list[dict[str, Any]] | None = None,
             calendario: list[dict[str, Any]] | None = None, today: date | None = None) -> bytes:
    from openpyxl import Workbook

    wb = Workbook()
    wb.remove(wb.active)
    bounds = period_bounds(period)
    transfers = [t for t in mi["transfers"] if _in(bounds, _d(t["date"]))]
    live = [t for t in transfers if t["status"] != "quitada" and t.get("cuenta", True)]
    counted = [t for t in live if t["kind"] == "entrega" and t["status"] == "confirmada"]  # the one rule: see mi_plata.counts_as_money
    entregado = sum(t["amount_clp"] for t in counted)
    separado = sum(t["amount_clp"] if t.get("paid_to") == "proveedor" else t["allocated_clp"] for t in counted)
    figures = [["Entregado", entregado], ["Separado", separado], ["Por separar", entregado - separado],
               ["Te volvió", sum(t["amount_clp"] for t in live if t["kind"] == "te_volvio")]]
    if (ced := mi.get("cedido_sin_liquidar")) and ced["count"]:  # sold, ceded to the factor, not settled yet: in no cobrado and in no por cobrar
        figures += [["Cedido a factoring, esperando liquidación (CLP, con IVA)", ced["total"]], ["  facturas cedidas sin liquidar", ced["count"]]]
    f = mi.get("falta_entregar")
    if f:  # what is still owed to Sebastián, both readings, and every step of each (an estimate: the sheet says so)
        figures += [["", None], ["Lo que falta entregarle (ESTIMADO)", None], ["Cobrado de las ventas", f["cobrado_clp"]],
                    ["Capital: costo de lo cobrado", f["capital"]], ["  probado con plata de Sebastián", f["capital_probado"]],
                    ["  pagado por Tatiana", f["capital_de_tatiana"]], ["  sin quién pagó", f["capital_sin_respaldo"]], ["  estimado o aún sin pagar", f["capital_estimado"]],
                    ["Si todo el capital fuera suyo: su total", f["si_todo_fuera_suyo"]["despues_de_gastos"]], ["  menos lo que ya le volvió: falta", f["si_todo_fuera_suyo"]["falta_despues"]],
                    ["Solo con el capital probado: su total", f["probado"]["despues_de_gastos"]], ["  menos lo que ya le volvió: falta", f["probado"]["falta_despues"]],
                    ["Aviso", None], [f["aviso_capital"], None], ["", None], ["Cómo se calcula (si todo fuera suyo)", None]]
        figures += [[x["label"], x["amount_clp"]] for x in f["si_todo_fuera_suyo"]["steps"]]
        figures += [["Cómo se calcula (solo lo probado)", None]] + [[x["label"], x["amount_clp"]] for x in f["probado"]["steps"]]
    _sheet(wb, "Mi plata", ["Cifra", "Monto (CLP)"], figures)
    _sheet(wb, "Ventas", ["Caso", "Cliente", "Venta con IVA", "Costo con IVA", "Costo", "Ganancia", "Ganancia", "Cobrado", "Por cobrar", "Cedido sin liquidar"],
           [[x["title"], x["org_name"], (x["sale"] or {}).get("total"), x["cost"]["total"], _COSTO.get(x["cost"]["kind"], x["cost"]["kind"]), x["ganancia_real"],
             "Final" if x.get("ganancia_final") else "Estimada", x["cobrado"], x["por_cobrar"], x.get("cedido_sin_liquidar") or None] for x in fichas or []])
    _sheet(wb, "Entregas", ["Fecha", "Tipo", "Socio", "Monto (CLP)", "Estado", "Separado (CLP)", "Registró", "Confirmó", "Notas"],
           [[_d(t["date"]), _TIPO_TRANSFER.get(t["kind"], t["kind"]), _PAID.get(t["partner"], t["partner"]), t["amount_clp"],
             _ESTADO_TRANSFER.get(t["status"], t["status"]), t["allocated_clp"], (t["registered_by"] or {}).get("name"),
             ((t["confirmed"] or {}).get("by") or {}).get("name"), t["notes"]] for t in transfers])
    # The payer columns are the screen's «quién pagó»: only the money-out rows (pagado / sin fecha de pago), so they add up to what it shows
    def money_out(r: dict[str, Any]) -> bool:
        return (r["estado"] in ("pagado", "sin_fecha_de_pago") or r.get("pagado_en_parte")) and not r.get("descuento") and bool(r["paid"])

    _sheet(wb, "Gastos", ["Fecha", "Tipo", "Proveedor", "Descripción", "Caso", "Moneda del pedido", "Neto (CLP)", "Exento (CLP)", "IVA (CLP)", "Total (CLP)", "Estado", "Pagó Sebastián",
                          "Pagó Tatiana", "Sin dato de quién pagó", "Pagó con", "Fecha de pago", "Tiene PDF", "Origen", "Referencias"],
           [[_d(r["date"]), _KIND[r["kind"]], r["supplier"], r["description"], (r["case"] or {}).get("title"), r["currency"], r["neto"], r["exento"],
             r["iva"], r["total"], _ESTADO[r["estado"]], *((r["paid"][k] if money_out(r) else None) for k in ("sebastian", "tatiana", "sin_dato")),
             _PAID.get(r["paid_by"] or "", r["paid_by"]), _d(r["paid_on"]), _pdf(r.get("documents")), _ORIGEN.get(r["source"], r["source"]), _refs(r)] for r in gas["rows"]])
    _sheet(wb, "Facturas de compra", ["Fecha", "Tipo", "Folio", "Proveedor", "RUT", "Clasificación", "Neto", "Exento", "IVA", "Total", "Tiene PDF"],
           [[_d(r["date"]), _doc_type(r["doc_type"]), r["folio"], r["supplier"], r["supplier_rut"], _CLASE.get(r["classification"], r["classification"]), r["neto"], r["exento"], r["iva"], r["total"], _pdf(r.get("documents"))]
            for r in com["rows"]])
    _sheet(wb, "Facturas de venta", ["Fecha", "Tipo", "Folio", "Cliente", "Caso", "Neto", "Exento", "IVA", "Total", "Cobrado", "Por cobrar", "Cedido sin liquidar", "Tiene PDF", "Nota"],
           [[_d(v["date"]), _doc_type(v["doc_type"]), v["folio"], v["client"], (v.get("case") or {}).get("title"), v["neto"], v["exento"], v["iva"], v["total"],
             v["cobrado"], v["por_cobrar"], v.get("cedido_sin_liquidar") or None, _pdf(v.get("documents")), _nota_venta(v)] for v in ventas])
    def giro_state(g: dict[str, Any]) -> str:  # a giro vigente past its due date is «Vencido», as on the screen
        return "Vencido" if g["status"] == "vigente" and today is not None and g["due_on"] < today else _GIRO.get(g["status"], g["status"])

    _sheet(wb, "Impuestos", ["Folio", "Formulario", "Periodo", "Emitido", "Vence", "Saldo", "Estado"],
           [[g["folio"], g["form"], g["period"], g["issued_on"], g["due_on"], g["balance"], giro_state(g)] for g in giros])
    _sheet(wb, "IVA por mes", ["Periodo", "Débito", "Crédito", "Remanente anterior", "A pagar", "Remanente", "Vence", "Estado", "Giro", "PPM", "PPM pagado"],
           [[m["period"], m["vat_debit"], m["vat_credit"], m["carried_credit"], m["to_pay"], m["leftover_credit"], _d(m["due_on"]), _IVA_ESTADO.get(m["status"], m["status"]),
             (m.get("giro") or {}).get("folio"), (m.get("ppm") or {}).get("amount"), ("Sí" if m["ppm"]["paid"] else "No") if m.get("ppm") else None] for m in iva or []])
    _sheet(wb, "Calendario", ["Fecha", "Qué", "Entra / sale", "Monto (CLP)", "Estimado", "Atrasado"],
           [[_d(m["date"]), m["label"], "Entra" if m["direction"] == "entra" else "Sale", m["amount_clp"], "Sí" if m["estimated"] else "No", "Sí" if m["overdue"] else "No"]
            for m in calendario or []])
    _sheet(wb, "Registro", ["Cuándo", "Quién", "Qué", "Campo", "Antes", "Después", "Motivo"],
           [[datetime.fromisoformat(i["at"]).astimezone(_SANTIAGO).replace(tzinfo=None), i["who"], i["what"], *( [c["label"], c["before"], c["after"]] if c else [None] * 3 ),
             i["reason"]] for i in reg["items"] if _in(bounds, datetime.fromisoformat(i["at"]).astimezone(_SANTIAGO).date()) for c in (i["changes"] or [None])])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


_GIROS_SQL = "select folio, form, period, issued_on, due_on, balance, status from crm.tax_giro order by due_on desc"


_EVERY_EVENT = 1_000_000  # the workbook holds the whole Registro, in one page


def read_export(repo: Any, period: str | None) -> bytes:
    bounds = period_bounds(period)
    today = repo._today()
    # Two round trips for the whole workbook: the first batch carries every section's statements (Mi plata's reparto batch carries them),
    # the second the fichas of the cases Mi plata found paid. Each section is its own screen's read, over these results.
    parts = [calendario.load_queries(today), venta.load_queries(today, None, False), registro_queries(None, None, _EVERY_EVENT),
             FACTURAS_VENTA_QUERIES, [(_GIROS_SQL, None)]]
    with repo.one_connection():
        mi, gastos_loaded, rest = mi_plata_with(repo, period, [q for part in parts for q in part])
    cal_r, ventas_r, reg_r, fv_r, [giros] = (rest[sum(len(p) for p in parts[:i]):][:len(part)] for i, part in enumerate(parts))
    reg = {"items": registro_report(reg_r, _EVERY_EVENT, 0)["items"]}
    fichas = venta.load_from(today, False, ventas_r)
    iva = iva_report(today, cal_r[7:12])["months"]  # the calendar's own inputs end with the IVA and giros statements
    cal = calendario_report(today, calendario.load_from(today, cal_r))["movements"]
    gas, com = build_gastos_and_compras(tuple(gastos_loaded), period)  # the purchase tables are read once for both sheets
    ventas = facturas_venta_report(period, fv_r)["rows"]
    if bounds:
        giros = [g for g in giros if bounds[0] <= g["due_on"] < bounds[1]]
    return workbook(period, mi, gas, com, ventas, giros, reg, fichas=fichas, iva=iva, calendario=cal, today=date.fromisoformat(mi["today"]))
