"""«Finanzas (nuevo)» snapshot: the pure `build_panel` (`v2/finance/panel.py`) and its route. Fictitious names and amounts only.

The rules under test: profit = venta neto − costo neto − PPM; each partner = share collected × profit ÷ 2; company expenses off once, half
each; Tatiana's withdrawals are an advance; one freight / customs estimate per shipment; unknown facts are `None` with a reason.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from origenlab_api.v2.finance.panel import build_panel, reparto_de_cobro
from origenlab_api.v2.finance.routes import finance_read_router, get_finance_read_repository
from origenlab_api.v2.identity import IdentityPort, IdentityRefused, OperatorIdentity
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

TODAY = date(2026, 12, 28)
INICIO = date(2026, 12, 1)


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


def line(kind: str, supplier: str, neto: int, *, paid_on: date | None = None, currency: str = "CLP", iva: int = 0, fx: dict | None = None) -> dict[str, Any]:
    return {"kind": kind, "supplier": supplier, "currency": currency, "neto": neto, "iva": iva, "total": neto + iva, "paid_on": paid_on,
            "source": f"{supplier} · fuente ficticia", **({"fx": fx} if fx else {})}


def ficha(case_id: str, org: str, neto: int, lines: list[dict[str, Any]], *, kind: str = "real", por_cobrar: int | None = None, facturado: int | None = None,
          factoring: int = 0, closed_on: str = "2026-12-02") -> dict[str, Any]:
    iva = round(neto * 0.19)
    return {"case_id": case_id, "title": org, "org_name": org, "closed_on": closed_on, "sale": {"neto": neto, "iva": iva, "total": neto + iva},
            "cost": {"kind": kind, "neto": sum(x["neto"] for x in lines), "lines": lines}, "renta": {"rate": 0.00125, "reserva": round(neto * 0.00125)},
            "factoring_clp": factoring, "por_cobrar": neto + iva if por_cobrar is None else por_cobrar, "facturado": 0 if facturado is None else facturado,
            "cedido_sin_liquidar": 0}


def factura(case_id: str, org: str, folio: int, neto: int, paid: int, *, paid_on: str = "2026-12-10", cesion: dict | None = None) -> dict[str, Any]:
    iva = round(neto * 0.19)
    return {"id": f"inv-{folio}", "doc_type": 33, "folio": folio, "date": "2026-12-05", "client": org.upper(), "case": {"id": case_id, "title": org, "org_name": org},
            "neto": neto, "iva": iva, "total": neto + iva, "cobrado": paid, "por_cobrar": neto + iva - paid, "cesion": cesion, "anula": None,
            "payments": [{"paid_on": paid_on, "amount_clp": paid}] if paid and not cesion else []}


def traspaso(id_: str, kind: str, amount: int, status: str = "confirmada", *, files: int = 1) -> dict[str, Any]:
    partner = "sebastian" if kind in ("entrega", "te_volvio") else "tatiana"
    return {"id": id_, "kind": kind, "partner": partner, "date": "2026-12-12", "amount_clp": amount, "paid_to": "empresa", "notes": None, "status": status,
            "confirmed": {"at": "2026-12-13T10:00:00"} if status == "confirmada" else None, "removed": None, "allocated_clp": 0, "por_separar_clp": 0,
            "documents": [{"id": f"{id_}-d{n}"} for n in range(files)], "cuenta": True, "antes_del_inicio": False}


def gasto(amount: int, paid_by: str | None = "partner_a") -> dict[str, Any]:
    return {"id": "e1", "notes": "Gasto ficticio", "day": date(2026, 12, 14), "category": "otros", "amount_clp": amount, "paid_by": paid_by}


def reads(**more: Any) -> dict[str, Any]:
    return {"inicio": INICIO, "fichas": [], "orders": [], "case_meta": {}, "facturas": {"rows": [], "anticipos_sin_factura": []}, "transfers": [],
            "expenses": [], "ledger": {"items": [], "saldo": 0}, "compras": [], "moves": [], "iva_rows": [], "giros": [], **more}


def half_paid_sale() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Neto 2.000.000, cost 1.000.000, PPM 2.500 → profit 997.500, half 498.750; half of the 2.380.000 collected."""
    case = "11111111-aaaa-4aaa-8aaa-000000000001"
    return (ficha(case, "Instituto Ficticio", 2_000_000, [line("pedido", "Proveedor Ficticio", 1_000_000, paid_on=date(2026, 12, 3))],
                  por_cobrar=1_190_000, facturado=2_380_000), [factura(case, "Instituto Ficticio", 9001, 2_000_000, 1_190_000)])


def test_each_partner_headline_follows_the_rule() -> None:
    f, rows = half_paid_sale()
    p = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}, expenses=[gasto(96_000)],
                          transfers=[traspaso("t1", "retiro", 100_000), traspaso("t2", "retiro", 47_000, "por_confirmar", files=0),
                                     traspaso("t3", "entrega", 800_000), traspaso("t4", "te_volvio", 210_000, "por_confirmar")]), TODAY)
    [v] = p["ventas"]
    assert (v["ganancia"]["neto"], v["costo"]["ppm_neto"], v["pct_cobrado"]) == (997_500, 2_500, 50.0)
    assert v["por_socio"]["tatiana"] == {"ganado": 249_375, "con_el_saldo": 249_375, "total": 498_750, "estimado": False}
    t, s = p["socios"]["tatiana"], p["socios"]["sebastian"]
    assert p["socios"]["gastos_empresa"]["cada_uno"] == 48_000
    # the collected half (249.375) minus her half of the company expense; the withdrawals (one still unconfirmed) are an advance on it
    assert (t["mitad_cobrada"]["clp"], t["mitad_cobrada"]["antes_de_gastos"], t["mitad_cobrada"]["gastos_restados"]) == (201_375, 249_375, 48_000)
    assert (t["adelanto_tomado"]["clp"], t["adelanto_tomado"]["confirmado"], t["adelanto_tomado"]["por_confirmar"], t["adelanto_tomado"]["n_sin_comprobante"]) == (147_000, 100_000, 47_000, 1)
    assert (t["queda_hoy"]["clp"], t["queda_con_el_saldo"]["clp"], t["mitad_por_cobrar"]["clp"]) == (54_375, 303_750, 249_375)
    # his figure is «puso − le volvió»; the still-unconfirmed devolución counts and is flagged
    assert (s["capital_puesto"]["clp"], s["devuelto"]["clp"], s["devuelto"]["por_confirmar"], s["puso_menos_le_volvio"]["clp"]) == (800_000, 210_000, 210_000, 590_000)
    assert (s["le_debemos_hoy"]["clp"], s["le_debemos_con_el_saldo"]["clp"]) == (791_375, 1_040_750)
    assert s["mitad_cobrada"]["clp"] == t["mitad_cobrada"]["clp"]


def test_a_sale_with_no_cost_is_not_split_and_says_what_is_missing() -> None:
    f, rows = half_paid_sale()
    nocost = ficha("22222222-bbbb-4bbb-8bbb-000000000002", "Laboratorio Ficticio", 1_000_000, [], kind="sin_costo")
    p = build_panel(reads(fichas=[f, nocost], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)
    v = next(x for x in p["ventas"] if x["cliente"] == "Laboratorio Ficticio")
    assert v["ganancia"]["neto"] is None and v["ganancia"]["estimado"] and v["ganancia"]["falta"]
    assert v["por_socio"]["tatiana"]["total"] is None and v["estado"] == "falta_costo"
    assert p["socios"]["tatiana"]["mitad_por_cobrar"]["clp"] == 249_375  # only the sale that has a cost
    assert any(x["bloquea_cifras"] and x["tipo"] == "costo" for x in p["pendientes"])


def test_a_foreign_order_with_no_estimate_anywhere_is_provisional_not_zero() -> None:
    case = "33333333-cccc-4ccc-8ccc-000000000003"
    f = ficha(case, "Cliente Ficticio", 1_000_000, [line("pedido", "Maker Ficticio — pedido 1-26", 500_000, paid_on=date(2026, 12, 3), currency="USD")])
    order = {"case_id": case, "supplier_name": "Maker Ficticio — pedido 1-26", "currency": "USD", "amount_original": Decimal("500.00"), "amount_clp": 500_000}
    p = build_panel(reads(fichas=[f], orders=[order]), TODAY)
    [v] = p["ventas"]
    assert v["costo"]["importacion_estimada_neto"] is None and v["costo"]["neto_con_importacion"] == 500_000
    assert v["ganancia"]["estimado"] and "flete" in v["ganancia"]["falta"] and any(x["tipo"] == "costo" for x in v["falta"])
    [event] = [e for e in p["calendario"]["sin_fecha"] if e["tipo"] == "importacion_envio"]
    assert event["monto"] is None and event["monto_nota"] and event["paga"] == "sebastian" and event["fecha"] is None


def test_a_financed_invoice_is_a_cost_of_the_sale_and_its_unknowns_are_null() -> None:
    case = "44444444-dddd-4ddd-8ddd-000000000004"
    f = ficha(case, "Empresa Ficticia", 1_000_000, [line("pedido", "Proveedor Ficticio", 400_000, paid_on=date(2026, 12, 3)),
                                                    line("factoring", "Factoring · Financiera Ficticia", 70_000, paid_on=date(2026, 12, 20))],
              por_cobrar=0, facturado=1_190_000, factoring=70_000)
    cesion = {"id": "c1", "ceded_on": "2026-12-15", "factor_name": "Financiera Ficticia", "factor_rut": None, "amount_ceded": 1_190_000, "recibido_clp": 1_120_000,
              "descuento_clp": 70_000, "payouts": [{"id": "p1", "kind": "payout", "paid_on": "2026-12-20", "amount_clp": 1_120_000, "retained_clp": 0, "document_id": None}]}
    p = build_panel(reads(fichas=[f], facturas={"rows": [factura(case, "Empresa Ficticia", 9002, 1_000_000, 0, cesion=cesion)], "anticipos_sin_factura": []}), TODAY)
    [v] = p["ventas"]
    assert v["descuento_factoring"] == 70_000 and v["estado"] == "cobrada" and v["pct_cobrado"] == 100.0  # 1.120.000 of (1.190.000 − 70.000)
    assert v["ganancia"]["neto"] == 1_000_000 - 470_000 - 1_250
    [fin] = p["financiamientos"]["items"]
    assert (fin["factura"], fin["depositado"], fin["descuento_perdido"], fin["venta_anterior"]) == (9002, 1_120_000, 70_000, False)
    assert fin["vence_cliente_a_factora"] is None and fin["vence_aviso"] and fin["cliente_pago_a_la_factora"] is None and fin["cliente_pago_falta"]
    assert p["financiamientos"]["totales"] == {"cedido": 1_190_000, "depositado": 1_120_000, "descuento_perdido": 70_000, "sin_liquidar": {"n": 0, "total_con_iva": 0}, "retenido": 0}


def test_an_unconfirmed_transfer_counts_and_is_flagged() -> None:
    p = build_panel(reads(transfers=[traspaso("t1", "retiro", 80_000), traspaso("t2", "retiro", 20_000, "por_confirmar"),
                                     traspaso("t3", "retiro", 5_000, "quitada")]), TODAY)
    a = p["socios"]["tatiana"]["adelanto_tomado"]
    assert (a["clp"], a["confirmado"], a["por_confirmar"], a["n"]) == (100_000, 80_000, 20_000, 2)  # the removed one does not count
    rows = {m["id"]: m for m in p["movimientos"]["socios"]}
    assert (rows["t2"]["estado"], rows["t2"]["confirmado"], rows["t2"]["confirma"]) == ("por_confirmar", False, "sebastian")
    assert p["movimientos"]["resumen"]["n_por_confirmar"] == 1
    assert any(x["tipo"] == "plata" and x["bloquea_cifras"] and "esperan" in x["texto"] for x in p["pendientes"])


def test_two_sales_of_one_shipment_share_one_estimate_by_dollars() -> None:
    a_id, b_id = "55555555-eeee-4eee-8eee-000000000005", "66666666-ffff-4fff-8fff-000000000006"
    supplier = "Maker Ficticio — pedido 2-26"
    a = ficha(a_id, "Cliente A Ficticio", 3_000_000, [line("pedido", supplier, 3_000_000, paid_on=date(2026, 12, 3), currency="USD"),
                                                      line("est_import", "Gastos de importación (estimado)", 640_000)], kind="mixto")
    b = ficha(b_id, "Cliente B Ficticio", 1_000_000, [line("pedido", supplier, 1_000_000, paid_on=date(2026, 12, 3), currency="USD")])
    orders = [{"case_id": a_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("3000.00"), "amount_clp": 3_000_000},
              {"case_id": b_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]
    p = build_panel(reads(fichas=[a, b], orders=orders), TODAY)
    parts = {v["cliente"]: v["costo"]["importacion_estimada_neto"] for v in p["ventas"]}
    assert parts == {"Cliente A Ficticio": 480_000, "Cliente B Ficticio": 160_000}  # 640.000 once, 3:1
    assert sum(parts.values()) == 640_000
    for v in p["ventas"]:  # the quote's own estimated line is replaced, never added next to the shipment's share
        assert [x["concepto"] for x in v["costo"]["lineas"]].count("importacion_estimada") == 1 and "est_import" not in {x["concepto"] for x in v["costo"]["lineas"]}
        assert v["ganancia"]["estimado"]
    assert p["socios"]["sebastian"]["capital_por_poner"]["clp"] == 640_000
    [e] = [e for e in p["calendario"]["sin_fecha"] if e["tipo"] == "importacion_envio"]
    assert e["monto"] == 640_000 and e["paga"] == "sebastian"
    assert sum(1 for x in p["pendientes"] if "Envío" in x["texto"]) == 1


def test_one_supplier_with_two_orders_is_two_shipments_and_a_sale_in_both_gets_both_estimates() -> None:
    a_id, b_id = "55555555-eeee-4eee-8eee-000000000005", "66666666-ffff-4fff-8fff-000000000006"
    s2, s3 = "Maker Ficticio — pedido 2-26", "MAKER FICTICIO, pedido 003-26"
    # Sale A has goods in order 2-26 and in order 3-26; sale B only in 3-26 (spelled another way: still the same shipment).
    a = ficha(a_id, "Cliente A Ficticio", 4_000_000, [line("pedido", s2, 3_000_000, paid_on=date(2026, 12, 3), currency="USD"),
                                                      line("pedido", s3, 1_000_000, paid_on=date(2026, 12, 3), currency="USD"),
                                                      line("est_import", "Gastos de importación (estimado)", 800_000)], kind="mixto")
    b = ficha(b_id, "Cliente B Ficticio", 1_000_000, [line("pedido", s3, 1_000_000, paid_on=date(2026, 12, 3), currency="USD")])
    order = lambda c, name, usd, i=None: {"case_id": c, "supplier_name": name, "currency": "USD", "amount_original": Decimal(usd),  # noqa: E731
                                          "amount_clp": int(Decimal(usd)) * 1000, **({"id": i} if i else {})}
    orders = [order(a_id, s2, "3000", "o2"), order(a_id, s3, "1000"), order(b_id, "Maker Ficticio - pedido 3-26", "1000")]
    facts = {"o2": {"version": 1, "assumed_pay_on": None, "import_estimate_clp": 300_000, "import_estimate_at": datetime(2026, 12, 20, 10, 0), "import_estimate_by": "Tatiana"}}
    p = build_panel(reads(fichas=[a, b], orders=orders, order_facts=facts), TODAY)
    va = next(v for v in p["ventas"] if v["cliente"] == "Cliente A Ficticio")
    vb = next(v for v in p["ventas"] if v["cliente"] == "Cliente B Ficticio")
    assert len(va["costo"]["envios"]) == 2 and len(vb["costo"]["envios"]) == 1  # 2-26 and 3-26 are two shipments, not one per supplier
    # 2-26 is all A's: its typed 300.000. 3-26 splits the quote's 800.000 by dollars, 1:1 → 400.000 each. A takes BOTH of its shipments' shares.
    assert [x["neto"] for x in va["costo"]["lineas"] if x["concepto"] == "importacion_estimada"] == [300_000, 400_000]
    assert va["costo"]["importacion_estimada_neto"] == 700_000 and vb["costo"]["importacion_estimada_neto"] == 400_000
    assert va["costo"]["neto_con_importacion"] == va["costo"]["neto"] + 700_000


def test_an_empty_database_gives_zeros_and_nulls_not_a_crash() -> None:
    p = build_panel({}, TODAY)
    assert p["ventas"] == [] and p["financiamientos"]["items"] == [] and p["movimientos"]["socios"] == []
    assert p["meta"]["inicio_cuentas"] == "2026-12-01"
    for who in ("tatiana", "sebastian"):
        assert p["socios"][who]["mitad_cobrada"]["clp"] == 0 and p["socios"][who]["mitad_por_cobrar"]["clp"] == 0
    assert p["socios"]["tatiana"]["queda_hoy"]["clp"] == 0 and p["socios"]["sebastian"]["le_debemos_hoy"]["clp"] == 0
    c = p["calendario"]
    assert (c["eventos"], c["atrasados"], c["sin_fecha"], c["primer_deficit"], c["punto_mas_bajo"]) == ([], [], [], None, None)
    assert p["impuestos"]["proximo_f29"] is None and p["impuestos"]["renta_at2027"] is None
    assert p["movimientos"]["resumen"]["saldo_banco_real"] is None and p["movimientos"]["resumen"]["saldo_banco_falta"]
    assert [x["tipo"] for x in p["pendientes"]] == ["dato"]  # the bank balance has no home yet


def test_the_calendar_says_who_pays_each_outflow() -> None:
    move = lambda kind, label, amount, **k: {"date": "2027-01-20", "amount_clp": amount, "direction": "sale", "kind": kind, "label": label,  # noqa: E731
                                              "case_id": None, "estimated": False, "overdue": False, **k}
    p = build_panel(reads(moves=[move("iva", "IVA al SII · período 2026-12", 500_000), move("pedido_proveedor", "Maker Ficticio · pedido a proveedor", 317_000),
                                 {**move("factura", "Cliente Ficticio · factura 1", 100_000), "direction": "entra"}]), TODAY)
    paid = {e["tipo"]: e.get("paga") for e in p["calendario"]["eventos"]}
    assert paid == {"f29": "empresa", "envio_proveedor": "sebastian", "factura": None}
    assert p["calendario"]["totales"]["sale_empresa_con_fecha"] == 500_000 and p["calendario"]["totales"]["sale_sebastian_con_fecha"] == 317_000
    assert p["calendario"]["aporte_sebastian"]["total"] == 317_000


def test_a_sale_row_of_the_calendar_reads_the_short_name_not_the_email_subject() -> None:
    f, rows = half_paid_sale()
    move = lambda kind, label, **k: {"date": "2027-01-20", "amount_clp": 100_000, "direction": "entra", "kind": kind, "label": label, "case_id": f["case_id"], "estimated": True, "overdue": False, **k}  # noqa: E731
    p = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []},
                          moves=[move("anticipo", "Org Ficticia · RE: Cotización UP400 urgente · anticipo del 50 %"), move("saldo", "Org Ficticia · RE: Cotización UP400 urgente · saldo del 50 %"),
                                 move("factura", "RAZON SOCIAL FICTICIA SPA · factura 9001", estimated=False), move("saldo", "Org Ficticia · RE: Cotización UP400 urgente"),
                                 {**move("pedido_proveedor", "Maker Ficticio · pedido a proveedor", direction="sale")}]), TODAY)
    corto = p["ventas"][0]["cliente"]
    textos = sorted(e["texto"] for e in p["calendario"]["eventos"])
    assert textos == sorted([f"{corto} · anticipo del 50 % de la orden de compra", f"{corto} · saldo del 50 %", f"{corto} · factura 9001", f"{corto} · cobro de la venta", "Maker Ficticio · pedido a proveedor"])
    assert not any("RE: Cotización" in t for t in textos)


# ── the facts a person types (`facts.py`), the documents on rows, the left-out sales ─────────────────────────────────────────────────

def giro(folio: int, due: date, *, convenio: str | None = None, tgr: int | None = None) -> dict[str, Any]:
    """`tgr`: what Tesorería says the giro costs with surcharges, read on 2026-12-24 (None: nobody has read Tesorería for it)."""
    return {"id": f"g{folio}", "folio": folio, "period": date(2026, 9, 1), "issued_on": date(2026, 10, 1), "due_on": due, "balance": 400_000, "status": "vigente", "convenio": convenio,
            "last_seen_on": date(2026, 12, 11), "tgr_total_clp": tgr, "tgr_read_on": date(2026, 12, 24) if tgr else None}


def ledger_item(day: str, entra: int, sale: int, saldo: int, link: dict | None = None) -> dict[str, Any]:
    return {"date": day, "kind": "invoice_payment" if entra else "expense", "label": "Movimiento ficticio", "entra": entra, "sale": sale, "saldo": saldo,
            "fecha_estimada": False, "link": link}


def test_the_cash_line_starts_from_the_latest_bank_reading_and_says_so() -> None:
    items = [ledger_item("2026-12-19", 1_000_000, 0, 1_000_000), ledger_item("2026-12-22", 0, 300_000, 700_000), ledger_item("2026-12-29", 50_000, 0, 750_000)]
    banco = {"id": "b1", "read_on": date(2026, 12, 20), "account": "todas", "amount_clp": 5_000_000, "note": None, "read_by": "Operadora Uno"}
    p = build_panel(reads(banco=banco, ledger={"items": items, "saldo": 750_000}), TODAY)
    real = p["movimientos"]["resumen"]["saldo_banco_real"]
    assert (real["clp"], real["fecha"], real["leido_por"], real["id"]) == (5_000_000, "2026-12-20", "Operadora Uno", "b1") and "Operadora Uno" in real["fuente"]
    assert p["movimientos"]["resumen"]["saldo_banco_falta"] is None
    c = p["calendario"]["caja_empresa"]
    assert (c["inicial"], c["origen"], c["al"]) == (5_000_000 - 300_000, "banco", "2026-12-28")  # only the movement AFTER the reading day and up to today
    assert "20-12-2026" in c["nota"] and "1 movimiento" in c["nota"]
    assert not any("saldo del banco" in x["texto"].lower() for x in p["pendientes"])
    none = build_panel(reads(ledger={"items": items, "saldo": 750_000}), TODAY)
    assert (none["calendario"]["caja_empresa"]["inicial"], none["calendario"]["caja_empresa"]["origen"]) == (750_000, "movimientos")
    assert none["movimientos"]["resumen"]["saldo_banco_real"] is None and none["movimientos"]["resumen"]["saldo_banco_falta"]
    assert any(x["tipo"] == "dato" for x in none["pendientes"])


def test_a_tesoreria_agreement_shows_paid_late_and_left_and_covers_its_giros() -> None:
    agreement = {"id": "a1", "resolution": "RES-0001", "agreed_on": date(2026, 11, 20), "giro_folios": [111, 222], "total_clp": 900_000, "has_condonacion": True, "note": None}
    inst = lambda n, due, paid=None: {"id": f"i{n}", "agreement_id": "a1", "number": n, "due_on": due, "amount_clp": 300_000, "paid_on": paid,  # noqa: E731
                                      "paid_amount_clp": 300_000 if paid else None, "version": 1 + bool(paid)}
    giros = [giro(111, date(2026, 11, 20)), giro(222, date(2026, 11, 25), convenio="texto del SII"), giro(333, date(2026, 12, 1), tgr=452_000)]
    p = build_panel(reads(tgr=[agreement], tgr_instalments=[inst(1, date(2026, 12, 10), date(2026, 12, 9)), inst(2, date(2026, 12, 20)), inst(3, date(2027, 1, 10))], giros=giros), TODAY)
    [c] = p["impuestos"]["convenios"]
    assert (c["pagadas"], c["atrasadas"], c["por_pagar"], c["proxima"], c["proxima_n"], c["monto_que_falta"], c["monto_atrasado"], c["monto_pagado"]) == (
        1, 1, 1, "2026-12-20", 2, 600_000, 300_000, 300_000)
    assert [q["estado"] for q in c["cuotas"]] == ["pagada", "atrasada", "por_pagar"] and c["cuotas"][0]["version"] == 2 and c["giros"] == [111, 222]
    assert p["impuestos"]["convenios_falta"] is None
    by = {g["folio"]: g for g in p["impuestos"]["giros"]}
    assert (by[111]["convenio"], by[111]["en_convenio_anotado"], by[333]["convenio"]) == ("RES-0001", True, None)
    assert p["impuestos"]["giro_sin_convenio"]["folio"] == 333  # in no live agreement AND Tesorería was read for it (222 is in one even though the SII text says something else)
    assert (p["impuestos"]["giro_sin_convenio"]["total_tgr"], by[333]["estado_convenio"], by[111]["estado_convenio"]) == (452_000, "sin_convenio", "con_convenio")
    assert (by[333]["total_con_recargos_tgr"], by[333]["tgr_leido_el"]) == (452_000, "2026-12-24") and "24-12-2026" in by[333]["total_nota"]
    assert p["impuestos"]["deuda_tgr"]["total_con_recargos"] == 452_000 and p["impuestos"]["deuda_tgr"]["giros_leidos"] == 1
    cal = p["calendario"]
    assert [(e["tipo"], e["paga"], e["monto"], e["atrasado"]) for e in cal["atrasados"]] == [("cuota_convenio_tgr", "empresa", 300_000, True)]
    assert [(e["tipo"], e["fecha"], e["cuota"]["id"]) for e in cal["eventos"]] == [("cuota_convenio_tgr", "2027-01-10", "i3")]
    assert cal["totales"]["sale_empresa_con_fecha"] == 300_000
    gone = build_panel(reads(giros=giros), TODAY)  # a removed agreement is not read: giro 111 has no Tesorería read, so «sin convenio» is NOT said as a fact for it
    assert gone["impuestos"]["convenios"] == [] and gone["impuestos"]["convenios_falta"] and gone["impuestos"]["giro_sin_convenio"]["folio"] == 333
    assert [g["folio"] for g in gone["impuestos"]["giros_sin_lectura"]] == [111, 222] and "sin lectura" in gone["impuestos"]["giros_sin_lectura"][0]["texto"]


def test_a_cession_carries_its_client_due_day_and_whether_the_client_paid() -> None:
    case = "77777777-aaaa-4aaa-8aaa-000000000007"
    f = ficha(case, "Empresa Ficticia", 1_000_000, [line("pedido", "Proveedor Ficticio", 400_000, paid_on=date(2026, 12, 3))], por_cobrar=1_190_000, facturado=1_190_000)
    cesion = {"id": "c1", "version": 4, "ceded_on": "2026-12-15", "factor_name": "Financiera Ficticia", "factor_rut": None, "amount_ceded": 1_190_000, "recibido_clp": 0,
              "descuento_clp": 0, "payouts": [], "documents": [{"id": "d9", "kind": "otro", "filename": "liquidacion.pdf", "content_type": "application/pdf", "subject_kind": "invoice_cession", "subject_id": "ces-9"}]}
    rows = {"rows": [factura(case, "Empresa Ficticia", 9003, 1_000_000, 0, cesion=cesion)], "anticipos_sin_factura": []}
    late = build_panel(reads(fichas=[f], facturas=rows, cession_facts={"c1": {"client_due_on": date(2026, 12, 20), "client_paid_on": None, "client_paid_by": None}}), TODAY)
    [fin] = late["financiamientos"]["items"]
    assert (fin["cesion_id"], fin["cesion_version"], fin["vence_cliente_a_factora"], fin["vence_aviso"], fin["atrasado"], fin["cliente_pago_a_la_factora"]) == (
        "c1", 4, "2026-12-20", None, True, None)
    assert fin["documents"] == [{"id": "d9", "kind": "otro", "filename": "liquidacion.pdf", "content_type": "application/pdf", "subject_kind": "invoice_cession", "subject_id": "ces-9"}]
    [e] = late["calendario"]["atrasados"]
    assert (e["tipo"], e["direccion"], e["fecha"], e["monto"], e["atrasado"], "paga" in e) == ("factoring_vence", "informativo", "2026-12-20", 1_190_000, True, False)
    assert late["calendario"]["totales"]["entra_con_fecha"] == 0 and late["calendario"]["totales"]["sale_con_fecha"] == 0  # informative: no cash moves
    paid = build_panel(reads(fichas=[f], facturas=rows, cession_facts={"c1": {"client_due_on": date(2026, 12, 20), "client_paid_on": date(2026, 12, 22), "client_paid_by": "Operadora Uno"}}), TODAY)
    [fin] = paid["financiamientos"]["items"]
    assert fin["cliente_pago_a_la_factora"] == {"fecha": "2026-12-22", "monto": 1_190_000, "anotado_por": "Operadora Uno"} and fin["atrasado"] is False
    assert paid["calendario"]["atrasados"] == [] and paid["calendario"]["eventos"] == []
    soon = build_panel(reads(fichas=[f], facturas=rows, cession_facts={"c1": {"client_due_on": date(2027, 1, 5), "client_paid_on": None, "client_paid_by": None}}), TODAY)
    assert [(e["tipo"], e["fecha"], e["cesion"]) for e in soon["calendario"]["eventos"]] == [("factoring_vence", "2027-01-05", {"id": "c1", "version": 4})]
    assert "nota" not in soon["calendario"]
    nodue = build_panel(reads(fichas=[f], facturas=rows), TODAY)  # no day typed: no event, and the calendar says how many are missing
    assert nodue["calendario"]["eventos"] == [] and "1 factura(s) cedida(s) sin día" in nodue["calendario"]["nota"]


def test_an_assumed_pay_day_places_an_order_and_its_shipment_on_the_calendar() -> None:
    move = {"date": "2026-12-30", "amount_clp": 317_000, "direction": "sale", "kind": "pedido_proveedor", "label": "Maker Ficticio · pedido a proveedor", "case_id": None,
            "estimated": False, "overdue": False, "order_id": "o9", "order_version": 3, "assumed_pay_on": "2026-12-30"}
    p = build_panel(reads(moves=[move, {**move, "date": "2026-12-01", "overdue": True, "order_id": "o8", "assumed_pay_on": None, "amount_clp": 90_000}]), TODAY)
    [e] = p["calendario"]["eventos"]
    assert (e["tipo"], e["paga"], e["fecha_supuesta"], e["pedido"]) == ("envio_proveedor", "sebastian", True, {"id": "o9", "version": 3})
    [late] = p["calendario"]["atrasados"]
    assert late["fecha_supuesta"] is False and late["pedido"]["id"] == "o8"
    assert p["calendario"]["aporte_sebastian"]["total_con_fecha"] == 407_000  # the overdue order is still his to pay

    a_id, b_id, supplier = "55555555-eeee-4eee-8eee-000000000005", "66666666-ffff-4fff-8fff-000000000006", "Maker Ficticio — pedido 2-26"
    a = ficha(a_id, "Cliente A Ficticio", 3_000_000, [line("pedido", supplier, 3_000_000, paid_on=date(2026, 12, 3), currency="USD"),
                                                      line("est_import", "Gastos de importación (estimado)", 640_000)], kind="mixto")
    b = ficha(b_id, "Cliente B Ficticio", 1_000_000, [line("pedido", supplier, 1_000_000, paid_on=date(2026, 12, 3), currency="USD")])
    orders = [{"id": "oa", "case_id": a_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("3000.00"), "amount_clp": 3_000_000},
              {"id": "ob", "case_id": b_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]
    none = build_panel(reads(fichas=[a, b], orders=orders, order_facts={"oa": {"version": 2, "assumed_pay_on": None}, "ob": {"version": 1, "assumed_pay_on": None}}), TODAY)
    assert sorted(x["tipo"] for x in none["calendario"]["sin_fecha"]) == ["importacion_envio", "iva_importacion"]
    assert none["calendario"]["aporte_sebastian"]["total_con_fecha"] == 0 and none["calendario"]["aporte_sebastian"]["total"] > 0
    assert [x["id"] for x in none["calendario"]["sin_fecha"][0]["pedidos"]] == ["oa", "ob"]
    facts = {"oa": {"version": 2, "assumed_pay_on": date(2027, 1, 10)}, "ob": {"version": 1, "assumed_pay_on": date(2027, 1, 15)}}
    dated = build_panel(reads(fichas=[a, b], orders=orders, order_facts=facts), TODAY)
    cal = dated["calendario"]
    assert cal["sin_fecha"] == []  # the latest day any order of the shipment carries: the import costs are paid after the goods
    assert sorted((e["tipo"], e["fecha"], e["fecha_supuesta"], e["paga"]) for e in cal["eventos"]) == [("importacion_envio", "2027-01-15", True, "sebastian"), ("iva_importacion", "2027-01-15", True, "sebastian")]
    assert cal["aporte_sebastian"]["total_con_fecha"] == cal["aporte_sebastian"]["total"] == 640_000 + round(4_000_000 * 0.19)
    assert [x["version"] for x in cal["eventos"][0]["pedidos"]] == [2, 1]


def test_the_freight_and_iva_of_a_shipment_that_is_only_a_flagged_estimate_are_not_payments_to_make() -> None:
    a_id, supplier = "55555555-eeee-4eee-8eee-000000000005", "Costo estimado de la cotización 000-26"
    a = ficha(a_id, "Cliente A Ficticio", 3_000_000, [line("pedido", supplier, 3_000_000, currency="USD"), line("est_import", "Gastos de importación (estimado)", 640_000)], kind="mixto")
    orders = [{"id": "oa", "case_id": a_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("3000.00"), "amount_clp": 3_000_000}]
    real = build_panel(reads(fichas=[a], orders=orders, order_facts={"oa": {"version": 1, "assumed_pay_on": None, "is_estimate": False}}), TODAY)["calendario"]
    assert sorted(x["tipo"] for x in real["sin_fecha"]) == ["importacion_envio", "iva_importacion"]  # a real unpaid order: its import costs ARE to pay
    flagged = build_panel(reads(fichas=[a], orders=orders, order_facts={"oa": {"version": 1, "assumed_pay_on": None, "is_estimate": True}}), TODAY)["calendario"]
    assert flagged["sin_fecha"] == [] and flagged["eventos"] == []
    assert "sin pedido real" in flagged["nota"]


def test_a_hand_set_import_estimate_beats_the_quotes_counts_once_and_real_documents_replace_it() -> None:
    a_id, b_id, supplier = "55555555-eeee-4eee-8eee-000000000005", "66666666-ffff-4fff-8fff-000000000006", "Maker Ficticio — pedido 2-26"
    pedido = lambda c, n: line("pedido", supplier, n, paid_on=date(2026, 12, 3), currency="USD")  # noqa: E731
    a = ficha(a_id, "Cliente A Ficticio", 3_000_000, [pedido(a_id, 3_000_000), line("est_import", "Gastos de importación (estimado)", 640_000)], kind="mixto")
    b = ficha(b_id, "Cliente B Ficticio", 1_000_000, [pedido(b_id, 1_000_000)])
    orders = [{"id": "oa", "case_id": a_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("3000.00"), "amount_clp": 3_000_000},
              {"id": "ob", "case_id": b_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]
    # both orders carry an estimate: the LATEST typed counts, once for the whole shipment (never 800.000 + 900.000)
    facts = {"oa": {"version": 2, "assumed_pay_on": None, "import_estimate_clp": 800_000, "import_estimate_at": datetime(2026, 12, 18, 9, 0), "import_estimate_by": "Operadora Uno"},
             "ob": {"version": 4, "assumed_pay_on": None, "import_estimate_clp": 900_000, "import_estimate_at": datetime(2026, 12, 20, 9, 0), "import_estimate_by": "Operadora Dos"}}
    p = build_panel(reads(fichas=[a, b], orders=orders, order_facts=facts), TODAY)
    parts = {v["cliente"]: v["costo"]["importacion_estimada_neto"] for v in p["ventas"]}
    assert parts == {"Cliente A Ficticio": 675_000, "Cliente B Ficticio": 225_000}  # 900.000 once, split 3:1 by dollars
    for v in p["ventas"]:
        [l] = [x for x in v["costo"]["lineas"] if x["concepto"] == "importacion_estimada"]
        assert l["estimado"] and "estimación anotada por Operadora Dos el 2026-12-20" in l["fuente"] and "640" not in l["fuente"]
    [e] = [e for e in p["calendario"]["sin_fecha"] if e["tipo"] == "importacion_envio"]
    assert (e["monto"], e["import_estimate_clp"], e["estimacion"]) == (900_000, 900_000, {"por": "Operadora Dos", "el": "2026-12-20"})
    assert e["pedidos"] == [{"id": "oa", "version": 2, "fecha_supuesta": None, "import_estimate_clp": 800_000, "import_estimate_at": "2026-12-18T09:00:00", "import_estimate_by_id": None},
                            {"id": "ob", "version": 4, "fecha_supuesta": None, "import_estimate_clp": 900_000, "import_estimate_at": "2026-12-20T09:00:00", "import_estimate_by_id": None}]
    assert p["socios"]["sebastian"]["capital_por_poner"]["clp"] == 900_000
    # cleared: back to the quote's own estimate
    none = {k: {**v, "import_estimate_clp": None} for k, v in facts.items()}
    back = build_panel(reads(fichas=[a, b], orders=orders, order_facts=none), TODAY)
    [e] = [e for e in back["calendario"]["sin_fecha"] if e["tipo"] == "importacion_envio"]
    assert (e["monto"], e["import_estimate_clp"], e["estimacion"]) == (640_000, None, None)
    # the real documents (DIN / freight) replace any estimate: no shipment left to estimate
    real = lambda c: ficha(c, "Cliente Ficticio", 1_000_000, [pedido(c, 1_000_000), line("din", "Aduana", 120_000), line("flete", "Flete", 80_000)], kind="real")  # noqa: E731
    done = build_panel(reads(fichas=[real(a_id), real(b_id)], orders=orders, order_facts=facts), TODAY)
    assert [e for e in done["calendario"]["sin_fecha"] if e["tipo"] == "importacion_envio"] == []
    assert all(x["concepto"] != "importacion_estimada" for v in done["ventas"] for x in v["costo"]["lineas"])


def test_a_sale_in_a_shipment_says_where_its_freight_estimate_comes_from_and_how_it_differs_from_the_old_ficha() -> None:
    a_id, b_id, supplier = "55555555-eeee-4eee-8eee-000000000005", "66666666-ffff-4fff-8fff-000000000006", "Maker Ficticio — pedido 2-26"
    pedido = lambda n: line("pedido", supplier, n, paid_on=date(2026, 12, 3), currency="USD")  # noqa: E731
    a = ficha(a_id, "Cliente A Ficticio", 3_000_000, [pedido(3_000_000), line("est_import", "Gastos de importación (estimado)", 640_000)], kind="mixto")
    b = ficha(b_id, "Cliente B Ficticio", 1_000_000, [pedido(1_000_000)])  # the old ficha counts NO freight for this one
    orders = [{"id": "oa", "case_id": a_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("3000.00"), "amount_clp": 3_000_000},
              {"id": "ob", "case_id": b_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]
    p = build_panel(reads(fichas=[a, b], orders=orders), TODAY)
    va, vb = (next(v for v in p["ventas"] if v["caso_id"] == c) for c in (a_id, b_id))
    assert "la más alta de las cotizaciones del envío" in va["ganancia"]["fuente"] and "Maker Ficticio" in va["ganancia"]["fuente"]
    # the old ficha: neto − its own cost − PPM; the new one takes a quarter / three quarters of ONE estimate
    assert va["ganancia"]["ficha_actual"]["neto"] == 3_000_000 - 3_640_000 - 3_750 and va["ganancia"]["ficha_actual"]["diferencia"] == 160_000
    assert vb["ganancia"]["ficha_actual"]["neto"] == 1_000_000 - 1_000_000 - 1_250 and vb["ganancia"]["ficha_actual"]["diferencia"] == -160_000
    assert "cotización de esta venta" in va["ganancia"]["ficha_actual"]["texto"] and "no contaba flete" in vb["ganancia"]["ficha_actual"]["texto"]
    assert "ficha_actual" not in half_paid_panel_sale()["ganancia"]  # no shipment: nothing differs, nothing to explain


def half_paid_panel_sale() -> dict[str, Any]:
    f, rows = half_paid_sale()
    return build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)["ventas"][0]


def test_what_is_from_before_the_accounts_start_is_its_own_group_with_its_state_and_what_marking_it_needs() -> None:
    open_id, done_id = "aaaaaaaa-1111-4111-8111-000000000001", "bbbbbbbb-2222-4222-8222-000000000002"
    pagado = lambda: [line("pedido", "Proveedor Ficticio", 400_000, paid_on=date(2026, 9, 20))]  # noqa: E731
    vieja = {**ficha(open_id, "Cliente Viejo Ficticio", 1_000_000, pagado(), por_cobrar=0, facturado=1_190_000, closed_on="2026-09-10"), "won_amount": {"case_version": 7, "oc_net": None, "quoted_net": 1_000_000}}
    repartida = {**ficha(done_id, "Cliente Repartido Ficticio", 500_000, pagado(), por_cobrar=0, facturado=595_000, closed_on="2026-09-12"), "distributed_on": "2026-10-20", "won_amount": {"case_version": 3, "oc_net": None, "quoted_net": 500_000}}
    nueva, rows_new = half_paid_sale()
    f_old = {**factura(open_id, "Cliente Viejo Ficticio", 8001, 1_000_000, 1_190_000, paid_on="2026-10-05"), "date": "2026-08-30"}
    f_done = {**factura(done_id, "Cliente Repartido Ficticio", 8002, 500_000, 595_000, paid_on="2026-10-05"), "date": "2026-10-15"}
    compra = lambda d, folio: {"id": f"c{folio}", "doc_type": 33, "supplier": "Proveedor Ficticio", "folio": folio, "date": d, "neto": 100_000, "iva": 19_000, "total": 119_000,  # noqa: E731
                               "classification": "mercaderia", "paid_by": None, "case": None, "documents": []}
    p = build_panel(reads(fichas=[vieja, repartida, nueva], facturas={"rows": [f_old, f_done, *rows_new], "anticipos_sin_factura": []},
                          compras=[compra("2026-08-02", 71), compra("2026-11-20", 72)]), TODAY)
    assert [v["cliente"] for v in p["ventas"]] == ["Instituto Ficticio"]  # the partners' figures see only the sale of the period
    a = p["anteriores"]
    assert [(v["cliente"], v["estado_reparto"], v["repartida_el"], v["caso_version"]) for v in a["ventas"]] == [
        ("Cliente Repartido Ficticio", "repartida", "2026-10-20", 3), ("Cliente Viejo Ficticio", "por_repartir", None, 7)]  # newest sale first
    viejo = next(v for v in a["ventas"] if v["cliente"] == "Cliente Viejo Ficticio")
    assert (viejo["estado_reparto"], viejo["repartida_el"], viejo["caso_version"], viejo["cobrado_total_con_iva"], viejo["por_cobrar_con_iva"]) == ("por_repartir", None, 7, 1_190_000, 0)
    assert viejo["ganancia"]["neto"] == 1_000_000 - 400_000 - 1_250 and "partes_del_cobro" in viejo
    assert [x["folio"] for x in a["facturas_venta"]] == [8001] and [x["folio"] for x in a["facturas_compra"]] == [71]  # older than the listed window (Oct-Nov are in `facturas`)
    assert [x["folio"] for x in p["facturas"]["ventas"] if x["folio"] in (8001, 8002)] == [8002] and [x["folio"] for x in p["facturas"]["compras"]] == [72]
    assert a["facturas_venta"][0]["caso_id"] == open_id and a["facturas_venta"][0]["cliente_corto"] == "Cliente Viejo Ficticio" and a["facturas_venta"][0]["razon_social"] == "CLIENTE VIEJO FICTICIO"
    assert p["socios"]["tatiana"]["mitad_cobrada"]["clp"] == build_panel(reads(fichas=[nueva], facturas={"rows": rows_new, "anticipos_sin_factura": []}), TODAY)["socios"]["tatiana"]["mitad_cobrada"]["clp"]


def test_every_invoice_cession_and_order_names_its_sale_short_and_by_the_legal_name_and_carries_the_sale_id() -> None:
    case = "11111111-aaaa-4aaa-8aaa-000000000001"
    f = ficha(case, "Instituto Ficticio", 2_000_000, [line("pedido", "Proveedor Ficticio", 1_000_000, paid_on=date(2026, 12, 3))], por_cobrar=0, facturado=2_380_000)
    ces = {"id": "ces1", "version": 1, "ceded_on": "2026-12-06", "factor_name": "Financiera Ficticia", "factor_rut": "1-9", "amount_ceded": 2_380_000, "recibido_clp": 2_200_000,
           "retenido_clp": 0, "descuento_clp": 180_000, "estado": "liquidada", "payouts": [], "documents": []}
    r = {**factura(case, "Instituto Ficticio", 9001, 2_000_000, 0, cesion=ces), "client": "INSTITUTO FICTICIO SPA"}
    order = {"id": "o1", "case_id": case, "supplier_name": "Proveedor Ficticio", "currency": "CLP", "amount_original": Decimal("1000000"), "amount_clp": 1_000_000}
    p = build_panel(reads(fichas=[f], facturas={"rows": [r], "anticipos_sin_factura": []}, orders=[order],
                          pedidos_rows=[order_row("o1", case, "Proveedor Ficticio", currency="CLP", original="1000000", clp=1_000_000)]), TODAY)
    [inv] = p["facturas"]["ventas"]
    assert (inv["caso_id"], inv["cliente_corto"], inv["razon_social"]) == (case, "Instituto Ficticio", "INSTITUTO FICTICIO SPA")
    [fin] = p["financiamientos"]["items"]
    assert (fin["cliente_corto"], fin["razon_social"]) == ("Instituto Ficticio", "INSTITUTO FICTICIO SPA")
    assert (p["ventas"][0]["cliente_corto"], p["ventas"][0]["razon_social"]) == ("Instituto Ficticio", "INSTITUTO FICTICIO SPA")
    [ped] = p["pedidos"]["items"]
    assert (ped["cliente_corto"], ped["razon_social"]) == ("Instituto Ficticio", "INSTITUTO FICTICIO SPA")


def test_a_bank_reference_typed_inside_a_note_comes_out_apart_and_sebastians_money_in_a_company_expense_is_an_alert() -> None:
    nota = "BCh Cuenta Vista a Santander, 23-dic, $1.250.000, comentario «50% OC». ID TEF_IPE0000000000000000000001. Archivo origenlab-sii/2026-12-24/banco_ficticio.json"
    t = {**traspaso("t1", "te_volvio", 1_250_000), "notes": nota}
    p = build_panel(reads(transfers=[t, traspaso("t2", "entrega", 100_000)],
                          alertas_mi_plata=[{"kind": "seba_en_gasto_empresa", "allocation_id": "a1", "transfer_id": "t2", "amount_clp": 40_000, "expense_id": "e1", "label": "Software ficticio"},
                                            {"kind": "seba_pago_gasto_empresa", "expense_id": "e2", "amount_clp": 15_000, "label": "Dominio ficticio"}]), TODAY)
    [con, sin] = p["movimientos"]["socios"]
    assert con["referencia_banco"] == {"id": "TEF_IPE0000000000000000000001", "archivo": "origenlab-sii/2026-12-24/banco_ficticio.json"}
    assert con["notas_sin_referencia"] == "BCh Cuenta Vista a Santander, 23-dic, $1.250.000, comentario «50% OC»." and con["notas"] == nota  # `notas` is untouched
    assert sin["referencia_banco"] is None and sin["notas_sin_referencia"] is None
    assert [(a["tipo"], a["monto"], a["texto"], a["gasto_id"]) for a in p["movimientos"]["alertas"]] == [("seba_en_gasto_empresa", 40_000, "Software ficticio", "e1"), ("seba_pago_gasto_empresa", 15_000, "Dominio ficticio", "e2")]
    assert build_panel(reads(), TODAY)["movimientos"]["alertas"] == []


def test_the_split_of_any_payment_is_exact_before_it_is_saved_and_says_when_it_passes_what_is_left() -> None:
    f, rows = half_paid_sale()  # sale 2.380.000 con IVA, 1.190.000 collected, profit 997.500
    p = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)
    r = reparto_de_cobro(p, f["case_id"], 595_000)  # a quarter of the sale
    assert r["partes"] == {"tatiana": 124_688, "sebastian": 124_688, "impuestos": 95_000 + 625, "capital": 595_000 - 2 * 124_688 - 95_625}  # PPM 2.500 + IVA 380.000, a quarter each
    assert (r["falta_cobrar_antes"], r["falta_cobrar_despues"], r["pasa_de_lo_que_falta"]) == (1_190_000, 595_000, False)
    assert reparto_de_cobro(p, f["case_id"], 1_190_000)["partes"]["tatiana"] == 249_375  # all that is left: the rest of her half
    assert reparto_de_cobro(p, f["case_id"], 2_000_000)["pasa_de_lo_que_falta"] is True
    assert reparto_de_cobro(p, "00000000-0000-4000-8000-0000000000ff", 1_000) is None
    nocost = ficha("22222222-bbbb-4bbb-8bbb-000000000002", "Laboratorio Ficticio", 1_000_000, [], kind="sin_costo")
    sin = reparto_de_cobro(build_panel(reads(fichas=[nocost]), TODAY), nocost["case_id"], 100_000)
    assert sin["partes"] is None and "sin dato" in sin["texto"]  # a sale with no cost has no split: the screen says «sin dato»


def test_a_company_expense_says_its_withholding_and_whether_it_has_no_iva() -> None:
    honorarios = {**gasto(100_000), "retencion_clp": 15_250, "sin_iva": True}
    p = build_panel(reads(expenses=[honorarios, gasto(50_000)]), TODAY)
    [a, b] = p["socios"]["gastos_empresa"]["items"]
    assert (a["retencion_clp"], a["sin_iva"], b["retencion_clp"], b["sin_iva"]) == (15_250, True, None, False)


def test_every_row_that_can_have_files_carries_them() -> None:
    case = "88888888-aaaa-4aaa-8aaa-000000000008"
    f = ficha(case, "Instituto Ficticio", 2_000_000, [line("pedido", "Proveedor Ficticio", 1_000_000, paid_on=date(2026, 12, 3))], por_cobrar=1_190_000, facturado=2_380_000)
    d = lambda i, name, kind="comprobante": {"id": i, "kind": kind, "filename": name, "content_type": "application/pdf", "byte_size": 99, "attached_by": "Operadora Uno",  # noqa: E731
                                        "subject_kind": "row_of_" + i, "subject_id": "id-" + i}
    row = {**factura(case, "Instituto Ficticio", 9001, 2_000_000, 1_190_000), "documents": [d("f1", "factura.pdf", "factura")]}
    oc = lambda i, kind, other="x": {"id": i, "case_id": other if other != "x" else case, "kind": kind, "document_number": "N-1", "original_filename": f"{i}.pdf",  # noqa: E731
                                     "content_type": "application/pdf", "attached_at": "2026-12-03 10:00:00+00"}
    orders = [{"id": "so1", "case_id": case, "supplier_name": "Proveedor Ficticio", "currency": "CLP", "amount_original": Decimal("1190000"), "ordered_on": date(2026, 12, 2), "paid_on": None},
              {"id": "so2", "case_id": "99999999-0000-4000-8000-000000000001", "supplier_name": "Otro Ficticio", "currency": "USD", "amount_original": Decimal("10.50"), "ordered_on": date(2026, 12, 1), "paid_on": None}]
    p = build_panel(reads(fichas=[f], orders=orders, facturas={"rows": [row], "anticipos_sin_factura": []}, expenses=[gasto(96_000)],
                          transfers=[traspaso("t1", "retiro", 100_000)], giros=[giro(555, date(2026, 12, 1))],
                          compras=[{"id": "pd-1", "doc_type": 33, "supplier": "Proveedor Ficticio", "folio": 4001, "date": "2026-12-06", "neto": 100, "iva": 19, "total": 119,
                                    "classification": "mercaderia", "paid_by": None, "case": None, "documents": [d("c1", "compra.pdf", "factura")]}],
                          ledger={"items": [ledger_item("2026-12-05", 0, 96_000, -96_000, {"kind": "expense", "id": "e1"}), ledger_item("2026-12-06", 0, 5, -96_005)], "saldo": -96_005},
                          docs={("expense", "e1"): [d("x1", "boleta.pdf", "boleta")], ("tax_giro", "g555"): [d("gg", "giro.pdf", "otro")], ("supplier_order", "so1"): [d("p1", "din.pdf", "aduana")]},
                          oc_docs=[oc("o1", "purchase_order"), oc("o2", "supplier_order"), oc("o3", "purchase_order", other="99999999-0000-4000-8000-000000000000")]), TODAY)
    own = lambda i: {"subject_kind": "row_of_" + i, "subject_id": "id-" + i}  # noqa: E731  # each file carries the row it hangs on, so the viewer asks for it with that pair
    shown = lambda x: [{"id": "f1", "kind": "factura", "filename": "factura.pdf", "content_type": "application/pdf", **own("f1")}] if x else []  # noqa: E731
    assert p["facturas"]["ventas"][0]["documents"] == shown(True) and p["ventas"][0]["facturas"][0]["documents"] == shown(True)
    assert p["facturas"]["compras"][0]["documents"] == [{"id": "c1", "kind": "factura", "filename": "compra.pdf", "content_type": "application/pdf", **own("c1")}]
    assert p["movimientos"]["socios"][0]["documents"] == [{"id": "t1-d0", "kind": None, "filename": None, "content_type": None, "subject_kind": None, "subject_id": None}]  # the fixture's bare transfer file
    assert [x["documents"] for x in p["movimientos"]["caja"]] == [[{"id": "x1", "kind": "boleta", "filename": "boleta.pdf", "content_type": "application/pdf", **own("x1")}], []]
    assert p["socios"]["gastos_empresa"]["items"][0]["documents"][0]["id"] == "x1"
    assert p["impuestos"]["giros"][0]["documents"][0]["filename"] == "giro.pdf"
    # «Otros papeles»: the supplier orders of the sales shown (an order of a sale not shown, with no file, is left out), each with its papers
    assert [(x["id"], x["proveedor"], x["cliente"], x["moneda"], x["documents"][0]["kind"]) for x in p["facturas"]["pedidos"]] == [("so1", "Proveedor Ficticio", "Instituto Ficticio", "CLP", "aduana")]
    # every row a save or a file attaches to carries its own id (and version): no save needs a second read to find it
    assert p["impuestos"]["giros"][0]["id"] == "g555" and p["facturas"]["compras"][0]["id"] == "pd-1"
    assert (p["facturas"]["ventas"][0]["id"], p["ventas"][0]["facturas"][0]["id"]) == ("inv-9001", "inv-9001")
    assert [x["sujeto"] for x in p["movimientos"]["caja"]] == [{"tipo": "expense", "id": "e1"}, None]
    assert [(x["id"], x["tipo"], x["caso"], x["cliente"], x["numero"], x["archivo"], x["fecha"]) for x in p["facturas"]["ocs"]] == [
        ("o1", "cliente", case, "Instituto Ficticio", "N-1", "o1.pdf", "2026-12-03"), ("o2", "proveedor", case, "Instituto Ficticio", "N-1", "o2.pdf", "2026-12-03")]  # a case not on the screen has none


def test_a_sale_and_a_transfer_carry_what_their_saves_need() -> None:
    case = "77777777-aaaa-4aaa-8aaa-000000000007"
    f = ficha(case, "Instituto Ficticio", 2_000_000, [line("pedido", "Proveedor Ficticio", 1_000_000, paid_on=date(2026, 12, 3))], por_cobrar=1_190_000, facturado=2_380_000)
    f["won_amount"] = {"quoted_net": 1_900_000, "oc_net": 2_000_000, "case_version": 7}
    f["advance_received"] = {"on": "2026-12-02", "clp": 500_000}
    f["distributed_on"] = "2026-12-20"
    t = {**traspaso("t1", "entrega", 100_000, "por_confirmar"), "version": 3, "registered_by": {"id": "op-1", "name": "Persona Uno"}, "updated_by_id": "op-2"}
    row = {**factura(case, "Instituto Ficticio", 9001, 2_000_000, 1_190_000), "version": 4}
    p = build_panel(reads(fichas=[f], facturas={"rows": [row], "anticipos_sin_factura": []}, transfers=[t],
                          iva_rows=[{"period": "2026-11", "due_on": "2026-12-21", "status": "pagado", "to_pay": 0, "vat_debit": 1, "vat_credit": 1, "carried_credit": 0,
                                     "recorded": {"source": "f29", "version": 6, "ppm_rate": "0.00125", "ppm_amount": 0, "f29_total": 0, "paid_amount": 0}}]), TODAY)
    v = p["ventas"][0]
    assert (v["caso_version"], v["anticipo"], v["repartida_el"]) == (7, {"on": "2026-12-02", "clp": 500_000}, "2026-12-20")
    assert v["monto_oc"] == {"neto": 2_000_000, "motivo": "", "antes": 1_900_000}
    assert v["facturas"][0]["version"] == 4 and p["facturas"]["ventas"][0]["version"] == 4
    s = p["movimientos"]["socios"][0]
    assert (s["version"], s["registrada_por"], s["editada_por_id"]) == (3, {"id": "op-1", "name": "Persona Uno"}, "op-2")
    assert p["impuestos"]["periodos_f29"][0]["version"] == 6


def test_a_sale_without_the_case_facts_says_nothing_instead_of_inventing_them() -> None:
    f, rows = half_paid_sale()
    v = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)["ventas"][0]
    assert (v["caso_version"], v["anticipo"], v["repartida_el"], v["monto_oc"]) == (None, None, None, None) and "envio" not in v["costo"]


def test_a_sale_with_no_cost_stays_out_of_the_headline_and_is_named_with_what_it_leaves_out() -> None:
    f, rows = half_paid_sale()
    nocost = ficha("22222222-bbbb-4bbb-8bbb-000000000002", "Laboratorio Ficticio", 1_000_000, [], kind="sin_costo")
    p = build_panel(reads(fichas=[f, nocost], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)
    for who in ("tatiana", "sebastian"):
        falta = p["socios"][who]["falta"]
        assert falta["texto"] == "no incluye la venta Laboratorio Ficticio: falta su costo"
        assert (falta["venta_neto"], falta["cobrado_con_iva"]) == (1_000_000, 0) and [v["cliente"] for v in falta["ventas"]] == ["Laboratorio Ficticio"]
        assert falta["ventas"][0]["caso_id"] == "22222222-bbbb-4bbb-8bbb-000000000002"
    assert p["socios"]["tatiana"]["mitad_cobrada"]["clp"] == build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)["socios"]["tatiana"]["mitad_cobrada"]["clp"]
    assert build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)["socios"]["tatiana"]["falta"] is None


# ── route ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

class _Port(IdentityPort):
    def resolve(self, headers: dict[str, str]) -> OperatorIdentity:
        if "x-test-operator" not in headers:
            raise IdentityRefused("no identity")
        return OperatorIdentity(operator_id="00000000-0000-4000-8000-000000000001", email_norm="viewer@example.invalid", display_name="Viewer",
                                role="viewer", status="active")


def test_the_panel_route_needs_a_signed_in_operator_and_serves_the_snapshot_shape(monkeypatch: pytest.MonkeyPatch) -> None:
    import origenlab_api.v2.finance.routes as routes

    monkeypatch.setattr(routes, "read_panel", lambda repo: build_panel({}, TODAY))
    app = FastAPI()
    app.include_router(finance_read_router)
    app.state.v2_identity = _Port()
    app.dependency_overrides[get_finance_read_repository] = lambda: SimpleNamespace()
    client = TestClient(app)
    assert client.get("/v2/workspace/finance/panel").status_code == 401
    ok = client.get("/v2/workspace/finance/panel", headers={"x-test-operator": "1"})
    assert ok.status_code == 200
    assert list(ok.json()) == ["meta", "socios", "reparto", "ventas", "financiamientos", "movimientos", "facturas", "impuestos", "pedidos", "salidas", "calendario", "pendientes", "pagables", "anteriores"]
    assert client.post("/v2/workspace/finance/panel", headers={"x-test-operator": "1"}).status_code == 405


def test_the_payment_split_route_needs_an_operator_a_uuid_and_a_positive_amount(monkeypatch: pytest.MonkeyPatch) -> None:
    import origenlab_api.v2.finance.routes as routes

    f, rows = half_paid_sale()
    panel = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)
    monkeypatch.setattr(routes, "read_reparto_de_cobro", lambda repo, case, monto: reparto_de_cobro(panel, case, monto))
    app = FastAPI()
    app.include_router(finance_read_router)
    app.state.v2_identity = _Port()
    app.dependency_overrides[get_finance_read_repository] = lambda: SimpleNamespace()
    client, h, case = TestClient(app), {"x-test-operator": "1"}, f["case_id"]
    assert client.get(f"/v2/workspace/finance/venta/{case}/reparto?monto=595000").status_code == 401
    ok = client.get(f"/v2/workspace/finance/venta/{case}/reparto?monto=595000", headers=h)
    assert ok.status_code == 200 and ok.json()["partes"]["tatiana"] == 124_688
    assert client.get(f"/v2/workspace/finance/venta/{case}/reparto", headers=h).status_code == 422
    assert client.get(f"/v2/workspace/finance/venta/{case}/reparto?monto=0", headers=h).status_code == 422
    assert client.get("/v2/workspace/finance/venta/no-es-uuid/reparto?monto=1", headers=h).status_code in (404, 422)
    assert client.get("/v2/workspace/finance/venta/00000000-0000-4000-8000-0000000000ff/reparto?monto=1", headers=h).status_code == 404


@needs_db
def test_the_loader_reads_an_empty_database_without_error(db) -> None:
    """Every statement `read_panel` batches is valid SQL on the real schema, and nothing in an empty database breaks the snapshot."""
    from origenlab_api.v2.finance.panel import read_panel
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    p = read_panel(FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY))
    assert list(p) == ["meta", "socios", "reparto", "ventas", "financiamientos", "movimientos", "facturas", "impuestos", "pedidos", "salidas", "calendario", "pendientes", "pagables", "anteriores"]
    assert p["ventas"] == [] and p["socios"]["tatiana"]["queda_hoy"]["clp"] == 0 and p["calendario"]["eventos"] == []


# ── supplier orders: «Pedidos a proveedor» and «Hay que pagar ahora» ─────────────────────────────────────────────────────────────────

def order_row(oid: str, case: str | None, supplier: str, *, currency: str = "USD", original: str = "1000.00", clp: int | None = 1_000_000, paid_on: date | None = None,
              paid_clp: int = 0, held: int = 0, notes: str | None = "pedido ficticio 1", quote: str | None = None) -> dict[str, Any]:
    return {"order_id": oid, "version": 3, "supplier_name": supplier, "ordered_on": date(2026, 12, 10), "paid_on": paid_on, "currency": currency,
            "amount_original": float(original), "amount_clp": clp, "owed_original": float(original) * (1 - (paid_clp / clp if clp else 0)),
            "owed_clp": (clp - paid_clp) if clp else None, "paid_clp": paid_clp, "expected_arrival_on": date(2027, 1, 20), "received_on": None, "notes": notes,
            "paid_by": None, "said_on": None, "case_id": case, "quote_id": quote, "title": "Venta ficticia", "org_name": "Cliente Ficticio", "has_pdf": True, "held_clp": held}


def shipment_of_two() -> tuple[dict[str, Any], dict[str, Any], str, list[dict[str, Any]]]:
    a_id, b_id, supplier = "aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b", "Maker Ficticio — pedido 7-26"
    a = ficha(a_id, "Cliente A Ficticio", 3_000_000, [line("pedido", supplier, 3_000_000, currency="USD"), line("est_import", "Gastos de importación (estimado)", 640_000)],
              kind="mixto", por_cobrar=1_190_000, facturado=3_570_000)
    b = ficha(b_id, "Cliente B Ficticio", 1_000_000, [line("pedido", supplier, 1_000_000, currency="USD")])
    orders = [{"id": "oa", "case_id": a_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("3000.00"), "amount_clp": 3_000_000},
              {"id": "ob", "case_id": b_id, "supplier_name": supplier, "currency": "USD", "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]
    return a, b, supplier, orders


def test_an_order_row_carries_currency_pesos_dollar_shipment_and_the_sales_it_serves() -> None:
    a, b, supplier, orders = shipment_of_two()
    rows = [order_row("oa", a["case_id"], supplier, original="3000.00", clp=3_000_000, held=500_000), order_row("ob", b["case_id"], supplier, original="1000.00", clp=1_000_000)]
    facts = {"oa": {"version": 3, "assumed_pay_on": date(2027, 1, 25)}, "ob": {"version": 3, "assumed_pay_on": None}}
    p = build_panel(reads(fichas=[a, b], orders=orders, order_facts=facts, pedidos_rows=rows), TODAY)
    [oa, ob] = sorted(p["pedidos"]["items"], key=lambda i: i["id"])
    assert (oa["moneda"], oa["monto_original"], oa["monto_clp"], oa["dolar"]) == ("USD", 3000.0, 3_000_000, {"tasa": 1000.0, "estimado": True})
    assert (oa["pedido_el"], oa["esperado_el"], oa["fecha_supuesta"], oa["pagado_el"], oa["ya_transfirio_clp"]) == ("2026-12-10", "2027-01-20", "2027-01-25", None, 500_000)
    assert oa["debe_clp"] == 3_000_000 and oa["referencia"] == "pedido ficticio 1"
    # one estimate for the whole shipment (never counted on each order), and every sale of the shipment is listed with what it brings back
    assert oa["envio"]["estimacion_neto"] == ob["envio"]["estimacion_neto"] == 640_000 and oa["envio"]["ventas"] == 2 and "cotizaciones" in oa["envio"]["origen"]
    assert (oa["envio"]["tu_parte_neto"], ob["envio"]["tu_parte_neto"]) == (480_000, 160_000)
    assert [(v["cliente"], v["vendido_con_iva"], v["cobrado_con_iva"], v["por_cobrar_con_iva"]) for v in oa["ventas"]] == \
        [("Cliente A Ficticio", 3_570_000, 0, 1_190_000), ("Cliente B Ficticio", 1_190_000, 0, 1_190_000)]
    assert not oa["sin_venta"] and oa["documents"] == [] and oa["pagos"] == []


def test_a_paid_order_shows_who_paid_it_and_its_payments_and_one_with_no_pesos_has_no_debt() -> None:
    row = order_row("op", None, "Proveedor Suelto Ficticio", currency="CLP", original="500000", clp=500_000, paid_on=date(2026, 12, 12), paid_clp=500_000)
    nopesos = order_row("on", None, "Maker Ficticio — sin pesos", clp=None)
    gasto_row = {"kind": "caso", "refs": {"supplier_order_id": "op"}, "paid_by": "sebastian",
                 "payments": [{"payment_group": "grp1", "paid_on": "2026-12-12", "amount_clp": 500_000, "paid_by": "sebastian", "document_id": "d9"}]}
    p = build_panel(reads(pedidos_rows=[row, nopesos], gastos={"period": None, "rows": [gasto_row], "reviews": [], "totals": None}), TODAY)
    paid = next(i for i in p["pedidos"]["items"] if i["id"] == "op")
    assert (paid["pagado_el"], paid["pagado_por"], paid["pagado_clp"], paid["debe_clp"], paid["dolar"], paid["sin_venta"]) == ("2026-12-12", "sebastian", 500_000, 0, None, True)
    assert paid["pagado_el_dicho"] is None  # the day derived from the payments is not the day a person typed on the order
    assert paid["pagos"] == [{"grupo": "grp1", "fecha": "2026-12-12", "monto": 500_000, "pagado_por": "sebastian", "documento": "d9"}]
    empty = next(i for i in p["pedidos"]["items"] if i["id"] == "on")
    assert empty["monto_clp"] is None and empty["debe_clp"] is None and empty["dolar"] is None  # never 0 or NaN
    assert p["pedidos"]["por_pagar"]["transferir"] == [] and p["salidas"]["rows"] == [gasto_row]


def test_hay_que_pagar_ahora_groups_the_unpaid_orders_with_the_payee_details() -> None:
    rows = [order_row("o1", "cccccccc-0000-4000-8000-00000000000c", "Maker Ficticio", original="800.00", clp=800_000, paid_clp=300_000),
            order_row("o2", None, "Otro Proveedor Ficticio", currency="CLP", original="120000", clp=120_000, paid_on=date(2026, 12, 11), paid_clp=120_000)]
    payees = {"maker ficticio": {"id": "py1", "details": "Cuenta ficticia 000-1", "version": 2}, "nosotros": {"id": "py2", "details": "Nuestra cuenta ficticia", "version": 1}}
    d = build_panel(reads(pedidos_rows=rows, payees=payees), TODAY)["pedidos"]["por_pagar"]
    [item] = d["transferir"]
    assert (item["supplier"], item["amount_clp"], d["total"]) == ("Maker Ficticio", 500_000, 500_000)  # what is still owed: the paid part is not asked again
    assert item["payee"] == payees["maker ficticio"] and d["nosotros"] == payees["nosotros"]
    assert item["parts"][0]["order_id"] == "o1" and item["parts"][0]["currency"] == "USD" and item["parts"][0]["amount_original"] == pytest.approx(500.0)


# ── factoring, the whole cycle: what is held back, each deposit, the client's payments, the retention on the calendar ──────────────────

def financed_sale(*, payouts: list[dict[str, Any]], retenido: int, estado: str, payments: list[dict[str, Any]] | None = None, alertas: list[str] | None = None):
    case = "88888888-aaaa-4aaa-8aaa-000000000008"
    f = ficha(case, "Empresa Ficticia", 1_000_000, [line("pedido", "Proveedor Ficticio", 400_000, paid_on=date(2026, 12, 3))], por_cobrar=retenido, facturado=1_190_000)
    cesion = {"id": "c1", "version": 2, "ceded_on": "2026-12-15", "factor_name": "Financiera Ficticia", "factor_rut": None, "amount_ceded": 1_190_000,
              "recibido_clp": sum(p["amount_clp"] for p in payouts), "retenido_clp": retenido, "descuento_clp": 0, "estado": estado, "payouts": payouts}
    row = {**factura(case, "Empresa Ficticia", 9004, 1_000_000, 0, cesion=cesion), "payments": payments or [], "alertas": alertas or [], "version": 5}
    return f, {"rows": [row], "anticipos_sin_factura": []}


def test_a_financed_invoice_carries_each_deposit_what_is_held_back_and_the_clients_payments() -> None:
    payouts = [{"id": "p1", "kind": "payout", "paid_on": "2026-12-16", "amount_clp": 900_000, "retained_clp": 200_000, "document_id": "d1"}]
    f, rows = financed_sale(payouts=payouts, retenido=200_000, estado="con_retencion", alertas=["pagos_de_cliente_no_cuentan"],
                            payments=[{"id": "pay1", "paid_on": "2026-12-18", "amount_clp": 50_000, "posible_liquidacion": False}])
    p = build_panel(reads(fichas=[f], facturas=rows), TODAY)
    [fin] = p["financiamientos"]["items"]
    assert (fin["estado"], fin["retenido"], fin["falta_liquidacion"], fin["factura_id"], fin["alertas"]) == ("con_retencion", 200_000, False, "inv-9004", ["pagos_de_cliente_no_cuentan"])
    assert fin["liquidaciones"] == [{"id": "p1", "tipo": "liquidacion", "fecha": "2026-12-16", "monto": 900_000, "retenido": 200_000, "documento": "d1"}]
    assert p["financiamientos"]["totales"]["retenido"] == 200_000 and p["financiamientos"]["totales"]["sin_liquidar"] == {"n": 0, "total_con_iva": 0}
    [inv] = p["facturas"]["ventas"]
    assert inv["cesion_id"] == "c1" and inv["pagos"] == [{"id": "pay1", "fecha": "2026-12-18", "monto": 50_000, "posible_liquidacion": False}]
    none = build_panel(reads(fichas=[f], facturas=financed_sale(payouts=[], retenido=0, estado="cedida_sin_liquidar", alertas=["falta_liquidacion"])[1]), TODAY)
    [fin] = none["financiamientos"]["items"]
    assert fin["falta_liquidacion"] and fin["liquidaciones"] == [] and none["financiamientos"]["totales"]["sin_liquidar"] == {"n": 1, "total_con_iva": 1_190_000}


def test_a_retention_still_held_is_an_incoming_event_on_the_day_the_client_is_due_to_pay_else_undated() -> None:
    payouts = [{"id": "p1", "kind": "payout", "paid_on": "2026-12-16", "amount_clp": 900_000, "retained_clp": 200_000, "document_id": None}]
    f, rows = financed_sale(payouts=payouts, retenido=200_000, estado="con_retencion")
    dued = build_panel(reads(fichas=[f], facturas=rows, cession_facts={"c1": {"client_due_on": date(2027, 1, 10), "client_paid_on": None, "client_paid_by": None}}), TODAY)
    [e] = [e for e in dued["calendario"]["eventos"] if e["tipo"] == "retencion_por_liberar"]
    assert (e["fecha"], e["direccion"], e["monto"], e["fecha_supuesta"], e["cesion"], "paga" in e) == ("2027-01-10", "entra", 200_000, True, {"id": "c1", "version": 2}, False)
    assert dued["calendario"]["totales"]["entra_con_fecha"] == 200_000  # money coming into the company
    late = build_panel(reads(fichas=[f], facturas=rows, cession_facts={"c1": {"client_due_on": date(2026, 12, 20), "client_paid_on": None, "client_paid_by": None}}), TODAY)
    assert [e["tipo"] for e in late["calendario"]["atrasados"] if e["tipo"] == "retencion_por_liberar"] == ["retencion_por_liberar"]
    undated = build_panel(reads(fichas=[f], facturas=rows), TODAY)
    [e] = [e for e in undated["calendario"]["sin_fecha"] if e["tipo"] == "retencion_por_liberar"]
    assert e["fecha"] is None and e["monto"] == 200_000 and "anota el día" in e["falta"]
    paid = build_panel(reads(fichas=[f], facturas=rows, cession_facts={"c1": {"client_due_on": date(2027, 1, 10), "client_paid_on": date(2026, 12, 22), "client_paid_by": "Operadora Uno"}}), TODAY)
    [e] = [e for e in paid["calendario"]["sin_fecha"] if e["tipo"] == "retencion_por_liberar"]
    assert e["fecha"] is None and "ya pagó a la financiera" in e["falta"]
    released = build_panel(reads(fichas=[f], facturas=financed_sale(payouts=payouts, retenido=0, estado="liquidada")[1]), TODAY)
    assert not [e for e in released["calendario"]["eventos"] + released["calendario"]["sin_fecha"] if e["tipo"] == "retencion_por_liberar"]


# ── an estimated cost is in the profit (≈) but is never a payment to make ──────────────────────────────────────────────────────────────

def test_an_estimated_order_counts_in_the_profit_but_is_not_a_payment_to_make() -> None:
    case = "99999999-aaaa-4aaa-8aaa-000000000009"
    f = ficha(case, "Cliente Ficticio", 2_000_000, [line("pedido", "Maker Ficticio", 1_000_000, currency="USD")], por_cobrar=2_380_000, facturado=2_380_000)
    est = order_row("oe", case, "Maker Ficticio", original="1000.00", clp=1_000_000)
    real = order_row("or", case, "Otro Maker Ficticio", original="500.00", clp=500_000)
    salidas = {"period": None, "reviews": [], "totals": None, "rows": [
        {"kind": "caso", "estado": "estimado", "refs": {"supplier_order_id": "oe"}, "payments": []},
        {"kind": "caso", "estado": "sin_fecha_de_pago", "refs": {"supplier_order_id": "or"}, "payments": []}]}
    move = lambda oid: {"date": "2027-01-05", "amount_clp": 1_000_000, "direction": "sale", "kind": "pedido_proveedor", "label": "Pedido ficticio", "case_id": case,  # noqa: E731
                        "estimated": False, "overdue": False, "order_id": oid, "order_version": 3}
    quote = {"date": "2027-01-06", "amount_clp": 700_000, "direction": "sale", "kind": "costo_estimado", "label": "Costo de la cotización", "case_id": case, "estimated": True, "overdue": False}
    p = build_panel(reads(fichas=[f], pedidos_rows=[est, real], gastos=salidas, moves=[move("oe"), move("or"), quote]), TODAY)
    by = {i["id"]: i for i in p["pedidos"]["items"]}
    assert (by["oe"]["estimado"], by["or"]["estimado"]) == (True, False)
    assert [i["id"] for i in p["pedidos"]["por_pagar"]["transferir"]] == ["or"] and p["pedidos"]["por_pagar"]["total"] == 500_000
    assert [(e["tipo"], e["pedido"]["id"]) for e in p["calendario"]["eventos"]] == [("envio_proveedor", "or")]
    assert p["calendario"]["aporte_sebastian"]["total"] == 1_000_000 and "2 costo(s) estimado(s)" in p["calendario"]["nota"]
    [v] = p["ventas"]
    assert v["ganancia"]["estimado"] and v["costo"]["neto"] == 1_000_000  # the estimate still counts, flagged «≈»


def test_one_list_of_what_can_be_paid_feeds_the_block_and_the_registrar_and_names_the_imports_with_no_day() -> None:
    case = "99999999-aaaa-4aaa-8aaa-000000000009"
    f = ficha(case, "Cliente Ficticio", 2_000_000, [line("pedido", "Maker Ficticio — pedido 3-26", 1_000_000, currency="USD"), line("est_import", "Gastos de importación (estimado)", 640_000)],
              kind="mixto", por_cobrar=2_380_000, facturado=2_380_000)
    real = order_row("or", case, "Maker Ficticio — pedido 3-26", original="1000.00", clp=1_000_000)
    row = lambda id_, refs, **kw: {"id": id_, "kind": "caso", "estado": "sin_fecha_de_pago", "refs": {"supplier_order_id": None, "purchase_document_ids": [], "expense_id": None, **refs},  # noqa: E731
                                   "supplier": "Proveedor Ficticio", "total": 100_000, "pagado_clp": 0, "estimado": False, "nota_credito": False, "case": {"id": case, "org_name": "Cliente Ficticio"}, "payments": [], **kw}
    salidas = {"period": None, "reviews": [], "totals": None, "rows": [
        row("supplier_order:or", {"supplier_order_id": "or"}, total=1_000_000, currency="USD", amount_original=1000),
        row("supplier_order:oe", {"supplier_order_id": "oe"}, estado="estimado", estimado=True),  # a cost taken from a quote: nothing to pay
        row("purchase_document:fl", {"purchase_document_ids": ["fl"]}, total=50_000, pagado_clp=20_000, description="flete folio 1"),  # part paid: 30.000 left
        row("purchase_document:pa", {"purchase_document_ids": ["pa"]}, total=70_000, pagado_clp=70_000),  # paid
        row("purchase_document:nc", {"purchase_document_ids": ["nc"]}, nota_credito=True),
        row("purchase_document:ad", {"purchase_document_ids": ["ad"]}, estado="aduana"),
        row("expense:g", {"expense_id": "g"}), row("tax_giro:t", {"tax_giro_id": "t"})]}
    p = build_panel(reads(fichas=[f], pedidos_rows=[real], gastos=salidas, orders=[{"id": "or", "case_id": case, "supplier_name": "Maker Ficticio — pedido 3-26", "currency": "USD",
                                                                                    "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]), TODAY)
    z = p["pagables"]
    assert [(i["id"], i["tipo"], i["falta_clp"], i["cliente_corto"]) for i in z["items"]] == [("purchase_document:fl", "compra", 30_000, "Cliente Ficticio"), ("supplier_order:or", "pedido", 1_000_000, "Cliente Ficticio")]
    assert (z["n"], z["total_con_iva"]) == (2, 1_030_000)
    # the block's orders ARE the payable orders of this list (one source, not two that can disagree)
    assert {i["supplier_order_id"] for i in z["items"] if i["tipo"] == "pedido"} == {t["id"] for t in p["pedidos"]["por_pagar"]["transferir"]}
    # the shipment's freight + customs and its import IVA have no day: Sebastián will have to put them in, «por confirmar fecha»
    assert [(x["base"], x["monto"], x["estimado"]) for x in z["por_confirmar_fecha"]] == [("neto", 640_000, True), ("con IVA", 190_000, True)] and z["por_confirmar_fecha_total"] == 830_000
    # where to pay each supplier of any order stays reachable even when nothing is unpaid
    d = build_panel(reads(pedidos_rows=[real], payees={"maker ficticio": {"id": "py1", "details": "Cuenta ficticia 123", "version": 2}, "nosotros": {"id": "py0", "details": "Nuestra cuenta ficticia", "version": 1}}), TODAY)["pagables"]["datos_de_pago"]
    assert d["nosotros"]["details"] == "Nuestra cuenta ficticia" and d["proveedores"] == [{"supplier_key": "maker ficticio", "proveedor": "Maker Ficticio", "payee": {"id": "py1", "details": "Cuenta ficticia 123", "version": 2}}]
    nada = build_panel(reads(), TODAY)["pagables"]
    assert (nada["items"], nada["n"], nada["total_con_iva"], nada["por_confirmar_fecha"]) == ([], 0, 0, [])


def test_a_real_customs_and_freight_document_is_a_real_cost_line_not_an_estimate() -> None:
    case = "abababab-aaaa-4aaa-8aaa-00000000000a"
    f = ficha(case, "Cliente Ficticio", 3_000_000, [line("pedido", "Maker Ficticio", 1_000_000, paid_on=date(2026, 12, 3), currency="USD"), line("din", "Aduana ficticia", 120_000),
                                                    line("flete", "Flete ficticio", 80_000)])
    orders = [{"id": "oz", "case_id": case, "supplier_name": "Maker Ficticio", "currency": "USD", "amount_original": Decimal("1000.00"), "amount_clp": 1_000_000}]
    [v] = build_panel(reads(fichas=[f], orders=orders), TODAY)["ventas"]
    by = {x["concepto"]: x for x in v["costo"]["lineas"]}
    assert (by["din"]["estimado"], by["flete"]["estimado"]) == (False, False) and "importacion_estimada" not in by
    assert by["din"]["fuente"] and by["flete"]["fuente"]


def test_a_transfer_that_paid_a_supplier_lists_what_it_was_split_to_so_it_can_be_taken_back() -> None:
    t = {**traspaso("t9", "entrega", 500_000), "paid_to": "proveedor", "allocated_clp": 500_000, "version": 4,
         "allocations": [{"id": "al1", "amount_clp": 500_000, "note": None, "target": {"kind": "supplier_order", "id": "oa", "label": "Maker Ficticio"}}]}
    p = build_panel(reads(transfers=[t]), TODAY)
    [m] = p["movimientos"]["socios"]
    assert (m["pagado_a"], m["asignado"], m["version"]) == ("proveedor", 500_000, 4)
    assert m["asignaciones"] == [{"id": "al1", "monto": 500_000, "nota": None, "destino": {"tipo": "supplier_order", "id": "oa", "etiqueta": "Maker Ficticio"}}]
    assert build_panel(reads(transfers=[traspaso("t8", "entrega", 1)]), TODAY)["movimientos"]["socios"][0]["asignaciones"] == []


# ── «Reparto del mes», «En qué se fue», the freshness of the sources, the live-data leftovers of the calendar ──────────────────────────────

def test_the_month_split_follows_the_partner_rule_and_adds_up_to_the_headline() -> None:
    f, rows = half_paid_sale()
    rows[0]["payments"] = [{"paid_on": "2026-12-10", "amount_clp": 700_000}, {"paid_on": "2027-01-05", "amount_clp": 490_000}]
    rows[0]["cobrado"] = 1_190_000
    p = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}, expenses=[{**gasto(96_000), "day": date(2026, 12, 14)}]), TODAY)
    dic, ene = p["reparto"]["meses"]
    assert (dic["mes"], ene["mes"]) == ("2026-12", "2027-01")
    # December: 700.000 of the 2.380.000 total → half 498.750 × 700/2380 = 146.691; IVA 380.000 and PPM 2.500 × the same share
    assert (dic["entro"], dic["tatiana"] + dic["gastos_cada_uno"], dic["sebastian"] + dic["gastos_cada_uno"]) == (700_000, 146_691, 146_691)
    assert dic["iva"] + dic["ppm"] + dic["capital"] + dic["ganancia_repartida"] == dic["entro"]
    assert (dic["gastos_empresa"], dic["gastos_cada_uno"], ene["gastos_empresa"]) == (96_000, 48_000, 0)
    assert dic["tatiana"] == 146_691 - 48_000 and ene["tatiana"] == 249_375 - 146_691
    # the two months add up to what the headline says was collected (before the company expenses)
    assert sum(m["tatiana"] + m["gastos_cada_uno"] for m in p["reparto"]["meses"]) == p["socios"]["tatiana"]["mitad_cobrada"]["antes_de_gastos"] == 249_375
    [row] = p["reparto"]["por_venta"]
    assert (row["cobrado"], row["tatiana"], row["sebastian"], row["iva"], row["ppm"]) == (1_190_000, 249_375, 249_375, 190_000, 1_250)
    assert row["cobrado"] - row["iva"] - row["ppm"] - row["tatiana"] - row["sebastian"] == row["capital"] == 500_000


def test_a_collection_of_a_sale_with_no_cost_is_listed_as_without_a_file_never_split() -> None:
    case = "22222222-bbbb-4bbb-8bbb-000000000002"
    nocost = ficha(case, "Laboratorio Ficticio", 1_000_000, [], kind="sin_costo", por_cobrar=0, facturado=1_190_000)
    p = build_panel(reads(fichas=[nocost], facturas={"rows": [factura(case, "Laboratorio Ficticio", 9002, 1_000_000, 1_190_000)], "anticipos_sin_factura": []}), TODAY)
    [m] = p["reparto"]["meses"]
    assert (m["entro"], m["iva"], m["capital"], m["tatiana"], m["ventas"]) == (1_190_000, 0, 0, 0, [])
    assert [(x["cliente"], x["cobrado"]) for x in m["sin_ficha"]] == [("Laboratorio Ficticio", 1_190_000)]
    assert p["reparto"]["por_venta"][0]["sin_ficha"] is True
    assert build_panel({}, TODAY)["reparto"]["meses"] == []


def test_each_source_says_when_it_was_read_and_by_whom_or_that_it_is_not_connected() -> None:
    banco = {"id": "b1", "read_on": date(2026, 12, 20), "account": "todas", "amount_clp": 5_000_000, "note": None, "read_by": "Operadora Uno"}
    got = {x["clave"]: x for x in build_panel(reads(banco=banco, sii_leido=datetime(2026, 12, 27, 8, 5)), TODAY)["meta"]["fuentes"]}
    assert (got["sii"]["estado"], got["sii"]["leido_el"]) == ("leido", "2026-12-27T08:05:00")
    assert (got["banco"]["estado"], got["banco"]["leido_el"], got["banco"]["por"]) == ("a_mano", "2026-12-20", "Operadora Uno")
    assert got["dhl"]["estado"] == "sin_conectar"
    none = {x["clave"]: x for x in build_panel({}, TODAY)["meta"]["fuentes"]}
    assert (none["sii"]["estado"], none["banco"]["estado"], none["banco"]["por"]) == ("sin_lectura", "sin_dato", None)


def _f29_zero(period: str = "2026-11") -> dict[str, Any]:
    return {"date": "2026-12-21", "amount_clp": 0, "direction": "sale", "kind": "iva", "label": f"F29 · período {period} · sin IVA a pagar, lleva el PPM", "case_id": None,
            "estimated": False, "overdue": True}


def test_an_f29_with_nothing_to_pay_is_not_overdue_when_it_is_typed_and_says_what_is_missing_when_not() -> None:
    typed = [{"period": "2026-11", "due_on": "2026-12-21", "status": "pagado", "to_pay": 0, "vat_debit": 1, "vat_credit": 1, "carried_credit": 0,
              "recorded": {"source": "f29", "version": 6, "ppm_rate": "0.00125", "ppm_amount": 0, "f29_total": 0, "paid_amount": 0}}]
    c = build_panel(reads(moves=[_f29_zero()], iva_rows=typed), TODAY)["calendario"]
    assert c["atrasados"] == [] and "sin IVA a pagar, ya anotado" in c["nota"]
    [e] = build_panel(reads(moves=[_f29_zero()]), TODAY)["calendario"]["atrasados"]  # nobody typed that month
    assert (e["tipo"], e["monto"], e["atrasado"]) == ("f29", None, True)  # never «$0 · vencido»
    assert "falta anotar el F29 de 2026-11" in e["falta"] and "PPM" in e["monto_nota"]


def test_an_expected_collection_that_never_arrived_is_late_and_says_how_to_register_it() -> None:
    move = {"date": "2026-11-25", "amount_clp": 133_875, "direction": "entra", "kind": "saldo", "label": "Cliente Ficticio · venta", "case_id": None, "estimated": True, "overdue": True}
    [e] = build_panel(reads(moves=[move]), TODAY)["calendario"]["atrasados"]
    assert (e["tipo"], e["atrasado"], e["fecha_supuesta"], e["monto"]) == ("saldo_cliente", True, True, 133_875)
    assert "25-11" in e["falta"] and "«+»" in e["falta"] and "nadie ha anotado el cobro" in e["falta"]
    soon = build_panel(reads(moves=[{**move, "date": "2027-01-10", "overdue": False}]), TODAY)["calendario"]["eventos"][0]
    assert "«+»" not in soon["falta"]


def test_a_rent_share_of_zero_means_none_of_the_rent_counts_and_no_rule_means_all_of_it() -> None:
    f, rows = half_paid_sale()
    rent = {**gasto(100_000), "category": "arriendo"}
    base = {"fichas": [f], "facturas": {"rows": rows, "anticipos_sin_factura": []}, "expenses": [rent]}
    none, half, full = (build_panel(reads(**base, rent_pct=Decimal(x)), TODAY)["socios"]["gastos_empresa"]["total"] for x in ("0", "0.5", "1"))
    assert (none, half, full) == (0, 50_000, 100_000)
    # no rent_pct at all (no partner rule on file): the rent counts in full
    assert build_panel(reads(**base), TODAY)["socios"]["gastos_empresa"]["total"] == 100_000


def test_an_advance_next_to_a_ceded_invoice_never_collects_more_than_the_sale_leaves_and_says_so() -> None:
    case = "77777777-aaaa-4aaa-8aaa-000000000007"
    f = ficha(case, "Empresa Ficticia", 1_000_000, [line("pedido", "Proveedor Ficticio", 400_000, paid_on=date(2026, 12, 3)),
                                                    line("factoring", "Factoring · Financiera Ficticia", 70_000, paid_on=date(2026, 12, 20))],
              por_cobrar=0, facturado=1_190_000, factoring=70_000)
    cesion = {"id": "c1", "ceded_on": "2026-12-15", "factor_name": "Financiera Ficticia", "factor_rut": None, "amount_ceded": 1_190_000, "recibido_clp": 1_120_000,
              "descuento_clp": 70_000, "payouts": [{"id": "p1", "kind": "payout", "paid_on": "2026-12-20", "amount_clp": 1_120_000, "retained_clp": 0, "document_id": None}]}
    adv = [{"case_id": case, "title": "Empresa Ficticia", "org_name": "Empresa Ficticia", "received_on": "2026-12-02", "advance_clp": 595_000, "amount_clp": 595_000}]
    p = build_panel(reads(fichas=[f], facturas={"rows": [factura(case, "Empresa Ficticia", 9002, 1_000_000, 0, cesion=cesion)], "anticipos_sin_factura": adv}), TODAY)
    [v] = p["ventas"]
    assert v["cobrado_total_con_iva"] == 1_715_000 and v["pct_cobrado"] == 100.0  # more arrived than the sale leaves: shown as it is, never above 100 %
    assert v["por_socio"]["tatiana"]["ganado"] <= v["mitad_cada_uno"]["tatiana"] and v["por_socio"]["sebastian"]["ganado"] <= v["mitad_cada_uno"]["sebastian"]
    assert any("supera lo que se puede cobrar" in x["texto"] for x in v["falta"])


def test_an_advance_and_a_payment_of_the_same_amount_are_flagged_on_the_sale_without_changing_a_figure() -> None:
    case = "77777777-aaaa-4aaa-8aaa-000000000008"
    f = ficha(case, "Empresa Ficticia", 1_000_000, [line("pedido", "Proveedor Ficticio", 400_000, paid_on=date(2026, 12, 3))], por_cobrar=0, facturado=1_190_000)
    f["warnings"] = ["revisar: el anticipo y un cobro de la factura 9003 son del mismo monto; si es la misma plata, liga el anticipo a esa factura o quítalo (hoy se cuentan los dos)"]
    [v] = build_panel(reads(fichas=[f], facturas={"rows": [factura(case, "Empresa Ficticia", 9003, 1_000_000, 1_190_000)], "anticipos_sin_factura": []}), TODAY)["ventas"]
    assert any(x["texto"].startswith("El anticipo y un cobro de la factura 9003") for x in v["falta"])


def test_an_expected_client_payment_says_whose_money_it_is_and_the_sales_bar_follows_the_same_rule() -> None:
    sale, rows = half_paid_sale()  # neto 2.000.000, IVA 380.000, cost 1.000.000, PPM 2.500: half each 498.750; 1.190.000 still owed of 2.380.000
    case = sale["case_id"]
    move = {"date": "2026-12-28", "amount_clp": 595_000, "direction": "entra", "kind": "saldo_cliente", "label": "Instituto Ficticio · saldo", "case_id": case,
            "estimated": True, "overdue": False}
    p = build_panel(reads(fichas=[sale], facturas={"rows": rows, "anticipos_sin_factura": []}, moves=[move]), TODAY)
    [v] = p["ventas"]
    [e] = p["calendario"]["eventos"]
    assert e["caso"] == case[:8]  # the sale's short id: the one the screens join on (never the client's name)
    # a quarter of the sale is this payment: a quarter of each half, of the IVA + PPM, and the rest goes back to Sebastián
    assert e["reparto"] == {"tatiana": 124_688, "sebastian": 124_688, "impuestos": 95_625, "capital": 595_000 - 124_688 * 2 - 95_625}
    assert sum(e["reparto"].values()) == 595_000
    pc = v["partes_del_cobro"]
    assert (pc["base"], pc["proximo"], pc["completa"], pc["cabe"]) == (595_000, True, False, True) and pc["tatiana"] == pc["sebastian"] == 124_688
    assert pc["impuestos"] == 95_625 and pc["capital"] == e["reparto"]["capital"]
    # no dated payment: the whole balance is the base, and it is what is left to each partner
    whole = build_panel(reads(fichas=[sale], facturas={"rows": rows, "anticipos_sin_factura": []}), TODAY)["ventas"][0]["partes_del_cobro"]
    assert (whole["base"], whole["proximo"]) == (1_190_000, False) and whole["tatiana"] == whole["sebastian"] == 249_375  # half of each half: half the sale is still owed
    assert whole["tatiana"] + whole["sebastian"] + whole["impuestos"] + whole["capital"] == whole["base"]


def test_a_factoring_discount_is_not_part_of_what_a_payment_can_split() -> None:
    sale, rows = half_paid_sale()
    sale = {**sale, "factoring_clp": 238_000}  # the financing company keeps 238.000 of the 2.380.000: the sale can bring 2.142.000
    case = sale["case_id"]
    move = {"date": "2026-12-28", "amount_clp": 1_071_000, "direction": "entra", "kind": "saldo_cliente", "label": "x", "case_id": case, "estimated": True, "overdue": False}
    p = build_panel(reads(fichas=[sale], facturas={"rows": rows, "anticipos_sin_factura": []}, moves=[move]), TODAY)
    [e] = p["calendario"]["eventos"]
    half = p["ventas"][0]["mitad_cada_uno"]["tatiana"]
    assert e["reparto"]["tatiana"] == round(half * 1_071_000 / 2_142_000)  # half of what the sale can bring, never of the 2.380.000 that includes the discount
    assert sum(e["reparto"].values()) == 1_071_000


def _agreement_with(late: int) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    agreement = {"id": "a1", "resolution": "RES-0002", "agreed_on": date(2026, 10, 20), "giro_folios": [111], "total_clp": 600_000, "has_condonacion": False, "note": None}
    due = [date(2026, 10, 31), date(2026, 11, 30), date(2026, 12, 31), date(2027, 1, 31), date(2027, 2, 28)]
    inst = [{"id": f"i{n}", "agreement_id": "a1", "number": n, "due_on": d, "amount_clp": 10_000, "paid_on": date(2026, 10, 30) if n == 1 else None,
             "paid_amount_clp": 10_000 if n == 1 else None, "version": 1} for n, d in enumerate(due, 1)]
    return agreement, inst[:1 + late + 3]


def test_an_agreement_with_unpaid_instalments_warns_before_it_lapses_and_says_which_day_would_be_the_third() -> None:
    agreement, inst = _agreement_with(1)  # instalment 2 (30-11) is unpaid: one late, two more ahead
    p = build_panel(reads(tgr=[agreement], tgr_instalments=inst, giros=[giro(111, date(2026, 11, 20), tgr=300_000)]), TODAY)
    [c] = p["impuestos"]["convenios"]
    assert c["caducidad"]["nivel"] == "riesgo" and (c["caducidad"]["atrasadas"], c["caducidad"]["limite"], c["caducidad"]["tercera_impaga"]) == (1, 3, "2027-01-31")  # unpaid: 2 (late), 3 (31-12), 4 (31-01): the third unpaid one is the 4th
    assert "sin verificar" in c["caducidad"]["nota"]  # how Tesorería counts the third is not verified: it never says «caduca el …» as a fact
    [a] = [x for x in p["impuestos"]["alertas_fiscales"] if x["tipo"] == "convenio"]
    assert (a["monto"], a["fecha"], a["nivel"]) == (10_000, "2027-01-31", "warn")
    ok = build_panel(reads(tgr=[agreement], tgr_instalments=[{**i, "paid_on": date(2026, 12, 1), "paid_amount_clp": 10_000} if i["number"] == 2 else i for i in inst]), TODAY)
    assert ok["impuestos"]["convenios"][0]["caducidad"] is None and not [x for x in ok["impuestos"]["alertas_fiscales"] if x["tipo"] == "convenio"]
    gone = build_panel(reads(tgr=[agreement], tgr_instalments=[{**i, "due_on": date(2026, 11, 30)} if i["number"] in (3, 4) else i for i in inst]), TODAY)
    assert gone["impuestos"]["convenios"][0]["caducidad"]["nivel"] == "caducado"  # three unpaid and past due


def test_the_renta_and_year_end_alerts_use_only_verified_rules_and_name_where_the_cash_is() -> None:
    f, rows = half_paid_sale()
    ship_case = "33333333-cccc-4ccc-8ccc-000000000003"
    open_ = ficha(ship_case, "Cliente Ficticio Dos", 3_000_000, [line("pedido", "Maker Ficticio", 1_000, currency="USD", fx={"kind": "estimado"})], kind="estimado")
    order = {"id": "o1", "case_id": ship_case, "supplier_name": "Maker Ficticio", "currency": "USD", "amount_original": "1000", "amount_clp": 900_000, "paid_on": None}
    p = build_panel(reads(fichas=[f, open_], orders=[order], facturas={"rows": rows, "anticipos_sin_factura": []},
                          order_facts={"o1": {"version": 1, "assumed_pay_on": None, "is_estimate": False, "import_estimate_clp": 400_000, "import_estimate_at": datetime(2026, 12, 20), "import_estimate_by": "Operadora Uno"}}), TODAY)
    alertas = {a["tipo"]: a for a in p["impuestos"]["alertas_fiscales"]}
    renta = alertas["renta"]
    assert renta["monto"] == round(p["reparto"]["meses"][-1]["ganancia_repartida"] * 0.125) and renta["estimado"] and "12,5 %" in renta["texto"]
    assert "Circular 53/2025" in renta["fuente"] and any("Pro Pyme" in d and "confírmalo" in d for d in renta["detalle"])  # the regime is inferred: it says so
    fin = alertas["cierre_de_ano"]
    assert fin["fecha"] == "2026-12-31" and fin["monto"] >= 400_000 and "3 días" in fin["texto"] and "Sebastián" in fin["texto"]
    assert fin["montos"]["flete_y_aduana_estimado_neto"] == 400_000 and "≈ $400.000 neto de flete y aduana" in fin["texto"] and "sin documento ni pago" in fin["texto"]
    assert "sin pagar" not in fin["texto"]  # an estimate is not an unpaid bill
    assert any("sin verificar" in d for d in fin["detalle"])  # the purchase-deduction-by-payment-year rule is secondary: not stated as fact
    jan = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}), date(2027, 1, 5))
    assert "cierre_de_ano" not in {a["tipo"] for a in jan["impuestos"]["alertas_fiscales"]}  # after 31-12 there is nothing left to do this year


def test_sebastians_figure_shows_confirmed_and_unconfirmed_apart_and_tatianas_advance_is_not_a_debt() -> None:
    f, rows = half_paid_sale()
    p = build_panel(reads(fichas=[f], facturas={"rows": rows, "anticipos_sin_factura": []}, expenses=[gasto(96_000)],
                          transfers=[traspaso("t1", "retiro", 400_000), traspaso("t3", "entrega", 800_000), traspaso("t4", "te_volvio", 210_000, "por_confirmar")]), TODAY)
    s, t = p["socios"]["sebastian"], p["socios"]["tatiana"]
    assert (s["puso_menos_le_volvio"]["clp"], s["puso_menos_le_volvio_confirmado"]["clp"], s["puso_menos_le_volvio_sin_confirmar"]["clp"]) == (590_000, 800_000, -210_000)
    assert s["le_debemos_hoy_confirmado"]["clp"] == s["le_debemos_hoy"]["clp"] + 210_000 and s["si_se_cierra_todo"]["clp"] == s["le_debemos_con_el_saldo"]["clp"]
    assert t["queda_hoy"]["clp"] < 0 and t["titular"]["sentido"] == "adelanto_mayor" and "no es una deuda" in t["titular"]["frase"] and "retiró de más" not in t["titular"]["frase"]
    assert t["titular"]["cuando_se_cobre"]["clp"] == t["queda_con_el_saldo"]["clp"] and "Cuando se cobre lo que falta: ≈" in t["titular"]["cuando_se_cobre"]["frase"]
    # a devolución to Sebastián is confirmed by Sebastián (he receives it); an entrega by Tatiana; an adelanto by Sebastián
    who = {m["tipo"]: m["confirma"] for m in p["movimientos"]["socios"]}
    assert who == {"retiro": "sebastian", "entrega": "tatiana", "te_volvio": "sebastian"}


def test_the_cash_forecast_names_the_overdue_bills_and_the_assumed_days_it_rests_on() -> None:
    mv = lambda kind, label, amount, direction, due, **k: {"date": due, "amount_clp": amount, "direction": direction, "kind": kind, "label": label, "case_id": None,  # noqa: E731
                                                           "estimated": False, "overdue": due < TODAY.isoformat(), **k}
    moves = [mv("iva", "Giro SII folio 111 · período 2026-08", 400_000, "sale", "2026-11-20", folio=111, tgr_read_on="2026-12-24"),
             mv("saldo", "Cliente Ficticio · saldo", 250_000, "entra", "2026-12-28", estimated=True), mv("saldo", "Otro Ficticio · saldo", 100_000, "entra", "2027-01-15", estimated=True)]
    p = build_panel(reads(moves=moves, ledger={"items": [], "saldo": 500_000}), TODAY)
    f = p["calendario"]["pronostico"]
    assert (f["vencido_a_pagar"], f["entradas_con_dia_supuesto_n"], f["entradas_n"]) == (400_000, 2, 2)
    assert f["entradas_que_llegan_hoy_o_antes"][0]["monto"] == 250_000
    assert f["punto_mas_bajo_pagando_lo_vencido"] == 500_000 - 400_000  # the overdue giro comes off first: 100.000 left before anything comes in
    [g] = p["calendario"]["atrasados"]
    assert (g["monto"], g["tipo"]) == (400_000, "giro_vencido") and "24-12-2026" in g["monto_nota"]
    assert "anticipo" in build_panel(reads(moves=[mv("anticipo", "Cliente Ficticio · anticipo del 50 %", 100_000, "entra", "2026-11-25")]), TODAY)["calendario"]["atrasados"][0]["fuente"]
    assert "factura emitida" not in build_panel(reads(moves=[mv("anticipo", "x", 1, "entra", "2026-11-25")]), TODAY)["calendario"]["atrasados"][0]["fuente"]


def test_every_source_has_its_own_day_and_the_page_date_is_the_oldest() -> None:
    banco = {"id": "b1", "read_on": date(2026, 12, 24), "account": "todas", "amount_clp": 5_000_000, "note": None, "read_by": "Operadora Uno"}
    read = {"import_invoices": datetime(2026, 12, 23, 20, 18), "import_sii_purchases": datetime(2026, 12, 17, 19, 56), "import_sii_giros": datetime(2026, 12, 11, 12, 50)}
    m = build_panel(reads(banco=banco, sii_leido_por_orden=read, giros=[giro(111, date(2026, 12, 1), tgr=300_000)]), TODAY)["meta"]
    assert {x["clave"]: x["leido_el"][:10] for x in m["fuentes"] if x["leido_el"]} == {"sii_ventas": "2026-12-23", "sii_compras": "2026-12-17", "sii_giros": "2026-12-11", "tesoreria": "2026-12-24", "banco": "2026-12-24"}
    assert m["datos_al"] == "2026-12-11" and m["fecha_datos"] == "2026-12-28"
