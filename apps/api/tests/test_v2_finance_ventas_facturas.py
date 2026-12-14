"""«Facturas › De venta» (`v2/finance/ventas_facturas.py`): collected only from a payment row, credit notes pair with their invoice."""

from __future__ import annotations

from datetime import date

from origenlab_api.v2.finance.ventas_facturas import facturas_venta


def _inv(iid, folio, total=119_000, doc_type=33, issued=date(2026, 11, 5), paid_on=None, ref=None):
    neto = round(total / 1.19)
    return {"id": iid, "doc_type": doc_type, "folio": folio, "issued_on": issued, "client_rut": "76000000-1", "client_name": "Cliente Ficticio",
            "net_amount": neto, "exempt_amount": 0, "vat_amount": total - neto, "total_amount": total, "paid_on": paid_on,
            "reference_doc_type": ref[0] if ref else None, "reference_folio": ref[1] if ref else None, "case_id": None, "case_title": None, "org_name": None}


def _pay(pid, iid, day, amount):
    return {"id": pid, "invoice_id": iid, "paid_on": day, "amount": amount}


def _rows(invoices, payments=()):
    return {r["folio"]: r for r in facturas_venta(invoices, list(payments), [], None)["rows"]}


def test_cobrado_comes_only_from_a_payment_row_never_from_a_status() -> None:
    r = _rows([_inv("i1", 1, paid_on=date(2026, 11, 20)), _inv("i2", 2)], [_pay("p1", "i2", date(2026, 11, 20), 50_000)])
    assert (r[1]["cobrado"], r[1]["pagada_sin_comprobante"], r[1]["por_cobrar"]) == (0, True, 119_000)  # «pagada» with nothing to prove it
    assert (r[2]["cobrado"], r[2]["pagada_sin_comprobante"], r[2]["por_cobrar"]) == (50_000, False, 69_000)


def test_a_credit_note_cancels_the_invoice_it_references_and_returns_money_only_if_money_was_paid() -> None:
    r = _rows([_inv("i1", 18, 1_249_500), _inv("n1", 1, 1_249_500, doc_type=61, ref=(33, 18)), _inv("i2", 20), _inv("n2", 2, 19_000, doc_type=61, ref=(33, 20))],
              [_pay("p2", "i2", date(2026, 11, 20), 119_000)])
    assert r[18]["anulada_por"] == {"id": "n1", "folio": 1} and r[18]["por_cobrar"] == 0
    assert r[1]["anula"] == {"id": "i1", "folio": 18} and r[1]["devuelve_clp"] == 0 and r[1]["cobrado"] == 0  # nothing was paid, nothing returns
    assert r[20]["por_cobrar"] == 0 and r[2]["devuelve_clp"] == 19_000  # paid in full, then part of it was credited back


def test_a_payment_dated_before_the_invoice_is_flagged() -> None:
    r = _rows([_inv("i1", 14, issued=date(2026, 10, 13))], [_pay("p1", "i1", date(2026, 9, 24), 119_000)])
    assert r[14]["alertas"] == ["pago_antes_de_emitir"]


def test_every_payment_row_is_shown_with_its_id_date_and_amount_and_the_invoice_with_its_version() -> None:
    inv = {**_inv("i1", 5), "version": 3}
    pay = {**_pay("p1", "i1", date(2026, 11, 20), 600_000), "created_at": __import__("datetime").datetime(2026, 11, 21, 15, 0)}
    [row] = facturas_venta([inv], [pay, _pay("p2", "i1", date(2026, 12, 3), 1_011_500)], [], None)["rows"]
    assert row["version"] == 3  # what mark-invoice-paid / mark-invoice-unpaid ask for as `invoice_version`
    assert [(p["id"], p["paid_on"], p["amount_clp"]) for p in row["payments"]] == [("p1", "2026-11-20", 600_000), ("p2", "2026-12-03", 1_011_500)]
