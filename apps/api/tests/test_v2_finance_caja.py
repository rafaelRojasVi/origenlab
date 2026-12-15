"""«Caja» pure rule: advance vs factura payments, orders paid by row payments, running balance, falta (no database)."""

from datetime import date

from origenlab_api.v2.finance.caja import caja


def row(src: str, id_: str, day: str, amount: int, label: str = "x", case_id: str | None = None, **kw):
    return {"src": src, "id": id_, "day": date.fromisoformat(day), "amount": amount, "label": label, "link_kind": kw.get("link_kind"),
            "link_id": kw.get("link_id"), "estimated": kw.get("estimated", False), "case_id": case_id}


D = date(2026, 12, 1)


def test_an_advance_is_not_counted_again_when_paid_on_the_factura() -> None:
    rows = [row("advance", "c1", "2026-12-04", 1_000, case_id="c1"),
            row("invoice_payment", "p1", "2026-12-10", 600, case_id="c1"),   # all inside the advance
            row("invoice_payment", "p2", "2026-12-12", 700, case_id="c1"),   # 400 of it is the advance, 300 is new money
            row("invoice_payment", "p3", "2026-12-13", 50, case_id="c2")]    # another case: untouched
    out = caja(rows, D, 0, 0)
    assert [(i["kind"], i["entra"]) for i in out["items"]] == [("advance", 1_000), ("invoice_payment", 300), ("invoice_payment", 50)]
    assert out["saldo"] == 1_350


def test_payments_before_desde_still_use_up_the_advance() -> None:
    rows = [row("advance", "c1", "2026-11-20", 500, case_id="c1"), row("invoice_payment", "p1", "2026-11-25", 500, case_id="c1"),
            row("invoice_payment", "p2", "2026-12-02", 200, case_id="c1")]
    assert [i["entra"] for i in caja(rows, D, 0, 0)["items"]] == [200]


def test_running_balance_starts_at_the_opening_balance_and_in_comes_before_out() -> None:
    rows = [row("order", "o1", "2026-12-05", 400, "Pago a Proveedor Ficticio"), row("transfer_in", "t1", "2026-12-05", 1_000, "Entrega de Sebastián"),
            row("expense", "e1", "2026-12-06", 100, "Gasto", estimated=True)]
    out = caja(rows, D, 50, 0)
    assert [(i["label"], i["entra"], i["sale"], i["saldo"]) for i in out["items"]] == [
        ("Entrega de Sebastián", 1_000, 0, 1_050), ("Pago a Proveedor Ficticio", 0, 400, 650), ("Gasto", 0, 100, 550)]
    assert [i["fecha_estimada"] for i in out["items"]] == [False, False, True]


def test_falta_is_what_is_owed_minus_the_balance_never_below_zero() -> None:
    rows = [row("transfer_in", "t1", "2026-12-05", 1_000)]
    assert caja(rows, D, 0, 1_500)["falta"] == 500
    assert caja(rows, D, 0, 900)["falta"] == 0
    assert caja([], D, 0, 0) == {"desde": "2026-12-01", "saldo_inicial": 0, "items": [], "saldo": 0, "por_pagar": 0, "falta": 0}
