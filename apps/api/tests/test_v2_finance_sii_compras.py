"""The SII «Registro de Compras» reader (`v2/finance/sii_compras.py`). Fictitious rows only."""

from __future__ import annotations

from datetime import date

import pytest

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import EXPENSE_CATEGORIES
from origenlab_api.v2.finance.sii_compras import CATEGORY_KEYWORDS, classify, parse_purchase_register

HEADER = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Fecha Recepcion;Fecha Acuse;"
          "Monto Exento;Monto Neto;Monto IVA Recuperable;Monto Iva No Recuperable;Codigo IVA No Rec.;Monto Total;"
          "Monto Neto Activo Fijo")


def _row(nro, doc_type, rut, name, folio, day, total):
    return f"{nro};{doc_type};Del Giro;{rut};{name};{folio};{day};{day} 10:00:00;;0;0;0;0;;{total};0"


def _file(*rows: str, encoding="latin-1") -> bytes:
    return ("\n".join([HEADER, *rows]) + "\n").encode(encoding)


def test_one_expense_per_document_with_ref_month_and_notes() -> None:
    parsed = parse_purchase_register(_file(
        _row(1, 33, "76.543.210-K", "Inmobiliaria Ficticia SpA", 98765, "09/10/2026", 450000),
        _row(2, 33, "76543211-8", "Courier Ficticio Ltda", 11, "31/10/2026", 30000),
    ))
    (rent,) = parsed.expenses
    assert rent.external_ref == "33:76543210-K:98765"
    assert (rent.month, rent.amount_clp, rent.category) == (date(2026, 10, 1), 450000, "arriendo")
    assert rent.notes == "Inmobiliaria Ficticia SpA · folio 98765 · tipo 33"
    # The courier carried imported goods: their cost, not a gasto.
    assert parsed.skipped == [{"line": 3, "external_ref": "33:76543211-8:11", "reason": "mercaderia_o_flete"}]


def test_latin1_names_decode_and_credit_notes_zero_totals_and_repeats_are_reported() -> None:
    parsed = parse_purchase_register(_file(
        _row(1, 33, "76543210-K", "Cámara Ficticia SpA", 1, "05/10/2026", 1000),
        _row(2, 61, "76543210-K", "Cámara Ficticia SpA", 2, "06/10/2026", 500),
        _row(3, 33, "76543210-K", "Cámara Ficticia SpA", 3, "07/10/2026", 0),
        _row(4, 33, "76543210-K", "Cámara Ficticia SpA", 1, "05/10/2026", 1000),
    ))
    assert [e.external_ref for e in parsed.expenses] == ["33:76543210-K:1"]
    assert "Cámara" in parsed.expenses[0].notes
    assert [s["reason"] for s in parsed.skipped] == ["nota_de_credito", "monto_no_positivo", "repetido_en_el_archivo"]


def test_classification_table_only_names_allowed_categories_and_leaves_goods_out() -> None:
    assert {c for c, _ in CATEGORY_KEYWORDS} <= EXPENSE_CATEGORIES
    assert classify("Servicios de Software Ficticio") == "software"
    assert classify("Distribuidora de Equipos Ficticia") is None
    assert classify("Agencia de Aduanas Ficticia") is None
    assert classify("Panadería Ficticia") == "otros"
    # A customs import declaration (914) is goods' cost whatever the supplier column says.
    parsed = parse_purchase_register(_file(_row(1, 914, "76543210-K", "null", 5, "05/10/2026", 9000)))
    assert parsed.expenses == [] and parsed.skipped[0]["reason"] == "mercaderia_o_flete"


def test_refuses_the_sales_register_and_other_files() -> None:
    with pytest.raises(CommandRefused, match="VENTAS"):
        parse_purchase_register(b"Nro;Tipo Doc;Rut cliente;Folio\n")
    with pytest.raises(CommandRefused, match="Faltan columnas"):
        parse_purchase_register(b"Nro;Algo\n1;2\n")


def test_a_malformed_csv_row_is_refused_as_an_invalid_file() -> None:
    bad = ("Nro;Tipo Doc;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Total\n"
           '1;33;76543210-K;Ficticia\rSpA;5;05/10/2026;100\n').encode()
    with pytest.raises(CommandRefused, match="CSV"):
        parse_purchase_register(bad)


def test_every_document_is_kept_with_its_iva_and_a_classification() -> None:
    header = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;"
              "Monto IVA Recuperable;Monto Iva No Recuperable;Monto Total\n")
    rows = ("1;33;Del Giro;76543210-K;Distribuidora de Equipos Ficticia;7;05/10/2026;0;1000;190;0;1190\n"
            "2;61;Del Giro;76543210-K;Distribuidora de Equipos Ficticia;8;06/10/2026;0;100;19;0;119\n"
            "3;33;Del Giro;76543211-8;Courier Ficticio Ltda;9;07/10/2026;0;200;38;0;238\n"
            "4;914;Del Giro;76543212-6;null;10;08/10/2026;0;5000;950;0;5950\n"
            "5;33;Del Giro;76543213-4;Panadería Ficticia;11;09/10/2026;50;100;19;3;172\n")
    docs = parse_purchase_register((header + rows).encode("latin-1")).documents
    assert [(d.folio, d.classification, d.vat_recoverable) for d in docs] == [
        (7, "mercaderia", 190), (8, "nota_credito", 19), (9, "flete", 38), (10, "importacion", 950),
        (11, "gasto", 19)]
    assert (docs[4].exempt_amount, docs[4].net_amount, docs[4].vat_non_recoverable, docs[4].total_amount) == (50, 100, 3, 172)


def test_a_file_without_the_vat_columns_stores_no_purchase_document() -> None:
    bare = ("Nro;Tipo Doc;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Total\n"
            "1;33;76543210-K;Inmobiliaria Ficticia SpA;5;05/10/2026;450000\n").encode()
    parsed = parse_purchase_register(bare)
    assert parsed.documents == [] and len(parsed.expenses) == 1


def test_a_gasto_costs_its_neto_plus_the_iva_it_cannot_recover_not_the_recoverable_iva() -> None:
    header = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;"
              "Monto IVA Recuperable;Monto Iva No Recuperable;Monto Total\n")
    rows = ("1;33;Del Giro;76543210-K;Panadería Ficticia;11;09/10/2026;0;1000;190;0;1190\n"
            "2;33;Del Giro;76543211-8;Panadería Ficticia;12;09/10/2026;0;1000;0;190;1190\n")
    parsed = parse_purchase_register((header + rows).encode("latin-1"))
    assert [e.amount_clp for e in parsed.expenses] == [1000, 1190]


@pytest.mark.parametrize("total", ["1250.5", "1.5", "12,5"])
def test_an_amount_that_is_not_whole_pesos_in_a_chilean_format_is_refused(total: str) -> None:
    with pytest.raises(CommandRefused):
        parse_purchase_register(_file(_row(1, 33, "76.111.111-1", "Proveedor Ficticio", 10, "05/11/2026", total)))


def test_thousands_dots_are_still_read() -> None:
    f = parse_purchase_register(_file(_row(1, 33, "76.111.111-1", "Proveedor Ficticio", 10, "05/11/2026", "1.250")))
    assert f.expenses[0].amount_clp == 1250


def test_the_iva_of_an_activo_fijo_is_recoverable_iva() -> None:
    header = ("Nro;Tipo Doc;Tipo Compra;RUT Proveedor;Razon Social;Folio;Fecha Docto;Monto Exento;Monto Neto;"
              "Monto IVA Recuperable;Monto Iva No Recuperable;Monto Total;Monto Neto Activo Fijo;IVA Activo Fijo\n")
    row = "1;33;Del Giro;76543210-K;Panadería Ficticia;11;09/10/2026;0;0;0;0;119000;100000;19000\n"
    parsed = parse_purchase_register((header + row).encode("latin-1"))
    assert parsed.documents[0].vat_recoverable == 19_000
    assert parsed.expenses[0].amount_clp == 100_000
