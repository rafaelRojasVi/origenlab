"""«Finanzas (nuevo)» snapshot: the pure `build_panel` (`v2/finance/panel.py`) and its route. Fictitious names and amounts only.

The rules under test: profit = venta neto − costo neto − PPM; each partner = share collected × profit ÷ 2; company expenses off once, half
each; Tatiana's withdrawals are an advance; one freight / customs estimate per shipment; unknown facts are `None` with a reason.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from origenlab_api.v2.finance.panel import build_panel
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
    assert p["financiamientos"]["totales"] == {"cedido": 1_190_000, "depositado": 1_120_000, "descuento_perdido": 70_000}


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
    assert list(ok.json()) == ["meta", "socios", "ventas", "financiamientos", "movimientos", "facturas", "impuestos", "calendario", "pendientes"]
    assert client.post("/v2/workspace/finance/panel", headers={"x-test-operator": "1"}).status_code == 405


@needs_db
def test_the_loader_reads_an_empty_database_without_error(db) -> None:
    """Every statement `read_panel` batches is valid SQL on the real schema, and nothing in an empty database breaks the snapshot."""
    from origenlab_api.v2.finance.panel import read_panel
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    p = read_panel(FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY))
    assert list(p) == ["meta", "socios", "ventas", "financiamientos", "movimientos", "facturas", "impuestos", "calendario", "pendientes"]
    assert p["ventas"] == [] and p["socios"]["tatiana"]["queda_hoy"]["clp"] == 0 and p["calendario"]["eventos"] == []
