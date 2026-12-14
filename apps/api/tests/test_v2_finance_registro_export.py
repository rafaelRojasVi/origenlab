"""«Registro» (who changed what, when, why) and the workbook export. Fictitious names and amounts only."""

from __future__ import annotations

import io
from datetime import date, datetime, timezone

import pytest
from openpyxl import load_workbook

from origenlab_api.v2.finance.export import SHEETS, workbook
from origenlab_api.v2.finance.gastos import compras, gastos, period_bounds
from origenlab_api.v2.finance.registro import registro

WHEN = datetime(2026, 11, 12, 15, 30, tzinfo=timezone.utc)


def _ev(kind, event_type, payload, aid="r1", who="Operadora Uno", at=WHEN):
    return {"recorded_at": at, "aggregate_kind": kind, "aggregate_id": aid, "event_type": event_type, "payload": payload, "operator": who}


def test_an_edit_shows_only_the_fields_that_changed_with_before_and_after_and_the_reason() -> None:
    out = registro([_ev("partner_transfer", "partner_transfer.updated",
                        {"before": {"amount_clp": 100_000, "notes": "x", "transferred_on": "2026-11-10"},
                         "after": {"amount_clp": 120_000, "notes": "x", "transferred_on": "2026-11-10"}, "note": "se corrigió el monto"})])
    [i] = out["items"]
    assert (i["who"], i["what"], i["reason"], i["subject"]) == ("Operadora Uno", "Editó una transferencia", "se corrigió el monto",
                                                                {"kind": "partner_transfer", "id": "r1"})
    assert i["changes"] == [{"field": "amount_clp", "label": "Monto", "before": 100_000, "after": 120_000}]
    assert i["at"] == "2026-11-12T15:30:00+00:00"


def test_a_registration_with_only_an_after_shows_every_field_it_set() -> None:
    [i] = registro([_ev("partner_transfer", "partner_transfer.registered", {"after": {"partner": "partner_b", "amount_clp": 5, "notes": None}, "note": "alta"})])["items"]
    assert {(c["field"], c["before"], c["after"]) for c in i["changes"]} == {("amount_clp", None, 5), ("partner", None, "Sebastián")}


def test_a_removal_a_single_field_change_and_a_creation_read_in_plain_spanish() -> None:
    out = registro([
        _ev("expense", "expense.removed", {"reason": "duplicado", "note": "n"}, "e1"),
        _ev("supplier_order", "supplier_order.updated", {"field": "paid_by", "before": "empresa", "after": "partner_b", "note": "lo pagó él"}, "o1"),
        _ev("expense", "expense.created", {"month": "2026-11-01", "category": "arriendo", "amount_clp": 5, "paid_by": "empresa", "note": "alta"}, "e2")])
    by = {i["subject"]["id"]: i for i in out["items"]}
    assert (by["e1"]["what"], by["e1"]["reason"], by["e1"]["changes"]) == ("Quitó un gasto", "duplicado", [])
    assert by["o1"]["changes"] == [{"field": "paid_by", "label": "Pagó", "before": "La empresa", "after": "Sebastián"}]
    assert {c["field"] for c in by["e2"]["changes"]} == {"month", "category", "amount_clp", "paid_by"} and all(c["before"] is None for c in by["e2"]["changes"])
    assert by["e2"]["what"] == "Registró un gasto"


def test_the_history_of_one_row_includes_its_document_events_and_the_order_is_newest_first() -> None:
    later = datetime(2026, 11, 13, tzinfo=timezone.utc)
    events = [_ev("partner_transfer", "partner_transfer.registered", {"amount_clp": 5}, "t1"),
              _ev("finance_document", "finance_document.attached", {"subject_kind": "partner_transfer", "subject_id": "t1", "original_filename": "c.pdf", "note": "n"}, "d1", at=later),
              _ev("finance_document", "finance_document.attached", {"subject_kind": "expense", "subject_id": "e9", "note": "n"}, "d2"),
              _ev("expense", "expense.created", {"amount_clp": 1}, "e9")]
    one = registro(events, subject=("partner_transfer", "t1"))
    assert [i["what"] for i in one["items"]] == ["Adjuntó un documento", "Registró una transferencia"]
    assert one["items"][0]["subject"] == {"kind": "partner_transfer", "id": "t1"}
    assert len(registro(events)["items"]) == 4


def test_the_workbook_has_one_sheet_per_section_numbers_as_numbers_and_dates_as_dates() -> None:
    order = {"id": "o1", "version": 1, "supplier_name": "Proveedor Uno", "ordered_on": date(2026, 11, 3), "paid_on": None, "amount_original": 119_000,
             "currency": "CLP", "amount_clp": 119_000, "paid_by": "empresa", "opportunity_id": "c1", "case_title": "Balanza", "notes": None}
    doc = {"id": "d1", "doc_type": 33, "supplier_rut": "76111111-1", "supplier_name": "Proveedor Uno", "folio": 10, "issued_on": date(2026, 11, 5),
           "exempt_amount": 0, "net_amount": 100_000, "vat_recoverable": 19_000, "vat_non_recoverable": 0, "total_amount": 119_000,
           "classification": "mercaderia", "opportunity_id": "c1", "expense_id": None, "case_title": "Balanza"}
    b = period_bounds("2026-11")
    g, c = gastos([order], [doc], [], [], [], [], [], b), compras([order], [doc], [], b)
    mi = {"figures": {"entregado": 10, "separado": 4, "por_separar": 6, "te_volvio": 3}, "transfers": [
        {"date": "2026-11-10", "kind": "entrega", "partner": "sebastian", "amount_clp": 10, "status": "confirmada", "allocated_clp": 4, "notes": None,
         "registered_by": {"name": "Operadora Uno"}, "confirmed": {"by": {"name": "Operador Dos"}}}]}
    reg = registro([_ev("expense", "expense.created", {"amount_clp": 1}, "e1")])
    wb = load_workbook(io.BytesIO(workbook("2026-11", mi, g, c, [], [], reg)))
    assert wb.sheetnames == list(SHEETS)
    ws = wb["Gastos"]
    header = [x.value for x in ws[1]]
    row = {h: x.value for h, x in zip(header, ws[2])}
    assert row["Total"] == 119_000 and isinstance(row["Total"], int) and row["IVA"] == 19_000
    assert isinstance(row["Fecha"], (date, datetime)) and row["Referencias"] == "pedido o1 · SII d1"
    assert wb["Registro"]["A2"].value is not None and wb["Mi plata"]["B2"].value == 10


def test_a_link_and_an_unlink_read_in_spanish_and_show_on_the_history_of_both_ends() -> None:
    events = [_ev("supplier_order_document", "supplier_order_document.linked",
                  {"supplier_order_id": "o1", "purchase_document_id": "d1", "kind": "factura", "note": "es su factura"}, "l1"),
              _ev("supplier_order_document", "supplier_order_document.unlinked",
                  {"supplier_order_id": "o1", "purchase_document_id": "d1", "kind": "factura", "reason": "eran compras distintas", "note": "x"}, "l1",
                  at=datetime(2026, 11, 13, tzinfo=timezone.utc))]
    for end in (("supplier_order", "o1"), ("purchase_document", "d1")):
        items = registro(events, subject=end)["items"]
        assert [i["what"] for i in items] == ["Quitó el enlace pedido-factura", "Enlazó un pedido con una factura"]
        assert items[0]["reason"] == "eran compras distintas" and items[0]["subject"] == {"kind": "supplier_order_document", "id": "l1"}
    assert registro(events, subject=("supplier_order", "o2"))["items"] == []


# -- review H: every event says what changed -------------------------------------------------------------------------

def _changes_of(kind, event_type, payload):
    [i] = registro([_ev(kind, event_type, payload)])["items"]
    return i["changes"]


def test_a_removal_lists_what_was_taken_out_with_before_and_a_null_after() -> None:
    snap = {"partner": "partner_b", "direction": "in", "transferred_on": "2026-11-10", "amount_clp": 100_000, "paid_to": "empresa", "notes": None}
    changes = _changes_of("partner_transfer", "partner_transfer.removed", {"before": snap, "after": None, "reason": "dup", "note": "x"})
    assert {(c["field"], c["before"], c["after"]) for c in changes} == {
        ("partner", "Sebastián", None), ("direction", "Entrega a la empresa", None), ("transferred_on", "2026-11-10", None), ("amount_clp", 100_000, None),
        ("paid_to", "La empresa", None)}
    gone = _changes_of("expense", "expense.removed", {"before": {"month": "2026-11-01", "category": "arriendo", "amount_clp": 5}, "after": None, "reason": "r"})
    assert {c["field"] for c in gone} == {"month", "category", "amount_clp"}


def test_a_split_is_shown_as_what_it_was_and_what_it_became() -> None:
    before = [{"amount_clp": 40_000, "target_kind": "expense", "target_id": "aaaaaaaa-1111"}]
    after = [{"amount_clp": 60_000, "target_kind": "supplier_order", "target_id": "bbbbbbbb-2222"}, {"amount_clp": 5_000, "target_kind": "retiro", "target_id": None}]
    [c] = _changes_of("partner_transfer", "partner_transfer.allocated", {"before": before, "after": after, "note": "x"})
    assert (c["field"], c["label"], c["before"], c["after"]) == ("allocations", "Reparto", "$40.000 a gasto aaaaaaaa", "$60.000 a pedido bbbbbbbb; $5.000 a retiro")
    [first] = _changes_of("partner_transfer", "partner_transfer.allocated", {"before": [], "after": after[:1], "note": "x"})
    assert first["before"] == "sin reparto"


def test_a_confirmation_and_a_paid_by_changed_through_the_order_form_show_before_and_after() -> None:
    [c] = _changes_of("partner_transfer", "partner_transfer.confirmed", {"before": {"confirmed": False}, "after": {"confirmed": True}, "note": "ok"})
    assert (c["field"], c["label"], c["before"], c["after"]) == ("confirmed", "Confirmada", False, True)
    [p] = _changes_of("supplier_order", "supplier_order.updated", {"before": {"supplier_name": "X", "paid_by": "empresa"},
                                                                 "after": {"supplier_name": "X", "paid_by": "partner_b"}, "note": "n"})
    assert (p["field"], p["before"], p["after"]) == ("paid_by", "La empresa", "Sebastián")


def test_the_f29_a_person_recorded_shows_its_figures() -> None:
    fields = {c["field"] for c in _changes_of("tax_period", "tax_period.recorded", {"period": "2026-10-01", "ppm_amount": 1, "f29_total": 2, "paid_amount": 3, "note": "n"})}
    assert {"period", "ppm_amount", "f29_total", "paid_amount"} <= fields


# -- review H: the workbook ------------------------------------------------------------------------------------------

def _venta(day, doc_type, folio, client, total):
    from origenlab_api.v2.finance.ventas_facturas import facturas_venta

    neto = round(total / 1.19)
    inv = {"id": f"i{folio}", "doc_type": doc_type, "folio": folio, "issued_on": day, "client_rut": "76000000-1", "client_name": client, "net_amount": neto,
           "exempt_amount": 0, "vat_amount": total - neto, "total_amount": total, "paid_on": None, "reference_doc_type": None, "reference_folio": None,
           "case_id": None, "case_title": None, "org_name": None}
    return facturas_venta([inv], [], [], None)["rows"][0]


def _book(period=None, transfers=(), ventas=(), reg_items=(), mi_figures=None):
    b = period_bounds(period)
    mi = {"figures": mi_figures or {"entregado": 0, "separado": 0, "por_separar": 0, "te_volvio": 0}, "transfers": list(transfers)}
    return load_workbook(io.BytesIO(workbook(period, mi, gastos([], [], [], [], [], [], [], b), compras([], [], [], b), list(ventas), [],
                                              {"items": list(reg_items)})))


def _tr(day, note=None, amount=10, kind="entrega", status="confirmada", allocated=4, paid_to="empresa"):
    return {"date": day, "kind": kind, "partner": "sebastian", "amount_clp": amount, "status": status, "allocated_clp": allocated, "notes": note,
            "paid_to": paid_to, "registered_by": {"name": "Operadora Uno"}, "confirmed": {"by": {"name": "Operador Dos"}}}


def test_a_cell_that_starts_like_a_formula_is_text_in_every_sheet() -> None:
    evil = '=HYPERLINK("http://example.invalid","clic")'
    item = {"at": WHEN.isoformat(), "who": "+cmd", "what": "@x", "changes": [{"label": "-1+1", "before": "\t=1", "after": "\r=2"}], "reason": evil}
    wb = _book(transfers=[_tr("2026-11-10", note=evil)], reg_items=[item],
               ventas=[_venta(date(2026, 11, 3), 33, 1, "=1+1", 1)])
    for ws in wb.worksheets:
        for row in ws.iter_rows(min_row=2):
            for c in row:
                assert c.data_type != "f", (ws.title, c.coordinate, c.value)
                if isinstance(c.value, str) and c.value[:1] in "=+-@\t\r":
                    assert c.data_type == "s" and c.quotePrefix, (ws.title, c.coordinate, c.value)  # text, not a formula; no visible apostrophe
    assert wb["Entregas"]["I2"].value == evil and wb["Registro"]["D2"].value == "-1+1"


def test_the_period_limits_the_entregas_the_registro_and_the_figures_and_a_credit_note_is_negative() -> None:
    inside, outside = _tr("2026-11-10", amount=100, allocated=30), _tr("2026-10-01", amount=999, allocated=999)
    back = _tr("2026-11-12", amount=5, kind="te_volvio", status="confirmada", allocated=0)
    reg = [{"at": "2026-11-10T12:00:00+00:00", "who": "a", "what": "w", "changes": [], "reason": None},
           {"at": "2026-10-01T12:00:00+00:00", "who": "b", "what": "w2", "changes": [], "reason": None}]
    credit = _venta(date(2026, 11, 4), 61, 9, "Cliente Uno", 1_190)
    wb = _book("2026-11", [inside, outside, back], [credit], reg)
    assert wb["Entregas"].max_row == 3 and wb["Registro"].max_row == 2
    assert [wb["Mi plata"][f"B{r}"].value for r in (2, 3, 4, 5)] == [100, 30, 70, 5]
    assert [c.value for c in wb["Facturas de venta"][2]][5:9] == [-1_000, 0, -190, -1_190]


def test_the_workbook_speaks_spanish_has_estado_and_who_paid_in_pesos_and_writes_chile_time() -> None:
    from origenlab_api.v2.finance.gastos import gastos as build

    b = period_bounds(None)
    order = {"id": "o1", "version": 1, "supplier_name": "Proveedor Uno", "ordered_on": date(2026, 11, 3), "paid_on": date(2026, 11, 6), "amount_original": 119_000,
             "currency": "CLP", "amount_clp": 119_000, "paid_by": "partner_b", "opportunity_id": None, "case_title": None, "notes": None}
    gas = build([order], [], [], [], [], [], [], b)
    mi = {"figures": {}, "transfers": [_tr("2026-11-10", kind="te_volvio", status="por_confirmar")]}
    late = {"at": "2026-11-11T00:23:00+00:00", "who": "a", "what": "w", "changes": [], "reason": None}  # 21:23 on the 10th in Chile (UTC-3)
    wb = load_workbook(io.BytesIO(workbook(None, mi, gas, compras([], [], [], b), [], [], {"items": [late]})))
    head = [c.value for c in wb["Gastos"][1]]
    row = dict(zip(head, [c.value for c in wb["Gastos"][2]], strict=True))
    assert (row["Estado"], row["Pagó Sebastián"], row["Pagó Tatiana"], row["Pagó con"], row["Origen"]) == ("Pagado", 119_000, 0, "Sebastián", "Pedido")
    assert [c.value for c in wb["Entregas"][2]][1:3] == ["Pago a Sebastián", "Sebastián"] and wb["Entregas"]["E2"].value == "Por confirmar"
    assert wb["Registro"]["A2"].value.isoformat() == "2026-11-10T21:23:00"


def test_the_workbook_answers_the_owners_questions_the_debt_ventas_iva_calendario_pdf_and_overdue_giros() -> None:
    mi = {"figures": {}, "transfers": [], "today": "2026-12-14", "falta_entregar": {
        "cobrado_clp": 1_000, "capital": 600, "capital_probado": 100, "capital_de_tatiana": 200, "capital_sin_respaldo": 250, "capital_estimado": 50,
        "aviso_capital": "Solo $100 se prueba.", "si_todo_fuera_suyo": {"despues_de_gastos": 900, "falta_despues": 800, "steps": [{"label": "Su capital", "amount_clp": 600}]},
        "probado": {"despues_de_gastos": 400, "falta_despues": 300, "steps": [{"label": "Su capital", "amount_clp": 100}]}}}
    b = period_bounds(None)
    ficha = {"title": "Estufa", "org_name": "Instituto Ficticio", "sale": {"total": 1_190}, "cost": {"total": 595, "kind": "real"}, "ganancia_real": 400,
             "ganancia_final": False, "cobrado": 100, "por_cobrar": 1_090}
    giro = {"folio": 9, "form": 29, "period": date(2026, 5, 1), "issued_on": date(2026, 6, 8), "due_on": date(2026, 8, 20), "balance": 239_400, "status": "vigente"}
    iva = [{"period": "2026-05", "vat_debit": 239_400, "vat_credit": 0, "carried_credit": 0, "to_pay": 239_400, "leftover_credit": 0, "due_on": "2026-06-22",
            "status": "vencido", "giro": {"folio": 9}, "ppm": {"amount": 1_575, "paid": True}}]
    cal = [{"date": "2026-12-20", "label": "IVA", "direction": "sale", "amount_clp": 5, "estimated": True, "overdue": False}]
    gas = gastos([], [], [], [], [], [], [], b)
    wb = load_workbook(io.BytesIO(workbook(None, mi, gas, compras([], [], [], b), [_venta(date(2026, 11, 3), 33, 1, "Cliente Uno", 119)], [giro],
                                           {"items": []}, fichas=[ficha], iva=iva, calendario=cal, today=date(2026, 12, 14))))
    assert wb.sheetnames == list(SHEETS)
    labels = [r[0].value for r in wb["Mi plata"].iter_rows(min_row=2)]
    assert "  probado con plata de Sebastián" in labels and "Solo $100 se prueba." in labels
    assert [c.value for c in wb["Ventas"][2]][:2] == ["Estufa", "Instituto Ficticio"] and wb["Ventas"]["G2"].value == "Estimada"
    assert wb["Impuestos"]["G2"].value == "Vencido" and wb["IVA por mes"]["A2"].value == "2026-05" and wb["Calendario"]["B2"].value == "IVA"
    assert wb["Facturas de venta"]["L2"].value == "No" and wb["Facturas de venta"].auto_filter.ref
    assert _venta(date(2026, 11, 3), 914, 2, "Aduana", 119)["doc_type"] == 914
