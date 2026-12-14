"""`GET /v2/workspace/finance/export.xlsx`: one workbook, one sheet per section and the Registro.

Amounts are numbers and dates are dates (never text), so the accountant can sort and sum them.
"""

from __future__ import annotations

import io
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.styles import Font

from origenlab_api.v2.finance.gastos import _in, _load, build_gastos_and_compras, period_bounds
from origenlab_api.v2.finance.mi_plata import read_mi_plata
from origenlab_api.v2.finance.registro import read_registro
from origenlab_api.v2.finance.ventas_facturas import read_facturas_venta

SHEETS = ("Mi plata", "Entregas", "Gastos", "Facturas de compra", "Facturas de venta", "Impuestos", "Registro")
_KIND = {"caso": "Compra de caso", "empresa": "Empresa", "impuesto": "Impuesto", "retiro": "Retiro"}
_PAID = {"tatiana": "Tatiana", "sebastian": "Sebastián"}
_SANTIAGO = ZoneInfo("America/Santiago")
# Every token the screens use, in the words of the people who read the workbook.
_TIPO_TRANSFER = {"entrega": "Entrega de Sebastián", "te_volvio": "Pago a Sebastián", "retiro": "Retiro de Tatiana", "aporte": "Aporte de Tatiana"}
_ESTADO_TRANSFER = {"por_confirmar": "Por confirmar", "confirmada": "Confirmada", "quitada": "Quitada"}
_ESTADO = {"pagado": "Pagado", "sin_fecha_de_pago": "Sin fecha de pago", "por_pagar": "Por pagar", "estimado": "Estimado", "aduana": "Valor de aduana"}
_ORIGEN = {"factoring": "Descuento de factoring", "pedido": "Pedido", "pedido+sii": "Pedido y factura SII", "sii": "Factura SII", "manual": "A mano", "tgr": "Giro de la TGR", "transferencia": "Transferencia"}
_DOC_TYPE = {33: "Factura", 34: "Factura exenta", 46: "Factura de compra", 56: "Nota de débito", 61: "Nota de crédito", 110: "Factura de exportación"}
_CLASE = {"mercaderia": "Mercadería", "flete": "Flete", "importacion": "Importación", "gasto": "Gasto", "nota_credito": "Nota de crédito"}
_GIRO = {"vigente": "Vigente", "cerrado": "Cerrado"}
_MONEY = '#,##0;[Red]-#,##0'


def _d(iso: str | None) -> date | None:
    return date.fromisoformat(iso[:10]) if iso else None


def _safe(v: Any) -> Any:
    """True for a text that a spreadsheet would run as a formula (spreadsheet injection)."""
    return isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r")


def _sheet(wb: Workbook, title: str, header: list[str], rows: list[list[Any]]) -> None:
    ws = wb.create_sheet(title)
    ws.append(header)
    for c in ws[1]:
        c.font = Font(bold=True)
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
             giros: list[dict[str, Any]], reg: dict[str, Any]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    bounds = period_bounds(period)
    transfers = [t for t in mi["transfers"] if _in(bounds, _d(t["date"]))]
    live = [t for t in transfers if t["status"] != "quitada"]
    counted = [t for t in live if t["kind"] == "entrega" and t["status"] == "confirmada"]  # the one rule: see mi_plata.counts_as_money
    entregado = sum(t["amount_clp"] for t in counted)
    separado = sum(t["amount_clp"] if t.get("paid_to") == "proveedor" else t["allocated_clp"] for t in counted)
    _sheet(wb, "Mi plata", ["Cifra", "Monto (CLP)"], [["Entregado", entregado], ["Separado", separado], ["Por separar", entregado - separado],
                                                      ["Te volvió", sum(t["amount_clp"] for t in live if t["kind"] == "te_volvio")]])
    _sheet(wb, "Entregas", ["Fecha", "Tipo", "Socio", "Monto (CLP)", "Estado", "Separado (CLP)", "Registró", "Confirmó", "Notas"],
           [[_d(t["date"]), _TIPO_TRANSFER.get(t["kind"], t["kind"]), _PAID.get(t["partner"], t["partner"]), t["amount_clp"],
             _ESTADO_TRANSFER.get(t["status"], t["status"]), t["allocated_clp"], (t["registered_by"] or {}).get("name"),
             ((t["confirmed"] or {}).get("by") or {}).get("name"), t["notes"]] for t in transfers])
    _sheet(wb, "Gastos", ["Fecha", "Tipo", "Proveedor", "Descripción", "Caso", "Moneda", "Neto", "Exento", "IVA", "Total", "Estado", "Pagó Sebastián",
                          "Pagó Tatiana", "Sin dato de quién pagó", "Pagó con", "Fecha de pago", "Origen", "Referencias"],
           [[_d(r["date"]), _KIND[r["kind"]], r["supplier"], r["description"], (r["case"] or {}).get("title"), r["currency"], r["neto"], r["exento"],
             r["iva"], r["total"], _ESTADO[r["estado"]], *((r["paid"] or {}).get(k) for k in ("sebastian", "tatiana", "sin_dato")),
             _PAID.get(r["paid_by"] or "", r["paid_by"]), _d(r["paid_on"]), _ORIGEN.get(r["source"], r["source"]), _refs(r)] for r in gas["rows"]])
    _sheet(wb, "Facturas de compra", ["Fecha", "Tipo", "Folio", "Proveedor", "RUT", "Clasificación", "Neto", "Exento", "IVA", "Total"],
           [[_d(r["date"]), _DOC_TYPE.get(r["doc_type"], r["doc_type"]), r["folio"], r["supplier"], r["supplier_rut"], _CLASE.get(r["classification"], r["classification"]), r["neto"], r["exento"], r["iva"], r["total"]]
            for r in com["rows"]])
    _sheet(wb, "Facturas de venta", ["Fecha", "Tipo", "Folio", "Cliente", "Neto", "Exento", "IVA", "Total", "Cobrado", "Por cobrar", "Nota"],
           [[_d(v["date"]), _DOC_TYPE.get(v["doc_type"], v["doc_type"]), v["folio"], v["client"], v["neto"], v["exento"], v["iva"], v["total"], v["cobrado"],
             v["por_cobrar"], _nota_venta(v)] for v in ventas])
    _sheet(wb, "Impuestos", ["Folio", "Formulario", "Periodo", "Emitido", "Vence", "Saldo", "Estado"],
           [[g["folio"], g["form"], g["period"], g["issued_on"], g["due_on"], g["balance"], _GIRO.get(g["status"], g["status"])] for g in giros])
    _sheet(wb, "Registro", ["Cuándo", "Quién", "Qué", "Campo", "Antes", "Después", "Motivo"],
           [[datetime.fromisoformat(i["at"]).astimezone(_SANTIAGO).replace(tzinfo=None), i["who"], i["what"], *( [c["label"], c["before"], c["after"]] if c else [None] * 3 ),
             i["reason"]] for i in reg["items"] if _in(bounds, datetime.fromisoformat(i["at"]).astimezone(_SANTIAGO).date()) for c in (i["changes"] or [None])])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


_GIROS_SQL = "select folio, form, period, issued_on, due_on, balance, status from crm.tax_giro order by due_on desc"


def read_export(repo: Any, period: str | None) -> bytes:
    bounds = period_bounds(period)
    with repo.one_connection():
        mi, reg = read_mi_plata(repo), read_registro(repo, None, None, 1000)
        gas, com = build_gastos_and_compras(_load(repo), period)  # the purchase tables are read once for both sheets
        with repo._read() as cur:
            ventas = read_facturas_venta(repo, period)["rows"]  # the one function of the screen
            cur.execute(_GIROS_SQL)
            cols = [c.name for c in cur.description]
            giros = [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]
    if bounds:
        giros = [g for g in giros if bounds[0] <= g["due_on"] < bounds[1]]
    return workbook(period, mi, gas, com, ventas, giros, reg)
