"""«Gastos» and «Facturas de compra»: the pure builders (`v2/finance/gastos.py`). Fictitious names and amounts only.

Every outflow appears once; the same purchase kept as a supplier order and as an SII document is ONE row naming both.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal

from origenlab_api.v2.finance.gastos import compras, gastos, period_bounds

C1, C2 = "c1", "c2"
PAID = date(2026, 11, 6)


def _order(oid, supplier="Proveedor Uno", amount=119_000, currency="CLP", amount_clp=None, case=C1, paid_by=None, day=3, paid_on=None, is_estimate=False):
    return {"id": oid, "is_estimate": is_estimate, "version": 1, "supplier_name": supplier, "ordered_on": date(2026, 11, day), "paid_on": paid_on,
            "amount_original": amount, "currency": currency, "amount_clp": amount if amount_clp is None and currency == "CLP" else amount_clp,
            "paid_by": paid_by, "opportunity_id": case, "case_title": {C1: "Balanza", C2: "Estufa"}.get(case), "notes": None}


def _doc(did, cls="mercaderia", supplier="Proveedor Uno", folio=10, neto=100_000, iva=19_000, exento=0, doc_type=33, case=C1, expense_id=None,
         day=5, cases=()):
    return {"id": did, "doc_type": doc_type, "supplier_rut": "76111111-1", "supplier_name": supplier, "folio": folio,
            "issued_on": date(2026, 11, day), "exempt_amount": exento, "net_amount": neto, "vat_recoverable": iva, "vat_non_recoverable": 0,
            "total_amount": neto + iva + exento, "classification": cls, "opportunity_id": case, "expense_id": expense_id,
            "case_title": {C1: "Balanza", C2: "Estufa"}.get(case), "alloc_cases": list(cases)}


def _expense(eid, amount=45_000, source="manual", paid_by=None, month=date(2026, 11, 1), category="servidores"):
    return {"id": eid, "version": 1, "month": month, "category": category, "amount_clp": amount, "paid_by": paid_by, "notes": None,
            "source": source, "external_ref": None}


GIRO = {"id": "g1", "folio": 77, "period": date(2026, 10, 1), "form": 29, "issued_on": date(2026, 11, 12), "due_on": date(2026, 11, 28),
        "balance": 300_000, "status": "vigente", "convenio": None}
DOCFILE = {"id": "f1", "subject_kind": "supplier_order", "subject_id": "o1", "kind": "factura", "original_filename": "f.pdf",
           "content_type": "application/pdf", "byte_size": 9, "attached_at": datetime(2026, 11, 6, tzinfo=timezone.utc), "attached_by_name": "Operadora Uno"}


def _alloc(target_kind, target_id, amount, transfer="t1"):
    return {"id": f"a-{target_id}", "transfer_id": transfer, "transfer_date": date(2026, 11, 9), "amount_clp": amount,
            "target_kind": target_kind, "target_id": target_id}


def _build(orders=(), docs=(), expenses=(), giros=(), allocs=(), files=(), period="2026-11", links=(), shares=()):
    return gastos(list(orders), list(docs), list(expenses), list(giros), list(allocs), list(files), period_bounds(period), list(links),
                  list(shares))


def _share(doc_id, case, share, before=0):
    """One live `purchase_allocation` row as `venta.DOC_SHARES_SQL` returns it."""
    return {"document_id": doc_id, "case_id": case, "case_title": {C1: "Balanza", C2: "Estufa"}[case], "share": Decimal(str(share)),
            "share_before": Decimal(str(before))}


def test_a_period_is_a_month_or_a_year() -> None:
    assert period_bounds("2026-11") == (date(2026, 11, 1), date(2026, 12, 1))
    assert period_bounds("2026-12") == (date(2026, 12, 1), date(2027, 1, 1))
    assert period_bounds("2026") == (date(2026, 1, 1), date(2027, 1, 1))
    assert period_bounds(None) is None


def test_a_purchase_kept_as_an_order_and_an_sii_document_is_one_row_with_both_references() -> None:
    out = _build([_order("o1")], [_doc("d1")], allocs=[_alloc("supplier_order", "o1", 30_000)], files=[DOCFILE])
    [row] = out["rows"]
    assert row["kind"] == "caso" and row["refs"] == {"supplier_order_id": "o1", "purchase_document_ids": ["d1"], "expense_id": None,
                                                     "tax_giro_id": None, "transfer_id": None, "invoice_cession_id": None}
    assert (row["neto"], row["iva"], row["exento"], row["total"]) == (100_000, 19_000, 0, 119_000)  # the document's, not a calculation
    assert (row["allocated_clp"], row["pending_clp"]) == (30_000, 89_000)
    assert row["case"] == {"id": C1, "title": "Balanza", "org_name": None} and [d["filename"] for d in row["documents"]] == ["f.pdf"]
    assert len(out["rows"]) == 1


def test_an_order_without_a_document_is_netted_with_iva_a_foreign_one_has_none_and_nothing_unknown_is_invented() -> None:
    out = _build([_order("o1", amount=119_000), _order("o2", supplier="Proveedor Dos", amount=1_000, currency="USD", amount_clp=900_000, case=C2),
                  _order("o3", supplier="Proveedor Tres", amount=500, currency="USD", amount_clp=None, case=C2)])
    by = {r["refs"]["supplier_order_id"]: r for r in out["rows"]}
    assert (by["o1"]["neto"], by["o1"]["iva"], by["o1"]["total"], by["o1"]["amount_kind"]) == (100_000, 19_000, 119_000, "calculado")
    assert (by["o2"]["neto"], by["o2"]["iva"], by["o2"]["total"], by["o2"]["currency"], by["o2"]["amount_original"]) == (900_000, 0, 900_000, "USD", 1_000)
    assert (by["o3"]["neto"], by["o3"]["iva"], by["o3"]["total"]) == (None, None, None)  # no pesos known: «sin dato»


def test_unmatched_documents_are_their_own_rows_and_a_nota_de_credito_is_negative() -> None:
    out = _build(docs=[_doc("d2", "flete", "Courier Ficticio", 5, 50_000, 9_500), _doc("d3", "nota_credito", "Proveedor Uno", 11, 10_000, 1_900, doc_type=61)])
    rows = {r["refs"]["purchase_document_ids"][0]: r for r in out["rows"]}
    assert (rows["d2"]["total"], rows["d2"]["supplier"]) == (59_500, "Courier Ficticio")
    assert (rows["d3"]["neto"], rows["d3"]["iva"], rows["d3"]["total"]) == (-10_000, -1_900, -11_900)


def test_an_sii_expense_is_one_row_with_its_document_and_a_manual_one_has_no_iva_to_show() -> None:
    d4 = _doc("d4", "gasto", "Inmobiliaria Ficticia", 290, neto=0, iva=0, exento=875_000, case=None, expense_id="e1", day=1)
    out = _build(docs=[d4], expenses=[_expense("e1", 875_000, "sii_purchase", month=date(2026, 11, 1), category="arriendo"), _expense("e2", 45_000)])
    by = {r["refs"]["expense_id"]: r for r in out["rows"]}
    assert len(out["rows"]) == 2
    assert (by["e1"]["exento"], by["e1"]["total"], by["e1"]["refs"]["purchase_document_ids"], by["e1"]["source"]) == (875_000, 875_000, ["d4"], "sii")
    assert (by["e2"]["neto"], by["e2"]["iva"], by["e2"]["total"], by["e2"]["source"], by["e2"]["date"]) == (None, None, 45_000, "manual", "2026-11-01")
    assert all(r["kind"] == "empresa" for r in out["rows"])


def test_an_expense_row_carries_its_category_withholding_and_sin_iva_so_an_edit_does_not_reset_them() -> None:
    honorarios = {**_expense("e1", 100_000, category="honorarios"), "retencion_clp": 13_750, "sin_iva": True}
    by = {r["refs"]["expense_id"]: r for r in _build(expenses=[honorarios, _expense("e2")])["rows"]}
    assert (by["e1"]["categoria"], by["e1"]["retencion_clp"], by["e1"]["sin_iva"]) == ("honorarios", 13_750, True)
    assert (by["e2"]["categoria"], by["e2"]["retencion_clp"], by["e2"]["sin_iva"]) == ("servidores", None, False)


def test_giros_are_impuestos_and_the_period_filters_by_the_row_date() -> None:
    out = _build(giros=[GIRO], orders=[_order("o9", day=3)])
    assert sorted(r["kind"] for r in out["rows"]) == ["caso", "impuesto"]
    giro = next(r for r in out["rows"] if r["kind"] == "impuesto")
    assert (giro["total"], giro["date"], giro["source"], giro["refs"]["tax_giro_id"]) == (300_000, "2026-11-28", "tgr", "g1")
    assert [r["kind"] for r in _build(giros=[GIRO], period="2026-10")["rows"]] == []
    assert len(_build(giros=[GIRO], period="2026")["rows"]) == 1
    assert len(_build(giros=[GIRO], period=None)["rows"]) == 1


def test_totals_keep_neto_exento_iva_and_total_apart_and_count_what_has_no_data() -> None:
    out = _build([_order("o1")], [_doc("d1")], [_expense("e2", 45_000)], [GIRO])
    t = out["totals"]["caso"]
    assert (t["neto"], t["iva"], t["total"], t["count"]) == (100_000, 19_000, 119_000, 1)
    e = out["totals"]["empresa"]
    assert (e["neto"], e["total"], e["sin_dato"]) == (0, 45_000, 1)
    assert out["totals"]["all"]["total"] == 119_000 + 45_000 + 300_000


def test_compras_lists_each_sii_document_once_with_the_order_and_expense_it_matches() -> None:
    d4 = _doc("d4", "gasto", "Inmobiliaria Ficticia", 290, neto=0, iva=0, exento=875_000, case=None, expense_id="e1", day=1)
    out = compras([_order("o1")], [_doc("d1"), d4], [], period_bounds("2026-11"))
    rows = {r["id"]: r for r in out["rows"]}
    assert (rows["d1"]["supplier_order_id"], rows["d1"]["total"], rows["d1"]["classification"]) == ("o1", 119_000, "mercaderia")
    assert (rows["d4"]["expense_id"], rows["d4"]["exento"]) == ("e1", 875_000)
    assert out["totals"]["total"] == 119_000 + 875_000 and out["totals"]["neto"] == 100_000


# -- the person's links decide what the guess only supposes --------------------------------------------------------

def _lnk(order_id, doc_id, kind, link_id=None):
    return {"id": link_id or f"l-{order_id}-{doc_id}", "supplier_order_id": order_id, "purchase_document_id": doc_id, "kind": kind}


def test_a_linked_invoice_merges_into_its_order_even_when_the_supplier_name_differs_and_says_it_was_linked() -> None:
    out = _build([_order("o1")], [_doc("d1", supplier="Otra Razón Ltda")], links=[_lnk("o1", "d1", "factura")])
    [row] = out["rows"]
    assert (row["match"], row["total"], row["refs"]["purchase_document_ids"]) == ("enlace", 119_000, ["d1"])
    assert row["links"] == [{"id": "l-o1-d1", "kind": "factura", "supplier_order_id": "o1", "purchase_document_id": "d1"}]
    assert out["reviews"] == []


def test_a_guessed_merge_is_marked_and_offered_for_review_with_both_ids() -> None:
    out = _build([_order("o1")], [_doc("d1")])
    [row] = out["rows"]
    assert row["match"] == "supuesto" and out["reviews"] == [
        {"order_id": "o1", "purchase_document_id": "d1", "supplier": "Proveedor Uno", "order_total": 119_000, "document_total": 119_000, "folio": 10}]


def test_a_not_the_same_decision_keeps_two_rows_and_stops_the_review() -> None:
    out = _build([_order("o1")], [_doc("d1")], links=[_lnk("o1", "d1", "distinta")])
    assert sorted(r["refs"]["supplier_order_id"] is not None for r in out["rows"]) == [False, True] and len(out["rows"]) == 2
    assert out["reviews"] == [] and all(r["match"] is None for r in out["rows"])
    assert out["totals"]["caso"]["total"] == 119_000 + 119_000


def test_one_invoice_linked_to_two_orders_counts_once() -> None:
    out = _build([_order("o1", amount=59_500), _order("o2", amount=59_500)], [_doc("d1")],
                 links=[_lnk("o1", "d1", "factura"), _lnk("o2", "d1", "factura")])
    assert out["totals"]["caso"]["total"] == 119_000 and out["totals"]["caso"]["count"] == 1  # the 0-peso «incluido» row is not counted
    by = {r["refs"]["supplier_order_id"]: r for r in out["rows"]}
    assert by["o2"]["amount_kind"] == "incluido" and by["o2"]["refs"]["purchase_document_ids"] == ["d1"]


def test_a_customs_link_keeps_both_outflows_and_shows_the_link_on_each() -> None:
    din = _doc("d9", "importacion", "Aduana Ficticia", 1234567, neto=900_000, iva=171_000, doc_type=914)
    out = _build([_order("o1", currency="USD", amount=1_000, amount_clp=950_000)], [din], links=[_lnk("o1", "d9", "aduana")])
    assert len(out["rows"]) == 2 and all(r["links"] and r["links"][0]["kind"] == "aduana" for r in out["rows"])


# -- a document of a case reaches Gastos through its allocation (the document itself carries no case) ------------------

def test_an_allocated_document_and_the_order_it_restates_are_one_row_in_the_orders_case() -> None:
    out = _build([_order("o1")], [_doc("d1", case=None)], shares=[_share("d1", C1, 1)])
    [row] = out["rows"]
    assert row["refs"]["supplier_order_id"] == "o1" and row["refs"]["purchase_document_ids"] == ["d1"]
    assert (row["total"], row["case"]) == (119_000, {"id": C1, "title": "Balanza", "org_name": None})
    assert out["totals"]["all"]["total"] == 119_000 and out["reviews"][0]["purchase_document_id"] == "d1"


def test_an_allocated_document_without_an_order_shows_its_case() -> None:
    out = _build(docs=[_doc("d1", "flete", case=None)], shares=[_share("d1", C2, 1)])
    [row] = out["rows"]
    assert (row["kind"], row["case"]) == ("caso", {"id": C2, "title": "Estufa", "org_name": None})


def test_a_shared_document_is_one_row_per_case_that_adds_up_to_the_document_to_the_peso() -> None:
    d = _doc("d1", "flete", neto=100_001, iva=19_000, exento=3, case=None)
    out = _build(docs=[d], shares=[_share("d1", C1, "0.3333"), _share("d1", C2, "0.6667", "0.3333")])
    rows = sorted(out["rows"], key=lambda r: r["case"]["id"])
    assert [r["case"]["id"] for r in rows] == [C1, C2] and len({r["id"] for r in rows}) == 2
    for r in rows:
        assert r["neto"] + r["exento"] + r["iva"] == r["total"]
    assert [sum(r[k] for r in rows) for k in ("neto", "exento", "iva", "total")] == [100_001, 3, 19_000, 119_004]
    assert out["totals"]["all"]["total"] == 119_004


def test_a_document_only_partly_allocated_keeps_the_rest_as_a_row_with_no_case() -> None:
    out = _build(docs=[_doc("d1", "flete", case=None)], shares=[_share("d1", C1, "0.25")])
    assert sorted((r["case"] or {}).get("id") or "" for r in out["rows"]) == ["", C1]
    assert sum(r["total"] for r in out["rows"]) == 119_000


def test_a_shared_document_linked_to_one_order_per_case_gives_each_order_its_share() -> None:
    din = _doc("d9", "importacion", "Aduana Ficticia", 1234567, neto=1_000_000, iva=190_000, doc_type=914, case=None)
    out = _build([_order("o1", currency="USD", amount=500, amount_clp=480_000, case=C1), _order("o2", supplier="Otro", currency="USD", amount=500,
                  amount_clp=480_000, case=C2)], [din], links=[_lnk("o1", "d9", "factura"), _lnk("o2", "d9", "factura")],
                 shares=[_share("d9", C1, "0.5"), _share("d9", C2, "0.5", "0.5")])
    by = {r["refs"]["supplier_order_id"]: r for r in out["rows"]}
    assert (by["o1"]["total"], by["o2"]["total"]) == (595_000, 595_000) and out["totals"]["all"]["total"] == 1_190_000
    assert by["o1"]["case"]["id"] == C1 and by["o2"]["case"]["id"] == C2


def test_an_invoice_that_only_resembles_an_order_does_not_replace_it_the_ventas_rule() -> None:
    out = _build([_order("o1", amount=119_000)], [_doc("d1", neto=500_000, iva=95_000)])
    assert len(out["rows"]) == 2 and out["reviews"] == []


def test_money_split_to_an_allocated_document_counts_on_each_of_its_rows() -> None:
    out = _build(docs=[_doc("d1", "flete", case=None)], shares=[_share("d1", C1, "0.5"), _share("d1", C2, "0.5", "0.5")],
                 allocs=[_alloc("purchase_document", "d1", 60_000)])
    assert sorted(r["allocated_clp"] for r in out["rows"]) == [30_000, 30_000]


def test_compras_names_the_case_of_an_allocated_document() -> None:
    out = compras([_order("o1")], [_doc("d1", case=None)], [], period_bounds("2026-11"), shares=[_share("d1", C1, 1)])
    [row] = out["rows"]
    assert (row["case"], row["supplier_order_id"]) == ({"id": C1, "title": "Balanza", "org_name": None}, "o1")
    assert row["cases"] == [{"id": C1, "title": "Balanza", "org_name": None, "share": 1.0}]


# -- who paid, the totals line and the client name ----------------------------------------------------------------------

def test_nobody_chose_is_null_and_the_totals_count_it_apart_from_each_payer_without_a_period() -> None:
    out = _build([_order("o1", paid_by=None, paid_on=PAID), _order("o2", supplier="Dos", amount=238_000, paid_by="partner_b", case=C2, paid_on=PAID)],
                 expenses=[_expense("e1", paid_by="partner_b"), _expense("e2", 10_000, paid_by="partner_a"), _expense("e3", 7_000, paid_by=None)],
                 giros=[GIRO], period=None)
    assert {r["refs"]["supplier_order_id"]: r["paid_by"] for r in out["rows"] if r["refs"]["supplier_order_id"]} == {"o1": None, "o2": "sebastian"}
    t = out["totals"]
    assert t["total"] == t["all"]["total"] == 119_000 + 238_000 + 45_000 + 10_000 + 7_000 + 300_000 and t["count"] == 6
    assert t["paid_by"] == {"sebastian": {"total": 238_000 + 45_000, "count": 2}, "tatiana": {"total": 10_000, "count": 1},
                            "sin_dato": {"total": 119_000 + 7_000, "count": 2}}  # a giro has no payer to choose; no «empresa» key
    assert sum(v["total"] for v in t["paid_by"].values()) == t["total"] - 300_000


def test_a_case_carries_the_client_name() -> None:
    o = {**_order("o1"), "org_name": "Instituto Ficticio"}
    [row] = _build([o])["rows"]
    assert row["case"] == {"id": C1, "title": "Balanza", "org_name": "Instituto Ficticio"}


# -- who paid in pesos, and what is money actually spent ---------------------------------------------------------------

def test_a_split_makes_that_part_sebastians_on_the_row_and_the_rest_follows_paid_by() -> None:
    out = _build([_order("o1", paid_by="partner_a", paid_on=PAID), _order("o2", supplier="Dos", paid_on=PAID), _order("o3", supplier="Tres", paid_by="partner_b", paid_on=PAID)],
                 allocs=[_alloc("supplier_order", "o1", 30_000), _alloc("supplier_order", "o2", 19_000)])
    by = {r["refs"]["supplier_order_id"]: r["paid"] for r in out["rows"]}
    assert by["o1"] == {"sebastian": 30_000, "tatiana": 89_000, "sin_dato": 0}
    assert by["o2"] == {"sebastian": 19_000, "tatiana": 0, "sin_dato": 100_000}
    assert by["o3"] == {"sebastian": 119_000, "tatiana": 0, "sin_dato": 0}
    p = out["totals"]["paid_by"]
    assert {k: v["total"] for k, v in p.items()} == {"sebastian": 168_000, "tatiana": 89_000, "sin_dato": 100_000}
    assert sum(v["total"] for v in p.values()) == out["totals"]["total"] - 0  # a split never double counts


def test_the_buckets_mean_what_they_say_and_credit_notes_and_empty_rows_are_not_counted() -> None:
    din = _doc("d9", "importacion", "Aduana", 5001, neto=1_000_000, iva=190_000)
    din_paid = _doc("d8", "importacion", "Aduana", 5002, neto=100_000, iva=19_000)
    note = _doc("n1", "mercaderia", "Tres", 8, neto=10_000, iva=1_900, doc_type=61, case=C2)
    usd = _order("o9", "OHAUS", amount=3_054, currency="USD", amount_clp=3_100_000, day=4, is_estimate=True)
    paid = _order("o1", paid_on=date(2026, 11, 6))
    waiting = _order("o2", supplier="Dos")
    proof = {**DOCFILE, "id": "f8", "subject_kind": "purchase_document", "subject_id": "d8", "kind": "comprobante"}
    out = _build([usd, paid, waiting], [din, din_paid, note, _doc("d5", "mercaderia", "Tres", 7, case=C2)], expenses=[_expense("e1")], giros=[GIRO],
                 files=[proof])
    state = {r["id"]: (r["estado"], r["estimado"]) for r in out["rows"]}
    assert state["supplier_order_id:o9"] == ("estimado", True) and state["supplier_order_id:o1"] == ("pagado", False)
    assert state["supplier_order_id:o2"] == ("por_pagar", False) and state["purchase_document:d9"] == ("aduana", False)
    assert state["purchase_document:d8"] == ("pagado", False)  # cash really paid under a customs entry is money out
    assert state["purchase_document:d5"] == ("sin_fecha_de_pago", False) and state["expense_id:e1"] == ("sin_fecha_de_pago", False)
    assert state["tax_giro_id:g1"] == ("por_pagar", False)
    t = out["totals"]
    e = t["estado"]
    assert e["estimado"] == {"total": 3_100_000, "count": 1} and e["aduana"] == {"total": 1_190_000, "count": 1}
    assert t["notas_credito"] == {"total": -11_900, "count": 1}  # a negative adjustment inside its bucket, counted apart
    assert e["sin_fecha_de_pago"] == {"total": 119_000 - 11_900 + 45_000, "count": 2} and e["pagado"]["total"] == 119_000 + 119_000
    assert e["por_pagar"]["total"] == 119_000 + 300_000
    assert sum(v["total"] for v in e.values()) == t["total"]
    assert t["dinero_salido"]["total"] == e["pagado"]["total"] + e["sin_fecha_de_pago"]["total"]  # estimado and aduana are never in it
    assert sum(v["total"] for v in t["paid_by"].values()) == t["dinero_salido"]["total"] - 25_000 * 0  # the same rows as the money-out figure

def test_a_row_says_when_it_was_paid_and_where_that_comes_from() -> None:
    out = _build([_order("o1", paid_on=date(2026, 11, 6)), _order("o2", supplier="Dos")], expenses=[{**_expense("e1"), "paid_on": date(2026, 11, 9)}])
    by = {r["id"]: (r["paid_on"], r["paid_on_source"]) for r in out["rows"]}
    assert by == {"supplier_order_id:o1": ("2026-11-06", "a mano"), "supplier_order_id:o2": (None, None), "expense_id:e1": ("2026-11-09", "a mano")}


def test_a_purchase_document_row_also_says_who_paid_in_pesos() -> None:
    out = compras([_order("o1", paid_by="partner_a")], [_doc("d1")], [], None, [], [], [_alloc("purchase_document", "d1", 30_000)])
    [r] = out["rows"]
    assert r["paid"] == {"sebastian": 30_000, "tatiana": 89_000, "sin_dato": 0} and out["totals"]["paid_by"]["sebastian"] == {"total": 30_000, "count": 1}


def test_separar_offers_one_entry_per_purchase_with_its_case_and_pending_and_never_credit_notes_or_customs() -> None:
    from origenlab_api.v2.finance.gastos import separar_candidatos

    out = _build([_order("o1")], [_doc("d1"), _doc("n1", "mercaderia", folio=11, neto=5_000, iva=950, doc_type=61),
                                   _doc("d9", "importacion", "Aduana", 5001), _doc("d2", "mercaderia", "Otro", 12, case=None)],
                 expenses=[_expense("e1")], giros=[GIRO], allocs=[_alloc("supplier_order", "o1", 19_000)])
    got = separar_candidatos(out["rows"])
    kinds = {(c["target_kind"], c["target_id"]): c for c in got}
    assert set(kinds) == {("supplier_order", "o1"), ("purchase_document", "d2"), ("expense", "e1")}  # order+invoice once; no note, giro, customs
    assert kinds[("supplier_order", "o1")]["pending_clp"] == 100_000 and kinds[("supplier_order", "o1")]["case"]["title"] == "Balanza"
    assert kinds[("purchase_document", "d2")]["case"] is None


def test_a_factura_shared_by_several_cases_shows_sebastians_part_as_the_split_never_the_whole_document() -> None:
    sh = [_share("d1", C1, "0.5"), _share("d1", C2, "0.5", "0.5")]
    out = compras([_order("o1", paid_by="partner_b")], [_doc("d1", case=None)], [], None, [], sh, [_alloc("purchase_document", "d1", 30_000)])
    [r] = out["rows"]
    assert r["paid"] == {"sebastian": 30_000, "tatiana": 0, "sin_dato": r["total"] - 30_000} and sum(r["paid"].values()) == r["total"]
    capped = compras([], [_doc("d2", folio=11)], [], None, [], [], [_alloc("purchase_document", "d2", 119_006)])  # 6 pesos above the row
    assert capped["rows"][0]["paid"]["sebastian"] == 119_000 and sum(capped["rows"][0]["paid"].values()) == 119_000


def test_every_row_says_which_group_of_the_por_caso_view_it_belongs_to() -> None:
    din = _doc("d9", "importacion", "Aduana", 5001)
    usd = _order("o9", "OHAUS", amount=100, currency="USD", amount_clp=100_000, day=4, is_estimate=True)
    out = _build([usd, _order("o1"), _order("o3", supplier="Sin", case=None)], [din], expenses=[_expense("e1")], giros=[GIRO])
    g = {r["id"]: r["group"] for r in out["rows"]}
    assert g == {"supplier_order_id:o9": "estimado", "supplier_order_id:o1": "caso", "supplier_order_id:o3": "falta_el_caso", "purchase_document:d9": "aduana",
                 "expense_id:e1": "empresa", "tax_giro_id:g1": "impuestos"}


def test_every_command_refuses_a_boolean_or_a_string_for_an_amount_and_a_day_before_2020_or_in_the_future() -> None:
    import pytest
    from pydantic import ValidationError

    from origenlab_api.v2.finance.commands import SetPaidOnBody, UpsertExpenseBody, UpsertSupplierOrderBody

    ok = dict(month=date(2026, 11, 1), category="otros", note="x")
    for bad in (True, "100000", 1.5):
        with pytest.raises(ValidationError):
            UpsertExpenseBody(amount_clp=bad, **ok)
    for bad_day in (date(1900, 1, 1), date(2999, 1, 1)):
        with pytest.raises(ValidationError):
            UpsertExpenseBody(amount_clp=5, spent_on=bad_day, **ok)
        with pytest.raises(ValidationError):
            SetPaidOnBody(subject_kind="expense", subject_id="x", expected_version=1, paid_on=bad_day, note="x")
    with pytest.raises(ValidationError):
        UpsertSupplierOrderBody(supplier_name="P", ordered_on=date(2026, 11, 1), amount_original=True, note="x")
    with pytest.raises(ValidationError):
        UpsertExpenseBody(amount_clp=5, month=date(1900, 1, 1), category="otros", note="x")


def test_the_headline_can_leave_out_what_is_not_an_outflow_and_the_payer_counts_use_the_money_out_rows() -> None:
    din = _doc("d9", "importacion", "Aduana", 5001, neto=1_000_000, iva=190_000)
    usd = _order("o9", "OHAUS", amount=3_054, currency="USD", amount_clp=3_100_000, day=4, is_estimate=True)
    note = _doc("n1", "mercaderia", "Tres", 8, neto=10_000, iva=1_900, doc_type=61, case=C2)
    out = _build([usd, _order("o1", paid_on=date(2026, 11, 6))], [din, note, _doc("d5", "mercaderia", "Tres", 7, case=C2)])
    t = out["totals"]
    assert t["total_sin_duplicar"] == t["total"] - 1_190_000 - 3_100_000 and t["total"] == sum(r["total"] for r in out["rows"])
    assert t["aduana_iva_pagado"] == {"total": 190_000, "count": 1}
    assert max(p["count"] for p in t["paid_by"].values()) <= t["dinero_salido"]["count"]  # a credit note is not a payment in either count


def test_a_row_paid_by_date_with_no_payment_rows_is_paid_in_full_and_never_offered_to_separar() -> None:
    from origenlab_api.v2.finance.gastos import separar_candidatos

    out = _build([_order("o1", paid_on=date(2026, 11, 6)), _order("o2", supplier="Dos")])
    by = {r["id"]: r for r in out["rows"]}
    paid = by["supplier_order_id:o1"]
    assert (paid["pagado_clp"], paid["pagado_en_parte"], paid["pagado_por"]) == (paid["total"], False, "fecha_a_mano")
    assert by["supplier_order_id:o2"]["pagado_clp"] == 0 and by["supplier_order_id:o2"]["pagado_por"] is None
    assert [e["target_id"] for e in separar_candidatos(out["rows"])] == ["o2"]  # the paid one is not offered


def test_a_real_unpaid_order_in_dollars_is_a_payment_to_make_and_only_a_flagged_row_is_an_estimate() -> None:
    real = _order("o1", "Proveedor USD", amount=2_000, currency="USD", amount_clp=1_900_000)
    flagged = _order("o2", "Costo estimado de la cotización 000-26", amount=2_035, currency="USD", amount_clp=1_950_000, is_estimate=True)
    paid_flagged = _order("o3", "Costo estimado de la cotización 001-26", amount=500, currency="USD", amount_clp=480_000, is_estimate=True, paid_on=date(2026, 11, 6))
    state = {r["id"]: r["estado"] for r in _build([real, flagged, paid_flagged])["rows"]}
    assert state == {"supplier_order_id:o1": "por_pagar", "supplier_order_id:o2": "estimado", "supplier_order_id:o3": "pagado"}


def test_a_row_made_of_an_order_and_its_invoice_lists_each_file_with_the_row_it_really_hangs_on() -> None:
    on_order = {**DOCFILE, "id": "f1"}
    on_invoice = {**DOCFILE, "id": "f2", "subject_kind": "purchase_document", "subject_id": "d1", "kind": "comprobante"}
    out = _build([_order("o1")], [_doc("d1")], files=[on_order, on_invoice], links=[_lnk("o1", "d1", "factura")])
    [row] = [r for r in out["rows"] if r["refs"]["supplier_order_id"] == "o1"]
    assert row["source"] == "pedido+sii"
    assert {(d["id"], d["subject_kind"], d["subject_id"]) for d in row["documents"]} == {("f1", "supplier_order", "o1"), ("f2", "purchase_document", "d1")}
