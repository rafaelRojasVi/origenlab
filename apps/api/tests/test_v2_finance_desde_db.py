"""«Mi plata» counts from the day the partners' agreement starts (the first `crm.partner_rule`), against PostgreSQL (opt-in: `ORIGENLAB_V2_TEST_DSN`).
Own module so its rule row (append-only) does not reach other tests. Fictitious names and amounts only."""

from __future__ import annotations

from datetime import date

import psycopg

from origenlab_api.v2.finance.reads import FinanceReadRepository
from origenlab_api.v2.finance.commands import (
    SET_PARTNER_RULE,
    UPSERT_EXPENSE,
    UPSERT_PARTNER_TRANSFER,
    SetPartnerRuleBody,
    UpsertExpenseBody,
    UpsertPartnerTransferBody,
)

from test_v2_finance_links_db import _owner, _run, _won_case, db, needs_db, runtime_dsn, world  # noqa: F401

TODAY = date(2026, 12, 20)


def _figures(world):
    from origenlab_api.v2.finance.mi_plata import read_mi_plata
    from origenlab_api.v2.finance.reparto import reparto_period, reparto_total

    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    mi, total, nov = read_mi_plata(repo), reparto_total(repo), reparto_period(repo, "2026-11")
    return mi, total, nov


@needs_db
def test_the_totals_start_at_the_first_rule_day_and_month_reads_do_not_move(world) -> None:
    case = _won_case(world, world["tag"][:6])
    [(inv,)] = _owner(world["db"], "insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount, opportunity_id, case_link) "
                                   "values (33, 7001, date '2026-11-05', '76000000-1', 'CLIENTE FICTICIO SPA', 2000000, 380000, 2380000, %s, 'operator') returning id::text", case)
    for day, amount in (("2026-11-20", 1_000_000), ("2026-12-10", 500_000)):
        _owner(world["db"], "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, %s::date, %s, %s)", inv, day, amount, world["op"])
    for month, amount in ((date(2026, 11, 1), 100_000), (date(2026, 12, 1), 40_000)):
        _run(world, UPSERT_EXPENSE, UpsertExpenseBody(month=month, category="servidores", amount_clp=amount, note="gasto"))
    for partner, on, amount in (("sebastian", date(2026, 11, 10), 30_000), ("sebastian", date(2026, 12, 10), 20_000),
                                ("tatiana", date(2026, 11, 12), 7_000), ("tatiana", date(2026, 12, 11), 3_000)):
        _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(partner=partner, direction="out", transferred_on=on, amount_clp=amount, note="pago"))

    mi, total, nov = _figures(world)  # no rule: everything counts, as before
    assert mi["desde"] is None and total["desde"] is None
    assert (total["entro"], total["gastos_registrados"], mi["figures"]["te_volvio"], mi["tatiana"]["retiros"]) == (1_500_000, 140_000, 50_000, 10_000)
    assert all(t["cuenta"] for t in mi["transfers"])

    # split 0.5 and rent 0 (= not set, read as 100 %) are what no rule means: the numbers do not move; the rent amount etc. only feed the display
    _run(world, SET_PARTNER_RULE, SetPartnerRuleBody(valid_from=date(2026, 12, 2), rule_name="actual_50_50", arriendo_clp=500_000, split_pct=0.5, arriendo_pct_empresa=0, note="inicio"))
    mi2, total2, nov2 = _figures(world)
    assert mi2["desde"] == "2026-12-02" and total2["desde"] == "2026-12-02"
    assert (total2["entro"], total2["gastos_registrados"], mi2["figures"]["te_volvio"], mi2["tatiana"]["retiros"]) == (500_000, 40_000, 20_000, 3_000)
    assert {t["date"]: t["cuenta"] for t in mi2["transfers"]} == {"2026-11-10": False, "2026-11-12": False, "2026-12-10": True, "2026-12-11": True}
    assert len(mi2["transfers"]) == 4  # the older ones stay listed
    assert (total2["split_pct"], total2["gastos"]) == (0.5, 40_000)
    assert {k: v for k, v in nov2.items() if k != "month"} == {k: v for k, v in nov.items() if k != "month"}  # a month read is byte-for-byte what it was
    assert nov2["entro"] == 1_000_000


@needs_db
def test_a_transfer_from_before_the_start_is_cash_in_caja_but_in_no_mi_plata_figure(world) -> None:
    import pytest

    from origenlab_api.v2.finance.caja import read_caja

    with pytest.raises(Exception):  # noqa: B017 - pydantic's 422: not a boolean
        UpsertPartnerTransferBody(partner="sebastian", direction="out", transferred_on=date(2026, 12, 3), amount_clp=10, before_start="maybe", note="x")
    _run(world, SET_PARTNER_RULE, SetPartnerRuleBody(valid_from=date(2026, 12, 1), rule_name="actual_50_50", arriendo_clp=500_000, split_pct=0.5, arriendo_pct_empresa=0, note="inicio"))
    new = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(partner="sebastian", direction="out", transferred_on=date(2026, 12, 3), amount_clp=77_000, note="pago"))
    base = _figures(world)[0]["figures"]["te_volvio"] - 77_000  # other tests' transfers share this module's database
    assert _figures(world)[0]["figures"]["te_volvio"] == base + 77_000  # a new transfer counts unless marked
    edit = dict(transfer_id=new["transfer_id"], partner="sebastian", direction="out", transferred_on=date(2026, 12, 3), amount_clp=77_000, note="de antes")
    marked = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(expected_version=new["version"], before_start=True, **edit))
    assert marked["version"] == new["version"] + 1  # an edit that changes only the flag is a real change
    mi = _figures(world)[0]
    assert mi["figures"]["te_volvio"] == base
    assert [(t["cuenta"], t["antes_del_inicio"]) for t in mi["transfers"] if t["id"] == new["transfer_id"]] == [(False, True)]
    caja = read_caja(FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY), date(2026, 12, 1))["items"]
    assert any(i["sale"] == 77_000 for i in caja)  # the money left the bank: still cash
    kept = _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(expected_version=marked["version"], **edit | {"note": "otra"}))
    assert {t["id"]: t for t in _figures(world)[0]["transfers"]}[new["transfer_id"]]["antes_del_inicio"] is True and kept["version"] == marked["version"] + 1  # None keeps what is stored


@needs_db
def test_a_partner_a_withdrawal_is_in_caja_but_not_a_gasto(world) -> None:
    from origenlab_api.v2.finance.caja import read_caja
    from origenlab_api.v2.finance.gastos import read_gastos

    _run(world, UPSERT_PARTNER_TRANSFER, UpsertPartnerTransferBody(partner="tatiana", direction="out", transferred_on=date(2026, 12, 4), amount_clp=88_000, note="retiro"))
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    assert any(i["label"] == "Retiro de Tatiana" and i["sale"] == 88_000 for i in read_caja(repo, date(2026, 12, 1))["items"])  # the bank lost it
    rows = read_gastos(repo, "2026-12")["rows"]
    assert not any(r["total"] == 88_000 or r["kind"] == "retiro" for r in rows)  # but the company did not spend it


@needs_db
def test_a_credit_note_marked_personal_leaves_gastos_but_not_the_register_or_iva(world) -> None:
    import uuid

    from origenlab_api.v2.finance.commands import RECLASSIFY_PURCHASE, ReclassifyPurchaseBody
    from origenlab_api.v2.finance.gastos import read_compras, read_gastos
    from origenlab_api.v2.finance.iva import read_iva
    from test_v2_finance_links_db import _refused

    folio = 700_000 + uuid.uuid4().int % 99_999
    [(doc,)] = _owner(world["db"], "insert into crm.purchase_document (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, "
                                   "total_amount, classification, source_file_sha256) values (61, '76543210-K', 'Tienda Ficticia SpA', %s, date '2026-11-10', "
                                   "10000, 1900, 11900, 'nota_credito', repeat('0', 64)) returning id::text", folio)
    repo = FinanceReadRepository(psycopg.connect, runtime_dsn(world["db"]), clock=lambda: TODAY)
    in_gastos = lambda: any(doc in r["refs"]["purchase_document_ids"] for r in read_gastos(repo, None)["rows"])  # noqa: E731
    in_compras = lambda: any(r["folio"] == folio for r in read_compras(repo, None)["rows"])  # noqa: E731
    mark = lambda to: _run(world, RECLASSIFY_PURCHASE, ReclassifyPurchaseBody(purchase_document_id=doc, classification=to, note="compra personal"))  # noqa: E731
    iva_before = read_iva(repo)["months"]
    assert in_gastos() and in_compras()
    assert mark("personal")["previous_classification"] == "nota_credito"
    assert not in_gastos() and in_compras()  # out of Gastos, still in the SII register
    assert read_iva(repo)["months"] == iva_before  # the SII still counts it
    assert mark("nota_credito")["classification"] == "nota_credito" and in_gastos()
    assert _refused(world, RECLASSIFY_PURCHASE, ReclassifyPurchaseBody(purchase_document_id=doc, classification="gasto", note="no")) == (409, "purchase_document_not_reclassifiable")
    case = _won_case(world, world["tag"][:6])  # a document assigned to a sale cannot become personal
    _owner(world["db"], "update crm.purchase_document set opportunity_id = %s where id = %s", case, doc)
    assert _refused(world, RECLASSIFY_PURCHASE, ReclassifyPurchaseBody(purchase_document_id=doc, classification="personal", note="no")) == (409, "purchase_document_has_allocations")
