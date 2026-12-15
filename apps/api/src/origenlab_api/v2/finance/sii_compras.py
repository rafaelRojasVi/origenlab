"""Read the SII «Registro de Compras» detail CSV (`RCV_COMPRA_REGISTRO_<rut>_<yyyymm>.csv`).

`;`-separated, latin-1/cp1252, one header line, one row per purchase document. Only the columns in
`_COLUMNS` are read, by name (case-insensitive), so SII adding one changes nothing. One operating
document becomes one `crm.expense` (`source='sii_purchase'`, `external_ref='<tipo>:<rut>:<folio>'`);
EVERY document (but a repeat in the file) also becomes one `crm.purchase_document`, with its neto, exento,
IVA recuperable and no recuperable, so the IVA crédito of goods, freight, customs and notas de crédito is
kept for «IVA del mes».

Skipped, and reported with the reason: notas de crédito (tipo 61, they would be negative),
documents whose total is not above zero, a document that appears twice in the file, and goods for
resale or their freight/customs (`mercaderia_o_flete`): those belong to «Pedidos de proveedor»,
so counting them as gastos would count them twice.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass
from datetime import date, datetime

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.invoices.sii_csv import whole_pesos
from origenlab_api.v2.quote_document_identity import normalize_rut

MAX_ROWS = 5000
CREDIT_NOTE = 61
#: Declaración de Ingreso (customs import declaration): always the cost of imported goods.
IMPORT_DECLARATION = 914

# ── classification: edit here ────────────────────────────────────────────────────────────────
# First match wins, on the lower-cased supplier name. Categories must be in crm.expense's CHECK
# (finance/commands.py EXPENSE_CATEGORIES). Anything unmatched is «otros».
CATEGORY_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("arriendo", ("arriendo", "inmobiliaria")),
    ("software", ("software", "saas", "licencia")),
    ("servidores", ("hosting", "servidor", "dominio", "cloud")),
    ("telefono", ("telefon", "celular")),
    ("contador", ("contab",)),
)
# Freight/customs of imported goods: part of the goods' cost (their supplier order), not a gasto.
FREIGHT_KEYWORDS = ("courier", "dhl", "tnt", "chilexpress", "aduana", "aeroportuario", "importaci", "transporte")
# A supplier that looks like a goods-for-resale seller (its order is already a supplier order).
# shortcut: a name heuristic; a supplier it misses lands in «otros» and can be removed in Gastos.
RESALE_KEYWORDS = ("equipos", "instrumentos", "cientific", "laboratorio", "distribuidora",
                   "importadora", "comercializadora", "suministros")
# ─────────────────────────────────────────────────────────────────────────────────────────────

_COLUMNS = {
    "doc_type": "tipo doc",
    "supplier_rut": "rut proveedor",
    "supplier_name": "razon social",
    "folio": "folio",
    "issued_on": "fecha docto",
    "total": "monto total",
}
# The SII export always has them. A file without all four stores no purchase document (its IVA would
# be an invented zero in a never-deleted table); its operating rows still become Gastos.
_AMOUNT_COLUMNS = {
    "exempt": "monto exento",
    "net": "monto neto",
    "vat_recoverable": "monto iva recuperable",
    "vat_non_recoverable": "monto iva no recuperable",
}
_OPTIONAL_COLUMNS = {"vat_fixed_asset": "iva activo fijo"}


@dataclass(frozen=True)
class PurchaseExpense:
    external_ref: str
    month: date
    amount_clp: int
    category: str
    supplier_rut: str
    notes: str

    def as_fields(self) -> dict[str, object]:
        return {**self.__dict__, "month": self.month.isoformat()}


@dataclass(frozen=True)
class PurchaseDocument:
    """One row of the register, as `crm.purchase_document` keeps it (a nota de crédito stays positive)."""

    external_ref: str
    doc_type: int
    supplier_rut: str
    supplier_name: str
    folio: int
    issued_on: date
    exempt_amount: int
    net_amount: int
    vat_recoverable: int
    vat_non_recoverable: int
    total_amount: int
    classification: str

    def as_fields(self) -> dict[str, object]:
        return {**self.__dict__, "issued_on": self.issued_on.isoformat()}


@dataclass(frozen=True)
class PurchaseFile:
    expenses: list[PurchaseExpense]
    skipped: list[dict[str, object]]
    documents: list[PurchaseDocument]


def register_period(filename: str | None) -> str | None:
    """The register month of an SII file named `RCV_COMPRA_REGISTRO_<rut>_YYYYMM.csv` as `YYYY-MM-01`; None for any other name.
    The SII files a document in the register of that month, whatever its own date (the F29 counts it there)."""
    m = re.search(r"_(\d{4})(0[1-9]|1[0-2])\.csv$", filename or "", re.IGNORECASE)
    return f"{m.group(1)}-{m.group(2)}-01" if m else None


def _refuse(message: str) -> CommandRefused:
    return CommandRefused(422, "sii_file_invalid", message)


def _decode(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _int(value: str, *, line: int, column: str) -> int:
    value = value.strip()
    try:
        return whole_pesos(value)
    except ValueError:
        raise _refuse(f"línea {line}: «{column}» no es un número ({value!r})") from None


def classify(supplier_name: str) -> str | None:
    """The gasto category for a supplier name, or None for goods for resale and their freight."""
    name = supplier_name.lower()
    for category, words in CATEGORY_KEYWORDS:
        if any(w in name for w in words):
            return category
    if any(w in name for w in FREIGHT_KEYWORDS + RESALE_KEYWORDS):
        return None
    return "otros"


def classification_of(doc_type: int, supplier_name: str) -> str:
    """`crm.purchase_document.classification`: gasto, mercaderia, flete, importacion or nota_credito."""
    if doc_type == CREDIT_NOTE:
        return "nota_credito"
    if doc_type == IMPORT_DECLARATION:
        return "importacion"
    if classify(supplier_name) is not None:
        return "gasto"
    name = supplier_name.lower()
    return "flete" if any(w in name for w in FREIGHT_KEYWORDS) else "mercaderia"


def parse_purchase_register(data: bytes) -> PurchaseFile:
    try:
        return _parse(data)
    except csv.Error as exc:  # a malformed row is the file's fault, not a server error
        raise _refuse(f"el archivo no se puede leer como CSV: {exc}") from None


def _parse(data: bytes) -> PurchaseFile:
    reader = csv.reader(io.StringIO(_decode(data)), delimiter=";")
    header = [h.strip().lower() for h in next(reader, [])]
    if "rut cliente" in header:
        raise _refuse("Este es el registro de VENTAS. Sube el de COMPRAS (RCV_COMPRA_…).")
    missing = [name for name in _COLUMNS.values() if name not in header]
    if missing:
        raise _refuse("Este archivo no es el detalle del Registro de Compras del SII (RCV_COMPRA_…). "
                      "Faltan columnas: " + ", ".join(missing))
    at = {key: header.index(name) for key, name in {**_COLUMNS, **_AMOUNT_COLUMNS, **_OPTIONAL_COLUMNS}.items() if name in header}
    has_amounts = all(name in header for name in _AMOUNT_COLUMNS.values())

    expenses: list[PurchaseExpense] = []
    skipped: list[dict[str, object]] = []
    documents: list[PurchaseDocument] = []
    seen: set[str] = set()
    for line, row in enumerate(reader, start=2):
        if not any(cell.strip() for cell in row):
            continue
        if len(expenses) + len(skipped) >= MAX_ROWS:
            raise _refuse(f"el archivo tiene más de {MAX_ROWS} documentos")
        row = row + [""] * (len(header) - len(row))
        cell = {key: row[i].strip() for key, i in at.items()}
        doc_type = _int(cell["doc_type"], line=line, column="Tipo Doc")
        folio = _int(cell["folio"], line=line, column="Folio")
        rut = normalize_rut(cell["supplier_rut"])
        if folio <= 0 or len(rut) < 3:
            raise _refuse(f"línea {line}: folio o RUT del proveedor no válido")
        ref = f"{doc_type}:{rut}:{folio}"
        who = {"line": line, "external_ref": ref}
        if ref in seen:
            skipped.append({**who, "reason": "repetido_en_el_archivo"})
            continue
        seen.add(ref)
        total = _int(cell["total"], line=line, column="Monto Total")
        try:
            issued_on = datetime.strptime(cell["issued_on"], "%d/%m/%Y").date()
        except ValueError:
            raise _refuse(f"línea {line}: «Fecha Docto» no es una fecha ({cell['issued_on']!r})") from None
        name = cell["supplier_name"] or rut
        amounts = {k: abs(_int(cell[k], line=line, column=col)) if cell.get(k) else 0
                   for k, col in _AMOUNT_COLUMNS.items()}
        # The IVA of an activo fijo is credited like the recoverable one («IVA uso Comun» is only partly credited: not read).
        amounts["vat_recoverable"] += abs(_int(cell["vat_fixed_asset"], line=line, column="IVA Activo Fijo")) if cell.get("vat_fixed_asset") else 0
        kind = classification_of(doc_type, name)
        if has_amounts:
            documents.append(PurchaseDocument(
                external_ref=ref, doc_type=doc_type, supplier_rut=rut, supplier_name=name, folio=folio,
                issued_on=issued_on, exempt_amount=amounts["exempt"], net_amount=amounts["net"],
                vat_recoverable=amounts["vat_recoverable"], vat_non_recoverable=amounts["vat_non_recoverable"],
                total_amount=abs(total), classification=kind))
        if doc_type == CREDIT_NOTE:
            skipped.append({**who, "reason": "nota_de_credito"})
            continue
        if total <= 0:
            skipped.append({**who, "reason": "monto_no_positivo"})
            continue
        if kind != "gasto":
            skipped.append({**who, "reason": "mercaderia_o_flete"})
            continue
        # Owner 2026-12-14: a gasto costs its neto plus the IVA it cannot recover (the recoverable IVA is not a cost).
        cost = total - amounts["vat_recoverable"] if has_amounts else total
        expenses.append(PurchaseExpense(
            external_ref=ref, month=issued_on.replace(day=1), amount_clp=cost, category=classify(name) or "otros",
            supplier_rut=rut, notes=f"{name} · folio {folio} · tipo {doc_type}"))
    if not expenses and not skipped:
        raise _refuse("el archivo no trae ningún documento")
    return PurchaseFile(expenses=expenses, skipped=skipped, documents=documents)
