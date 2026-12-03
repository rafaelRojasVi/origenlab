"""Read the SII «Registro de Compras» detail CSV (`RCV_COMPRA_REGISTRO_<rut>_<yyyymm>.csv`).

`;`-separated, latin-1/cp1252, one header line, one row per purchase document. Only the columns in
`_COLUMNS` are read, by name (case-insensitive), so SII adding one changes nothing. One document
becomes one `crm.expense` (`source='sii_purchase'`, `external_ref='<tipo>:<rut>:<folio>'`).

Skipped, and reported with the reason: notas de crédito (tipo 61, they would be negative),
documents whose total is not above zero, a document that appears twice in the file, and goods for
resale or their freight/customs (`mercaderia_o_flete`): those belong to «Pedidos de proveedor»,
so counting them as gastos would count them twice.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass
from datetime import date, datetime

from origenlab_api.v2.commands import CommandRefused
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
# shortcut: a name heuristic; a supplier it misses lands in «otros» and can be deleted in Gastos.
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
class PurchaseFile:
    expenses: list[PurchaseExpense]
    skipped: list[dict[str, object]]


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
        return int(value.replace(".", ""))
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
    at = {key: header.index(name) for key, name in _COLUMNS.items()}

    expenses: list[PurchaseExpense] = []
    skipped: list[dict[str, object]] = []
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
        if doc_type == CREDIT_NOTE:
            skipped.append({**who, "reason": "nota_de_credito"})
            continue
        total = _int(cell["total"], line=line, column="Monto Total")
        if total <= 0:
            skipped.append({**who, "reason": "monto_no_positivo"})
            continue
        if ref in seen:
            skipped.append({**who, "reason": "repetido_en_el_archivo"})
            continue
        seen.add(ref)
        try:
            issued_on = datetime.strptime(cell["issued_on"], "%d/%m/%Y").date()
        except ValueError:
            raise _refuse(f"línea {line}: «Fecha Docto» no es una fecha ({cell['issued_on']!r})") from None
        name = cell["supplier_name"] or rut
        category = None if doc_type == IMPORT_DECLARATION else classify(name)
        if category is None:
            skipped.append({**who, "reason": "mercaderia_o_flete"})
            continue
        expenses.append(PurchaseExpense(
            external_ref=ref, month=issued_on.replace(day=1), amount_clp=total, category=category,
            supplier_rut=rut, notes=f"{name} · folio {folio} · tipo {doc_type}"))
    if not expenses and not skipped:
        raise _refuse("el archivo no trae ningún documento")
    return PurchaseFile(expenses=expenses, skipped=skipped)
