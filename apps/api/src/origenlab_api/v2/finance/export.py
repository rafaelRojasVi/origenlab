"""`GET /v2/workspace/finance/export.xlsx`: one workbook, one sheet per section and the Registro.

Amounts are numbers and dates are dates (never text), so the accountant can sort and sum them.
"""

from __future__ import annotations

import io
from datetime import date, datetime
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font

from origenlab_api.v2.finance.gastos import _in, _load, build_gastos_and_compras, period_bounds
from origenlab_api.v2.finance.mi_plata import read_mi_plata
from origenlab_api.v2.finance.registro import read_registro

SHEETS = ("Mi plata", "Entregas", "Gastos", "Facturas de compra", "Facturas de venta", "Impuestos", "Registro")
_KIND = {"caso": "Compra de caso", "empresa": "Empresa", "impuesto": "Impuesto", "retiro": "Retiro"}
_PAID = {"empresa": "Empresa", "tatiana": "Tatiana", "sebastian": "Sebastián"}
_MONEY = '#,##0;[Red]-#,##0'


def _d(iso: str | None) -> date | None:
    return date.fromisoformat(iso[:10]) if iso else None


def _safe(v: Any) -> Any:
    """A text cell that starts like a formula is text, not a formula (spreadsheet injection): a leading apostrophe."""
    return "'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v


def _sheet(wb: Workbook, title: str, header: list[str], rows: list[list[Any]]) -> None:
    ws = wb.create_sheet(title)
    ws.append(header)
    for c in ws[1]:
        c.font = Font(bold=True)
    for r in rows:
        ws.append([_safe(v) for v in r])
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
             f"transferencia {x['transfer_id']}" if x["transfer_id"] else ""]
    return " · ".join(p for p in parts if p)


def workbook(period: str | None, mi: dict[str, Any], gas: dict[str, Any], com: dict[str, Any], ventas: list[dict[str, Any]],
             giros: list[dict[str, Any]], reg: dict[str, Any]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    bounds = period_bounds(period)
    transfers = [t for t in mi["transfers"] if _in(bounds, _d(t["date"]))]
    live = [t for t in transfers if t["status"] != "quitada"]
    entregado = sum(t["amount_clp"] for t in live if t["kind"] == "entrega")
    separado = sum(t["amount_clp"] if t.get("paid_to") == "proveedor" else t["allocated_clp"] for t in live if t["kind"] == "entrega")
    _sheet(wb, "Mi plata", ["Cifra", "Monto (CLP)"], [["Entregado", entregado], ["Separado", separado], ["Por separar", entregado - separado],
                                                      ["Te volvió", sum(t["amount_clp"] for t in live if t["kind"] == "te_volvio")]])
    _sheet(wb, "Entregas", ["Fecha", "Tipo", "Socio", "Monto (CLP)", "Estado", "Separado (CLP)", "Registró", "Confirmó", "Notas"],
           [[_d(t["date"]), t["kind"], t["partner"], t["amount_clp"], t["status"], t["allocated_clp"], (t["registered_by"] or {}).get("name"),
             ((t["confirmed"] or {}).get("by") or {}).get("name"), t["notes"]] for t in transfers])
    _sheet(wb, "Gastos", ["Fecha", "Tipo", "Proveedor", "Descripción", "Caso", "Moneda", "Neto", "Exento", "IVA", "Total", "Pagó", "Fecha de pago",
                          "Origen", "Referencias"],
           [[_d(r["date"]), _KIND[r["kind"]], r["supplier"], r["description"], (r["case"] or {}).get("title"), r["currency"], r["neto"], r["exento"],
             r["iva"], r["total"], _PAID.get(r["paid_by"] or "", r["paid_by"]), _d(r["paid_on"]), r["source"], _refs(r)] for r in gas["rows"]])
    _sheet(wb, "Facturas de compra", ["Fecha", "Tipo", "Folio", "Proveedor", "RUT", "Clasificación", "Neto", "Exento", "IVA", "Total"],
           [[_d(r["date"]), r["doc_type"], r["folio"], r["supplier"], r["supplier_rut"], r["classification"], r["neto"], r["exento"], r["iva"], r["total"]]
            for r in com["rows"]])
    _sheet(wb, "Facturas de venta", ["Fecha", "Tipo", "Folio", "Cliente", "Neto", "Exento", "IVA", "Total", "Pagado"],
           [[v["issued_on"], v["doc_type"], v["folio"], v["client_name"], *(-x if v["doc_type"] == 61 else x for x in (
               v["net_amount"], v["exempt_amount"], v["vat_amount"], v["total_amount"])), v["paid"]] for v in ventas])
    _sheet(wb, "Impuestos", ["Folio", "Formulario", "Periodo", "Emitido", "Vence", "Saldo", "Estado"],
           [[g["folio"], g["form"], g["period"], g["issued_on"], g["due_on"], g["balance"], g["status"]] for g in giros])
    _sheet(wb, "Registro", ["Cuándo", "Quién", "Qué", "Campo", "Antes", "Después", "Motivo"],
           [[datetime.fromisoformat(i["at"]).replace(tzinfo=None), i["who"], i["what"], *( [c["label"], c["before"], c["after"]] if c else [None] * 3 ),
             i["reason"]] for i in reg["items"] if _in(bounds, _d(i["at"])) for c in (i["changes"] or [None])])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


_VENTAS_SQL = """
select i.issued_on, i.doc_type, i.folio, i.client_name, i.net_amount, i.exempt_amount, i.vat_amount, i.total_amount,
       coalesce((select sum(p.amount) from crm.invoice_payment p where p.invoice_id = i.id and p.removed_at is null), 0)::bigint as paid
  from crm.invoice i where i.doc_type in (33, 34, 56, 61) order by i.issued_on desc, i.folio desc
"""
_GIROS_SQL = "select folio, form, period, issued_on, due_on, balance, status from crm.tax_giro order by due_on desc"


def read_export(repo: Any, period: str | None) -> bytes:
    bounds = period_bounds(period)
    with repo.one_connection():
        mi, reg = read_mi_plata(repo), read_registro(repo, None, None, 1000)
        gas, com = build_gastos_and_compras(_load(repo), period)  # the purchase tables are read once for both sheets
        with repo._read() as cur:
            cur.execute(_VENTAS_SQL)
            cols = [c.name for c in cur.description]
            ventas = [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]
            cur.execute(_GIROS_SQL)
            cols = [c.name for c in cur.description]
            giros = [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]
    if bounds:
        ventas = [v for v in ventas if bounds[0] <= v["issued_on"] < bounds[1]]
        giros = [g for g in giros if bounds[0] <= g["due_on"] < bounds[1]]
    return workbook(period, mi, gas, com, ventas, giros, reg)
