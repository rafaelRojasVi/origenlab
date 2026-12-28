"""«Reparto del mes»: the pure rule `reparto` (`v2/finance/reparto.py`). Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from origenlab_api.v2.finance.reparto import advance_payments, month_bounds, reparto
from origenlab_api.v2.finance.venta import ficha

RULE = {"arriendo_pct_empresa": Decimal("0.50"), "split_pct": Decimal("0.5")}


def _ficha(case_id="c1", net=1_000_000, cost=595_000, ppm=Decimal("0.0025"), **over):
    # cost 595.000 with IVA = 500.000 neto + 95.000 IVA.
    order = {"supplier_name": "Proveedor Uno", "currency": "CLP", "amount_original": cost, "amount_clp": cost,
             "paid_on": None, "received_on": None, "expected_arrival_on": None}
    return ficha({"case": {"id": case_id, "title": "Balanza", "org_name": "Instituto Ficticio"}, "closed_on": date(2026, 11, 2),
                  "quote_currency": "CLP", "tax_rate": Decimal("0.19"), "sale_net": net, "estimate": None, "orders": [order],
                  "docs": [], "invoices": [], "payments": [], "ppm_rate": ppm, "split_pct": Decimal("0.5"), "oc_on": None,
                  "movements": None, **over})


def _pay(amount, case_id="c1", folio=1):
    return {"case_id": case_id, "folio": folio, "paid_on": date(2026, 11, 10), "amount": amount}


def test_month_bounds_cross_the_year() -> None:
    assert month_bounds("2026-12") == (date(2026, 12, 1), date(2027, 1, 1))


def test_half_payment_counts_half_of_the_sale_then_expenses_and_the_split() -> None:
    # Sale 1.000.000 neto, 1.190.000 with IVA. Cost neto 500.000, IVA compra 95.000, reserva 2.500.
    # ganancia = 1.000.000 − 500.000 − 2.500 = 497.500. Half paid (595.000) → half of everything.
    f = _ficha()
    assert f["ganancia_real"] == 497_500
    exp = [{"category": "arriendo", "amount_clp": 400_000, "paid_by": "partner_a"},   # counts 200.000, reimbursed to Tatiana
           {"category": "otros", "amount_clp": 20_000, "paid_by": None}]
    r = reparto("2026-11", [_pay(595_000)], {"c1": f}, exp, RULE)
    assert (r["entro"], r["iva"], r["capital"], r["reserva"]) == (595_000, 47_500, 297_500, 1_250)
    assert r["ganancia"] == 248_750
    assert r["gastos"] == 220_000 and r["gastos_registrados"] == 420_000
    assert r["a_repartir"] == 28_750
    assert r["sebastian"] == {"capital": 297_500, "mitad": 14_375, "reembolso": 0, "total": 311_875}
    assert r["tatiana"] == {"mitad": 14_375, "reembolso": 200_000, "total": 214_375}
    assert "1 gasto(s) sin «pagó con»: restan de la ganancia, no se reembolsan a nadie" in r["warnings"]  # nobody's money
    # Before the company's expenses and the PPM reserve: capital + half of (ganancia + reserva) = 297.500 + 125.000.
    assert r["sebastian_antes"] == 422_500
    assert r["ventas"] == [{"case_id": "c1", "title": "Balanza", "org_name": "Instituto Ficticio", "cost_kind": "real", "compra_clp": 595_000,
                            "estimado_clp": 0, "entro": 595_000, "ganancia": 248_750, "capital": 297_500, "sebastian": 422_500}]


def test_a_sale_total_of_zero_splits_nothing_and_a_payment_above_the_sale_counts_the_sale_once() -> None:
    f = _ficha()
    zero = {**f, "sale": {**f["sale"], "total": 0}}
    r = reparto("2026-11", [_pay(100_000)], {"c1": zero}, [], RULE)
    assert (r["entro"], r["ganancia"], r["capital"], r["iva"]) == (100_000, 0, 0, 0)
    r = reparto("2026-11", [_pay(2_000_000)], {"c1": f}, [], RULE)
    assert (r["entro"], r["ganancia"], r["capital"]) == (2_000_000, 497_500, 595_000)


def test_two_payments_of_the_same_sale_count_the_sale_once_in_total() -> None:
    f = _ficha()
    r = reparto("2026-11", [_pay(1_190_000), _pay(1_190_000, folio=2)], {"c1": f}, [], RULE)
    assert (r["ganancia"], r["capital"], r["iva"]) == (497_500, 595_000, 95_000)
    r = reparto("2026-11", [_pay(900_000), _pay(900_000, folio=2)], {"c1": f}, [], RULE)  # 0.756 + 0.244 of the sale
    assert r["ganancia"] == 497_500


def test_rent_counts_in_full_without_a_rule_a_zero_share_counts_none_and_a_partner_b_expense_goes_to_sebastian() -> None:
    exp = [{"category": "arriendo", "amount_clp": 100_000, "paid_by": None},
           {"category": "otros", "amount_clp": 10_000, "paid_by": "partner_b"}]
    assert reparto("2026-11", [], {}, exp, {"arriendo_pct_empresa": Decimal("0"), "split_pct": Decimal("0.5")})["gastos"] == 10_000  # 0 means 0
    r = reparto("2026-11", [], {}, exp, None)  # no rule on file: the rent counts in full
    assert r["gastos"] == 110_000 and r["a_repartir"] == -110_000
    assert r["sebastian"]["reembolso"] == 10_000 and r["tatiana"]["reembolso"] == 0
    assert "el mes no alcanza a cubrir los gastos" in r["warnings"]


def test_payments_without_a_ficha_are_listed_not_split_and_warned() -> None:
    usd = _ficha(case_id="c2", quote_currency="USD", sale_net=None)
    r = reparto("2026-11", [_pay(50_000, case_id=None), _pay(70_000, case_id="c2", folio=2), _pay(30_000, case_id="c3", folio=3)],
                {"c2": usd}, [], None)
    assert r["entro"] == 150_000 and r["ganancia"] == 0 and r["ventas"] == []
    assert [s["amount"] for s in r["sin_ficha"]] == [50_000, 70_000, 30_000]
    assert all(s["reason"] for s in r["sin_ficha"])
    assert "3 cobro(s) sin ficha: se muestran pero no se reparten" in r["warnings"]


def test_estimated_cost_and_missing_ppm_are_warned() -> None:
    f = _ficha(orders=[], estimate={"coverage": "full", "product_cost": 400_000, "import_costs": 0}, ppm=None)
    r = reparto("2026-11", [_pay(1_190_000)], {"c1": f}, [], RULE)
    assert "«Balanza»: costo estimado, no real" in r["warnings"]
    assert "«Balanza»: sin tasa PPM, la reserva de renta es 0" in r["warnings"]
    assert r["ganancia"] == 600_000


# ------------------------------------------------------------------ the SQL, against PostgreSQL

import pytest  # noqa: E402
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn  # noqa: E402


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


@needs_db
def test_the_loader_statements_run(db) -> None:
    import psycopg

    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.reparto import read_reparto

    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set role origenlab_owner")
    cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                "(gen_random_uuid(), 'reparto-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') "
                "returning id")
    [(operator_id,)] = cur.fetchall()
    cur.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, "
                "total_amount) values (33, 987101, '2026-11-05', '76000000-1', 'CLIENTE FICTICIO SPA', 100, 19, 119) returning id")
    [(inv_id,)] = cur.fetchall()
    cur.execute("insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) "
                "values (%s, '2026-11-12', 119, %s)", (inv_id, operator_id))
    cur.execute("insert into crm.invoice (doc_type, folio, issued_on, paid_on, client_rut, client_name, net_amount, vat_amount, "
                "total_amount) values (33, 987102, '2026-10-05', '2026-11-20', '76000000-1', 'CLIENTE FICTICIO SPA', 200, 38, 238)")
    cur.execute("insert into crm.expense (month, category, amount_clp, paid_by) values ('2026-11-01', 'otros', 5000, null)")
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: date(2026, 12, 4))
    r = read_reparto(repo, "2026-11")
    assert r["entro"] == 119 and len(r["sin_ficha"]) == 1  # 987102 is only marked paid: no cobro and r["gastos"] == 5000
    assert read_reparto(repo, None)["month"] == "2026-12"
    assert r["facturas"]["pagos_de_facturas_del_mes"] == 119 and r["facturas"]["cobrado_en_facturas_del_mes"] == 119
    from origenlab_api.v2.finance.mi_plata import read_mi_plata

    mi = read_mi_plata(repo, "2026-11")  # the period reaches the reparto figures and the capital split adds up
    f = mi["falta_entregar"]
    assert mi["period"] == "2026-11" and mi["facturas"]["pagos_de_facturas_del_mes"] == 119
    assert f["capital_probado"] + f["capital_de_tatiana"] + f["capital_sin_respaldo"] + f["capital_estimado"] == f["capital"]
    assert read_mi_plata(repo)["period"] is None


def test_payments_above_the_sale_in_one_month_split_the_sale_once_and_warn_about_the_excess() -> None:
    r = reparto("2026-11", [_pay(1_190_000), _pay(1_190_000, folio=2)], {"c1": _ficha()}, [], RULE)
    assert r["ganancia"] == 497_500 and r["entro"] == 2_380_000
    assert any("1.190.000" in w and "no se reparte" in w for w in r["warnings"])


def test_what_an_earlier_month_already_collected_of_the_sale_counts_against_the_cap() -> None:
    # 60 % in October, 60 % in November: only the remaining 40 % of the sale is shared in November.
    r = reparto("2026-11", [_pay(714_000)], {"c1": _ficha()}, [], RULE, earlier={"c1": 714_000})
    assert r["ganancia"] == 199_000  # 40 % of 497.500
    assert any("238.000" in w and "no se reparte" in w for w in r["warnings"])


def _with_advance(clp=500_000, case_id="c1"):
    case = {"id": case_id, "title": "Balanza", "org_name": "Instituto Ficticio", "advance_received_on": date(2026, 11, 5), "advance_received_clp": clp}
    return _ficha(case_id=case_id, case=case)


def test_a_received_advance_counts_as_collected_the_same_cobrado_the_ventas_screen_reports() -> None:
    f = _with_advance()
    assert f["cobrado"] == 500_000
    assert advance_payments({"c1": f}, []) == [{"case_id": "c1", "invoice_id": None, "folio": "anticipo", "paid_on": date(2026, 11, 5), "amount": 500_000, "title": "Balanza", "org_name": "Instituto Ficticio"}]
    r = reparto("todo", advance_payments({"c1": f}, []), {"c1": f}, [], RULE)
    assert (r["entro"], [v["case_id"] for v in r["ventas"]]) == (500_000, ["c1"])
    assert r["capital"] > 0 and r["sebastian_antes"] > r["capital"]


def test_an_advance_is_never_added_to_the_payments_of_its_own_factura() -> None:
    f = _with_advance(500_000)
    assert advance_payments({"c1": f}, [_pay(500_000)]) == []  # the factura took it over: cobrado stays the larger, never the sum
    [extra] = advance_payments({"c1": f}, [_pay(200_000)])
    assert extra["amount"] == 300_000 and f["cobrado"] == 500_000


def test_the_per_case_te_devuelve_adds_up_to_the_headline_to_the_peso() -> None:
    # three odd sales: rounding each case and rounding the total differ by pesos unless the headline IS the sum of the cases
    fs = {f"c{i}": _ficha(f"c{i}", net=1_000_003 + 7 * i, cost=333_337 + 11 * i, ppm=Decimal("0.0025")) for i in range(3)}
    r = reparto("2026-11", [_pay(333_333 + i, f"c{i}", i) for i in range(3)], fs, [], RULE)
    assert sum(v["sebastian"] for v in r["ventas"]) == r["sebastian_antes"]


def test_expenses_before_the_first_collected_sale_are_flagged_not_silently_netted() -> None:
    exp = [{"category": "arriendo", "amount_clp": 875_000, "paid_by": None, "month": date(2026, 1, 1)},
           {"category": "otros", "amount_clp": 20_000, "paid_by": None, "month": date(2026, 11, 1)}]
    r = reparto("todo", [_pay(595_000)], {"c1": _ficha()}, exp, None)
    assert r["gastos_antes_de_la_primera_venta"] == {"first_sale_month": "2026-11", "count": 1, "total": 875_000}
    assert any("anteriores a la primera venta" in w for w in r["warnings"])
    assert reparto("2026-11", [_pay(595_000)], {"c1": _ficha()}, exp, None)["gastos_antes_de_la_primera_venta"]["count"] == 0  # only the all-time view
