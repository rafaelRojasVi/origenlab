"""«Registro» (who changed what, when, why) and the workbook export. Fictitious names and amounts only."""

from __future__ import annotations

import io
from datetime import date, datetime, timezone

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
    assert {(c["field"], c["before"], c["after"]) for c in i["changes"]} == {("amount_clp", None, 5), ("partner", None, "sebastian")}


def test_a_removal_a_single_field_change_and_a_creation_read_in_plain_spanish() -> None:
    out = registro([
        _ev("expense", "expense.removed", {"reason": "duplicado", "note": "n"}, "e1"),
        _ev("supplier_order", "supplier_order.updated", {"field": "paid_by", "before": "empresa", "after": "partner_b", "note": "lo pagó él"}, "o1"),
        _ev("expense", "expense.created", {"month": "2026-11-01", "category": "arriendo", "amount_clp": 5, "paid_by": "empresa", "note": "alta"}, "e2")])
    by = {i["subject"]["id"]: i for i in out["items"]}
    assert (by["e1"]["what"], by["e1"]["reason"], by["e1"]["changes"]) == ("Quitó un gasto", "duplicado", [])
    assert by["o1"]["changes"] == [{"field": "paid_by", "label": "Pagó", "before": "empresa", "after": "sebastian"}]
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
