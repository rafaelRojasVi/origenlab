"""«Hoy» composition (`v2/finance/hoy.py`): every headline is the exact sum of its items. Invented data."""

from __future__ import annotations

import pytest

from datetime import date, datetime, timezone

from origenlab_api.v2.finance.hoy import apartar_iva, compose_hoy, ganancia_mes, goal, series_and_cells, tatiana
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

TODAY = date(2026, 12, 7)


def _mv(when, amount, direction="entra", kind="factura", estimated=False, **extra):
    return {"date": when, "amount_clp": amount, "direction": direction, "kind": kind, "label": f"mov {when}",
            "case_id": None, "estimated": estimated, "overdue": date.fromisoformat(when) < TODAY, **extra}


def _order(oid, supplier, ordered_on, amount, case="c1", pdf=True, paid=None, held=0):
    return {"order_id": oid, "version": 1, "supplier_name": supplier, "ordered_on": ordered_on, "paid_on": paid,
            "currency": "CLP", "amount_original": float(amount), "amount_clp": amount, "owed_clp": amount, "owed_original": float(amount), "paid_clp": 0, "expected_arrival_on": None,
            "received_on": None, "notes": None, "case_id": case, "quote_id": None, "title": f"Caso {oid}",
            "org_name": "Instituto Ficticio", "has_pdf": pdf, "held_clp": held}


DATA = {"giros": [{"folio": 900301, "period": date(2026, 8, 1), "due_on": date(2026, 9, 20), "balance": 210_000},
                  {"folio": 900302, "period": date(2026, 10, 1), "due_on": date(2026, 11, 20), "balance": 540_000}],
        "giro_cutoff": date(2026, 10, 1),
        "won": [{"case_id": "w1", "title": "Balanza", "org_name": "Instituto Ficticio", "won_on": date(2026, 12, 2),
                 "amount": 1_800_000, "payment_terms": "anticipo_50_entrega", "expected_delivery_on": None},
                {"case_id": "w2", "title": "Tubos", "org_name": None, "won_on": date(2026, 12, 3), "amount": 100,
                 "payment_terms": "factura_30", "expected_delivery_on": None}]}
META = {"mes": "2026-12-01", "meta_net": 6_000_000, "ganado_sin_facturar_net": 750_000, "en_negociacion_net": 9_000_000,
        "en_negociacion_count": 2}
GANADO = [{"opportunity_id": "g1", "title": "Equipo A", "org_name": "Cliente Ficticio", "net": 4_000_000},
          {"opportunity_id": "g2", "title": "Equipo B", "org_name": None, "net": 1_000_000}]
FACTS = {"won": [], "purchases": [], "invoices": [], "fichas": []}


def _compose(orders, moves, **over):
    kw = {"data": DATA, "moves": moves, "orders": orders, "meta": META, "ganado_mes": GANADO,
          "facturado": {"g1": 2_500_000, "g2": 9_999_999}, "sii_read_at": datetime(2026, 12, 6, 23, 38, tzinfo=timezone.utc),
          "facts": FACTS, **over}
    return compose_hoy(TODAY, **kw)


MOVES = [
    _mv("2026-11-30", 910_000, invoice_id="i1", invoice_version=3),
    _mv("2026-12-20", 2_400_000, invoice_id="i2", invoice_version=1),
    _mv("2026-12-10", 400_000, "sale", "pedido_proveedor", case_id="c1"),
    _mv("2027-01-15", 1_000_000, estimated=True),
]


def test_sebastian_groups_the_same_order_and_the_headline_is_the_sum_of_the_items() -> None:
    orders = [_order("o1", "Proveedor Ficticio", date(2026, 12, 2), 3_100_000, case="c1"),
              _order("o2", "Proveedor Ficticio", date(2026, 12, 2), 900_000, case="c2"),
              _order("o3", "Otro Proveedor Ficticio", date(2026, 12, 8), 640_000, case=None, pdf=False),
              _order("o4", "Ya pagado", date(2026, 12, 1), 5, paid=date(2026, 12, 2))]
    seb = _compose(orders, MOVES)["sebastian"]
    assert [(i["supplier"], len(i["parts"]), i["amount_clp"], i["source"]) for i in seb["transferir"]] == [
        ("Proveedor Ficticio", 2, 4_000_000, "pedido_pdf"), ("Otro Proveedor Ficticio", 1, 640_000, "anotado_a_mano")]
    assert seb["transferir"][0]["overdue_days"] == 5 and seb["transferir"][1]["sin_venta"]
    assert seb["transferir_total"] == sum(i["amount_clp"] for i in seb["transferir"]) == 4_640_000
    assert all(sum(p["amount_clp"] for p in i["parts"]) == i["amount_clp"] for i in seb["transferir"])
    assert seb["capital"]["estimated"] is True


def test_an_order_sebastian_already_sent_money_for_stays_listed_but_he_is_not_asked_for_it_again() -> None:
    orders = [_order("o1", "Proveedor Ficticio", date(2026, 12, 2), 300_000, held=300_000),
              _order("o2", "Otro Proveedor Ficticio", date(2026, 12, 3), 100_000)]
    seb = _compose(orders, MOVES)["sebastian"]
    assert [(i["supplier"], i["held_clp"]) for i in seb["transferir"]] == [("Proveedor Ficticio", 300_000), ("Otro Proveedor Ficticio", 0)]
    assert seb["transferir_total"] == 100_000  # what he still has to send


def test_a_giro_with_a_convenio_typed_by_hand_is_listed_labelled_and_still_owed() -> None:
    giros = [*DATA["giros"], {"folio": 900303, "period": date(2026, 9, 1), "due_on": date(2026, 10, 20), "balance": 300_000,
                              "convenio": "300001, 300002"}]
    tat = tatiana(TODAY, giros, DATA["giro_cutoff"], MOVES, [])
    assert [g["folio"] for g in tat["giros"]] == [900301, 900303, 900302]
    assert [g["convenio"] for g in tat["giros"]] == [None, "300001, 300002", None]
    assert [g["convenio_a_mano"] for g in tat["giros"]] == [False, True, False]
    assert (tat["giros_total"], tat["giros_convenio_total"]) == (1_050_000, 300_000)


def test_one_order_without_its_pdf_makes_the_group_hand_written() -> None:
    orders = [_order("o1", "P", date(2026, 12, 2), 10), _order("o2", "P", date(2026, 12, 2), 20, pdf=False)]
    assert _compose(orders, MOVES)["sebastian"]["transferir"][0]["source"] == "anotado_a_mano"


def test_a_received_advance_is_not_owed_but_asks_for_its_factura() -> None:
    won = [{**DATA["won"][0], "advance_received_on": date(2026, 12, 4), "advance_received_clp": 900_000}, DATA["won"][1]]
    out = _compose([], MOVES, data={**DATA, "won": won})
    tat = out["tatiana"]
    assert [d["kind"] for d in tat["le_deben"]] == ["factura", "factura"]
    assert tat["le_deben_total"] == 910_000 + 2_400_000
    assert tat["anticipos_recibidos"] == [{"case_id": "w1", "label": "Instituto Ficticio · Balanza",
                                           "amount_clp": 900_000, "received_on": "2026-12-04"}]
    assert out["pending_count"] == _compose([], MOVES)["pending_count"]  # one anticipo owed leaves, one factura to issue arrives


def test_tatiana_lists_the_sii_giros_and_what_is_owed_to_her_in_full() -> None:
    tat = _compose([], MOVES)["tatiana"]
    assert [g["folio"] for g in tat["giros"]] == [900301, 900302] and not any(g["estimated"] for g in tat["giros"])
    assert tat["giros"][0]["overdue_days"] == 78
    assert tat["giros_total"] == sum(g["amount_clp"] for g in tat["giros"]) == 750_000
    # Open facturas in full, then the advance expected for the won case with advance terms (half of its total, no factura).
    assert [(d["kind"], d["amount_clp"], d["source"]) for d in tat["le_deben"]] == [
        ("factura", 910_000, "sii"), ("anticipo", 900_000, "oc"), ("factura", 2_400_000, "sii")]
    assert tat["le_deben_total"] == sum(d["amount_clp"] for d in tat["le_deben"]) == 4_210_000
    assert tat["le_deben"][1]["falta_factura"] and tat["le_deben"][0]["invoice_version"] == 3
    assert tat["por_emitir_count"] == 2
    assert [d["apartar_iva"] for d in tat["le_deben"]] == [None, None, None]  # no ficha: no figure, never a guess


def test_each_cobro_says_how_much_iva_to_set_aside_as_its_share_of_the_sale() -> None:
    # Sale 1.190.000 with IVA whose «IVA a pagar» is 100.000: half of it collected sets aside half of that IVA.
    f = {"case_id": "w1", "sale": {"neto": 1_000_000, "iva": 190_000, "total": 1_190_000}, "iva_a_pagar_venta": 100_000}
    assert apartar_iva(595_000, f) == 50_000 and apartar_iva(1_190_000, f) == 100_000
    assert apartar_iva(595_000, {**f, "iva_a_pagar_venta": -5}) is None  # more IVA bought than sold: nothing to set aside
    assert apartar_iva(595_000, {**f, "sale": None, "iva_a_pagar_venta": None}) is None and apartar_iva(595_000, None) is None
    moves = [_mv("2026-12-20", 595_000, invoice_id="i2", invoice_version=1, case_id="w1")]
    tat = tatiana(TODAY, [], None, moves, [], [f])
    assert [(d["amount_clp"], d["apartar_iva"]) for d in tat["le_deben"]] == [(595_000, 50_000)]
    # A sale won over 90 days ago is not among the fichas of the month's profit, yet its cobro gets the figure.
    out = _compose([], moves, fichas=[], iva_fichas=[f], anticipo_min_net=5_000_000)
    assert [d["apartar_iva"] for d in out["tatiana"]["le_deben"] if d["kind"] == "factura"] == [50_000]
    assert out["money"]["ganancia"]["venta_net"] == 0


def test_with_no_giro_ever_read_the_iva_estimates_stand_in_flagged_estimated() -> None:
    moves = [_mv("2026-11-20", 50, "sale", "iva", True), _mv("2026-12-20", 70, "sale", "iva", True), _mv("2027-01-20", 90, "sale", "iva", True)]
    tat = _compose([], moves, data={**DATA, "giros": [], "giro_cutoff": None})["tatiana"]
    assert [(g["amount_clp"], g["estimated"]) for g in tat["giros"]] == [(50, True), (70, True)]
    assert tat["next_f29"] == {"date": "2026-12-20", "amount_clp": 70, "estimated": True}


def test_cash_line_is_cumulative_with_confirmed_kept_apart_and_overdue_counted_today() -> None:
    out = series_and_cells(TODAY, MOVES)
    s = out["series"]
    assert len(s) == 91 and s[0]["date"] == "2026-12-07"
    assert s[0]["balance"] == 910_000  # the overdue factura counts on today
    assert s[3]["balance"] == 510_000 and s[13]["balance"] == 2_910_000  # 10 Dec out, 20 Dec in
    assert s[-1]["balance"] == s[-1]["confirmed"] + 1_000_000  # the estimated movement is 1 Jan+... inside 90 days
    cell30, cell60, _ = out["cells"]
    assert (cell30["entra"], cell30["sale"], cell30["saldo"]) == (3_310_000, 400_000, 2_910_000)
    assert cell60["until"] == "2027-02-05" and cell60["saldo"] == cell60["entra"] - cell60["sale"]
    assert out["low"] == {"amount_clp": 510_000, "on": "2026-12-10", "day": 3, "recovers_on": None}
    assert [e["amount_clp"] for e in out["events"]][:2] == [910_000, -400_000]


def test_goal_is_facturado_plus_sin_facturar_and_the_rows_add_up() -> None:
    g = goal(META, GANADO, {"g1": 2_500_000, "g2": 9_999_999})
    assert g["ganado_net"] == sum(s["net"] for s in g["sales"]) == 5_000_000
    assert g["facturado_net"] + g["sin_facturar_net"] == g["ganado_net"]
    assert [s["facturado_net"] for s in g["sales"]] == [2_500_000, 1_000_000]  # never more than the sale's net
    assert (g["pct"], g["en_negociacion_net"]) == (83, 9_000_000)


def test_sources_say_what_is_connected_and_the_contador_carries_the_read_time() -> None:
    out = _compose([], MOVES)
    assert [(s["key"], s["connected"]) for s in out["sources"]] == [("sii", True), ("banco", False), ("dhl", False)]
    assert out["contador"]["checked_at"] == out["sources"][0]["read_at"] and out["contador"]["controls"] == 12
    assert _compose([], MOVES, sii_read_at=None)["sources"][0]["connected"] is False
    assert out["pending_count"] == 0 + 2 + 3


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


@needs_db
def test_the_loaders_run_against_postgres_and_the_headlines_match_the_items(db) -> None:
    import psycopg

    from origenlab_api.v2.finance.hoy import read_hoy
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set role origenlab_owner")
    cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                "(gen_random_uuid(), 'hoy-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') returning id")
    [(operator_id,)] = cur.fetchall()
    cur.execute("insert into crm.opportunity (title, stage, payment_terms, owner_operator_id) values "
                "('Caso hoy ficticio', 'lead', 'anticipo_50_factura_30', %s) returning id", (operator_id,))
    [(case_id,)] = cur.fetchall()
    cur.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, "
                "total_amount, opportunity_id, case_link) values (33, 987101, '2026-12-01', '76000000-1', "
                "'CLIENTE FICTICIO SPA', 2000000, 380000, 2380000, %s, 'operator')", (case_id,))
    cur.execute("insert into crm.supplier_order (supplier_name, ordered_on, amount_original, currency, amount_clp) values "
                "('Proveedor Ficticio HOY', '2026-12-02', 400000, 'CLP', 400000), "
                "('Proveedor Ficticio HOY', '2026-12-02', 100000, 'CLP', 100000)")
    cur.execute("insert into platform.command_receipt (operator_id, idempotency_key, command_name, request_digest, status, "
                "response_status, completed_at) values (%s, 'hoy-test-key', 'import_sii_giros', repeat('a', 64), 'completed', 200, now())",
                (operator_id,))
    out = read_hoy(FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY))
    mine = [i for i in out["sebastian"]["transferir"] if i["supplier"] == "Proveedor Ficticio HOY"]
    assert len(mine) == 1 and mine[0]["amount_clp"] == 500_000 and len(mine[0]["parts"]) == 2 and mine[0]["sin_venta"]
    seb, tat = out["sebastian"], out["tatiana"]
    assert seb["transferir_total"] == sum(i["amount_clp"] for i in seb["transferir"])
    assert tat["le_deben_total"] == sum(d["amount_clp"] for d in tat["le_deben"])
    # The advance factura is owed in full (regression: it showed half).
    assert [d["amount_clp"] for d in tat["le_deben"] if d["label"].startswith("CLIENTE FICTICIO")] == [2_380_000]
    assert len(out["money"]["series"]) == 91 and out["contador"]["controls"] == 12
    meta = out["money"]["meta"]
    assert meta["ganado_net"] == meta["facturado_net"] + meta["sin_facturar_net"]
    assert any(f["rule"] == "pedidos_sin_venta" for f in out["contador"]["findings"])
    # An empty giros snapshot (a completed `import_sii_giros`, no giro row) means «Al día», not «no snapshot».
    assert tat["giros"] == [] and tat["giros_total"] == 0
    assert out["sources"][0]["connected"] is True and out["contador"]["checked_at"] == out["sources"][0]["read_at"]


@needs_db
def test_a_partly_invoiced_case_keeps_its_remainder_everywhere_and_a_fully_invoiced_one_has_none(db) -> None:
    import psycopg

    from origenlab_api.v2.finance.calendario import all_movements, _load
    from origenlab_api.v2.finance.hoy import read_hoy
    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.venta import read_venta

    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set session_replication_role = replica")  # the stage walk is not under test
    cur.execute("set role origenlab_owner")
    cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                "(gen_random_uuid(), 'resto-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') returning id")
    [(operator_id,)] = cur.fetchall()
    cur.execute("insert into crm.organization (kind, name, confirmation) values ('customer', 'Instituto Resto Ficticio', 'confirmed') returning id")
    [(org_id,)] = cur.fetchall()

    def won(tag: str, net: int, terms: str | None) -> str:
        cur.execute("insert into crm.opportunity (title, stage, payment_terms, owner_operator_id, organization_id) values (%s, 'quoting', %s, %s, %s) returning id",
                    (f"Caso resto {tag}", terms, operator_id, org_id))
        [(case_id,)] = cur.fetchall()
        cur.execute("insert into crm.quote (opportunity_id, quote_number, number_origin) values (%s, %s, 'printed_historical') returning id",
                    (case_id, f"0991{tag}-26"))
        [(quote_id,)] = cur.fetchall()
        cur.execute("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                    "('gmail_message', %s, '{}'::jsonb, 'pending') returning id", (f"gmail_message:resto-{tag}",))
        [(mail_id,)] = cur.fetchall()
        cur.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, origin_source_record_id, "
                    "quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', 'historical_import', %s, now(), %s, 'CLP', 0.19, %s)",
                    (quote_id, "b" * 64, mail_id, net))
        cur.execute("update crm.opportunity set stage = 'won', closed_at = '2026-12-01 15:00+00', won_quote_id = %s, won_revision_no = 1 "
                    "where id = %s", (quote_id, case_id))
        return str(case_id)

    def doc(case_id: str, doc_type: int, folio: int, net: int) -> None:
        cur.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount, "
                    "opportunity_id, case_link) values (%s, %s, '2026-12-02', '76000000-1', 'CLIENTE RESTO SPA', %s, %s, %s, %s, 'operator')",
                    (doc_type, folio, net, round(net * 0.19), round(net * 1.19), case_id))

    a = won("a", 1_000_000, "anticipo_50_factura_30")   # total 1.190.000: only the 50 % advance is invoiced
    doc(a, 33, 987301, 500_000)
    b = won("b", 200_000, None)                           # invoiced in full
    doc(b, 33, 987302, 200_000)
    c = won("c", 200_000, None)                           # invoiced, then annulled by a nota de crédito
    doc(c, 33, 987303, 200_000)
    doc(c, 61, 987304, 200_000)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY)
    _, data = _load(repo)
    rest = {w["case_id"]: (w["amount"], w["invoiced"]) for w in data["won"]}
    assert rest == {a: (595_000, 595_000), c: (238_000, 0)}  # b is not listed; the credit note gives c back
    moves, _ = all_movements(TODAY, data, 400)
    mine = [(m["kind"], m["amount_clp"], m["estimated"]) for m in moves if m["case_id"] == a]
    assert sorted(mine) == [("factura", 595_000, False), ("saldo", 595_000, True)]  # the factura in full + the remainder once
    assert [(m["kind"], m["amount_clp"], m["estimated"]) for m in moves if m["case_id"] == b] == [("factura", 238_000, False)]  # no remainder
    # Calendario and Pronóstico read the same movements.
    assert ("saldo", 595_000) in [(m["kind"], m["amount_clp"]) for m in repo.calendario()["movements"] if m["case_id"] == a]
    assert repo.pronostico()["months"]
    # The ficha agrees: the sale's cobro timeline carries the remainder too.
    assert [s["amount"] for s in read_venta(repo, a)["timeline"] if s["kind"] == "cobro_esperado"] == [595_000, 595_000]
    out = read_hoy(repo)
    # Hoy: «ganado sin facturar» is won minus invoiced (net), not zero, and the per-sale rows add up.
    meta = out["money"]["meta"]
    assert meta["ganado_sin_facturar_total_net"] == 500_000 + 200_000
    row = next(s for s in meta["sales"] if s["case_id"] == a)
    assert (row["net"], row["facturado_net"]) == (1_000_000, 500_000)
    assert meta["ganado_net"] == meta["facturado_net"] + meta["sin_facturar_net"]
    gan = out["money"]["ganancia"]
    assert gan["ganancia_net"] == sum(r["ganancia_net"] for r in gan["rows"]) == gan["real_net"] + gan["estimado_net"]
    # Won this month with no supplier order, purchase or quote cost: listed apart, not in the profit sum.
    ganancia = out["money"]["ganancia"]
    assert {a, b, c} <= {x["case_id"] for x in ganancia["sin_costo"]} and ganancia["rows"] == [] and ganancia["ganancia_net"] == 0
    # No «anticipo expected with no factura» for a case whose advance already has its factura.
    assert not [d for d in out["tatiana"]["le_deben"] if d["case_id"] == a and d["falta_factura"]]
    assert [d["amount_clp"] for d in out["tatiana"]["le_deben"] if d["case_id"] == a] == [595_000]


def _ficha(case, org, title, neto, cost_kind, cost_neto, ganancia):
    return {"case_id": case, "org_name": org, "title": title, "sale": {"neto": neto, "iva": 0, "total": neto},
            "cost": {"kind": cost_kind, "neto": cost_neto}, "ganancia_real": ganancia}


def test_ganancia_del_mes_is_the_sum_of_the_fichas_of_the_month_split_real_and_estimated() -> None:
    month = [{"opportunity_id": c} for c in ("g1", "g2", "g3", "g4")]
    fichas = [
        _ficha("g1", "Instituto Ficticio", "Balanza", 1_000_000, "real", 600_000, 380_000),
        _ficha("g2", "Laboratorio Ficticio", "Kit", 500_000, "estimado", 350_000, 140_000),
        _ficha("g3", None, "Sin costo todavía", 300_000, "sin_costo", None, None),
        _ficha("old", None, "Won in an earlier month", 9_000_000, "real", 1, 8_999_999),
    ]
    g = ganancia_mes(month, fichas)
    assert [r["case_id"] for r in g["rows"]] == ["g1", "g2"]  # the earlier month and the case with no ficha are out
    assert g["ganancia_net"] == sum(r["ganancia_net"] for r in g["rows"]) == 520_000
    assert (g["real_net"], g["estimado_net"]) == (380_000, 140_000) and g["real_net"] + g["estimado_net"] == g["ganancia_net"]
    assert (g["venta_net"], g["pct"]) == (1_500_000, 35)  # 520 000 of 1 500 000, rounded
    # No cost at all (real or estimated): listed apart, not in the sum or in the percentage.
    assert g["sin_costo"] == [{"case_id": "g3", "label": "Sin costo todavía", "venta_net": 300_000}]


def test_ganancia_del_mes_with_nothing_sold_is_zero_not_a_division_by_zero() -> None:
    g = ganancia_mes([], [])
    assert (g["ganancia_net"], g["pct"], g["rows"], g["sin_costo"]) == (0, 0, [], [])


def test_the_cash_line_says_when_the_balance_comes_back_to_zero() -> None:
    back = series_and_cells(TODAY, [_mv("2026-12-09", 700_000, "sale", "pedido_proveedor"), _mv("2026-12-20", 900_000)])["low"]
    assert back == {"amount_clp": -700_000, "on": "2026-12-09", "day": 2, "recovers_on": "2026-12-20"}
    never = series_and_cells(TODAY, [_mv("2026-12-09", 700_000, "sale", "pedido_proveedor")])["low"]
    assert never["recovers_on"] is None and never["amount_clp"] == -700_000
    assert series_and_cells(TODAY, [_mv("2026-12-09", 5)])["low"]["recovers_on"] is None  # never below zero


def test_each_order_to_pay_carries_its_suppliers_bank_data_and_its_papers_and_ours_comes_apart() -> None:
    orders = [_order("o1", "Proveedor Ficticio — pedido 9", date(2026, 12, 2), 3_100_000), _order("o2", "Otro Proveedor", date(2026, 12, 3), 900_000)]
    payees = {"proveedor ficticio": {"id": "p1", "details": "Banco Ficticio · cuenta 0000", "version": 2},
              "nosotros": {"id": "p0", "details": "Cuenta de la empresa ···0000", "version": 1}}
    doc = {"id": "d1", "kind": "oc", "filename": "pedido.pdf", "content_type": "application/pdf", "byte_size": 10, "attached_at": "2026-12-02T10:00:00", "attached_by": "Uno"}
    seb = _compose(orders, MOVES, payees=payees, order_documents={"o1": [doc]})["sebastian"]
    first, other = seb["transferir"]
    assert (first["supplier_key"], first["payee"]) == ("proveedor ficticio", payees["proveedor ficticio"])
    assert (other["supplier_key"], other["payee"]) == ("otro proveedor", None)
    assert first["parts"][0]["documents"] == [doc] and other["parts"][0]["documents"] == []
    assert seb["nosotros"] == payees["nosotros"]
