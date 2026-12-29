"""«Finanzas» — the finance dashboard read and command boundary.

| Route | Does |
|---|---|
| `GET /v2/workspace/finance/mes` | 5 KPI cards for the Mes view (vendido, meta, por cobrar, pipeline, capital atado, gastos) |
| `GET /v2/workspace/finance/expenses` | expenses for a month (`?month=YYYY-MM-DD`; default: current Santiago month) |
| `GET /v2/workspace/finance/supplier-orders` | supplier orders (`?opportunity_id=` optional) |
| `GET /v2/workspace/finance/settings` | active monthly target + active partner rule |
| `GET /v2/workspace/finance/iva` | «IVA del mes»: each month of the year, débito − crédito − remanente, what is due to the SII |
| `GET /v2/workspace/finance/ventas` | «Ventas»: the ficha summary of each case won in the last 90 days |
| `GET /v2/workspace/finance/venta/{id}` | «Ficha de la venta»: real profit, reserva de renta and the Sebastián / Tatiana split of one won case |
| `GET /v2/workspace/finance/venta/{id}/reparto?monto=` | the exact split of a client payment of `monto` pesos (con IVA) for one sale, before it is saved |
| `GET /v2/workspace/finance/reparto` | «Reparto del mes»: what the month's cobros leave to share between Sebastián and Tatiana (`?month=YYYY-MM`) |
| `GET /v2/workspace/finance/importaciones` | «Importaciones»: purchase documents of the last 12 months grouped into envíos, with their allocations and estimated vs real landing cost |
| `GET /v2/workspace/finance/hoy` | «Hoy»: what Sebastián and Tatiana do today, the 90-day cash line, the month's goal and the contador's review, in one read |
| `GET /v2/workspace/finance/panel` | «Finanzas (nuevo)»: one live snapshot of the whole section (partners, sales, financing, movements, invoices, taxes, calendar, pending) |
| `GET /v2/workspace/finance/ocs` | «OCs»: each won case with its live client OC and supplier-order documents |
| `POST /v2/commands/allocate-purchase` | assign a purchase document to cases (replaces its live allocations) |
| `POST /v2/commands/remove-purchase-allocation` | take one allocation away (reason required; the row stays) |
| `POST /v2/commands/reclassify-purchase` | correct a purchase document's class (gasto, mercadería, flete); its expense is removed or restored |
| `POST /v2/commands/record-tax-period` | record a month's F29 (PPM, total, the payment) |
| `POST /v2/commands/remove-tax-period` | take a month's F29 noted by mistake out (the month returns to «falta anotar»; history stays) |
| `POST /v2/commands/upsert-expense` | add or update an operating expense |
| `POST /v2/commands/remove-expense` | remove an expense (reason required; the row stays) |
| `POST /v2/commands/import-sii-purchases` | multipart: one SII «Registro de Compras» CSV (`file`); one expense per new document |
| `POST /v2/commands/upsert-supplier-order` | add or update a supplier order |
| `POST /v2/commands/set-monthly-target` | set the net-sales target for a calendar month |
| `POST /v2/commands/set-partner-rule` | add a new partner distribution rule (admin-only) |
| `GET /v2/workspace/finance/mi-plata` | «Mi plata»: Entregado / Separado / Por separar / Te volvió, what is still owed to Sebastián, Tatiana's share, the transfers |
| `GET /v2/workspace/finance/gastos` | «Gastos»: every outflow once (`?period=YYYY-MM` or `YYYY`) |
| `GET /v2/workspace/finance/compras` | «Facturas de compra»: the SII purchase documents (`?period=`) |
| `GET /v2/workspace/finance/registro` | «Registro»: the change history, global or of one row |
| `GET /v2/workspace/finance/export.xlsx` | one workbook, one sheet per section and the Registro (`?period=`) |
| `GET /v2/workspace/finance/finance-documents/{id}/url` | a signed link to a finance document |
| `POST /v2/commands/{upsert,confirm,remove,restore,allocate}-partner-transfer` | register / edit, confirm, remove, restore, split a transfer |
| `POST /v2/commands/link-order-document`, `unlink-order-document` | a purchase document is (or is not) the invoice / customs document of a supplier order |
| `POST /v2/commands/{record,remove}-bank-balance`, `{record,remove}-tgr-agreement`, `{record,remove}-tgr-instalment-payment`, `set-cession-client-due`, `{record,remove}-cession-client-payment`, `set-assumed-pay-on`, `set-import-estimate` | the finance facts of `20261228100000_slice9_finance_facts.sql`, each with its inverse (`finance/facts.py`) |
| `POST /v2/commands/set-paid-by` | who paid a supplier order or an expense |
| `POST /v2/commands/attach-finance-document`, `remove-finance-document` | a file on any finance row (multipart), and its removal |

Any signed-in operator reads; commands require `Deciding` (a `viewer` is 403) and an
`Idempotency-Key`. `set_partner_rule` additionally requires the `admin` role.
"""

from __future__ import annotations

import hashlib
import json
import re
from urllib.parse import quote
from datetime import date
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from origenlab_api.v2.case_document_routes import _STORAGE_UNAVAILABLE, document_storage, read_document_form
from origenlab_api.v2.case_documents import EXTENSIONS, DocumentRefused, check_document
from origenlab_api.v2.catalog.storage import SIGNED_URL_SECONDS, StorageUnavailable
from origenlab_api.v2.command_routes import Deciding, IdempotencyKey, _detail
from origenlab_api.v2.commands import CommandRefused, as_uuid, request_digest, require_idempotency_key
from origenlab_api.v2.contact_redaction import ContactRedactingRoute
from origenlab_api.v2.finance.commands import (
    ALLOCATE_PARTNER_TRANSFER,
    ATTACH_FINANCE_DOCUMENT,
    CONFIRM_PARTNER_TRANSFER,
    LINK_ORDER_DOCUMENT,
    UNLINK_ORDER_DOCUMENT,
    LinkOrderDocumentBody,
    UnlinkOrderDocumentBody,
    DOCUMENT_KINDS,
    DOCUMENT_SUBJECT_KINDS,
    REMOVE_FINANCE_DOCUMENT,
    REMOVE_PARTNER_TRANSFER,
    RESTORE_EXPENSE,
    RESTORE_FINANCE_DOCUMENT,
    RESTORE_PARTNER_TRANSFER,
    RESTORE_PURCHASE_ALLOCATION,
    SET_PAID_ON,
    REMOVE_SUPPLIER_ORDER,
    RESTORE_SUPPLIER_ORDER,
    ADD_ROW_PAYMENT,
    REMOVE_ROW_PAYMENT,
    CEDE_INVOICE,
    UNDO_INVOICE_CESSION,
    RECORD_CESSION_PAYOUT,
    RECORD_CESSION_RELEASE,
    CONVERT_PAYMENT_TO_PAYOUT,
    REMOVE_CESSION_PAYOUT,
    RESTORE_ROW_PAYMENT,
    SET_PAID_BY,
    UPSERT_PARTNER_TRANSFER,
    UPSERT_SUPPLIER_PAYEE,
    PAY_ORDERS_BY_PARTNER,
    AllocatePartnerTransferBody,
    ConfirmPartnerTransferBody,
    RemoveFinanceDocumentBody,
    RemovePartnerTransferBody,
    RestoreExpenseBody,
    RestoreFinanceDocumentBody,
    RestorePartnerTransferBody,
    RestorePurchaseAllocationBody,
    SetPaidOnBody,
    RemoveSupplierOrderBody,
    RestoreSupplierOrderBody,
    AddRowPaymentBody,
    RemoveRowPaymentBody,
    CedeInvoiceBody,
    UndoInvoiceCessionBody,
    RecordCessionPayoutBody,
    RecordCessionReleaseBody,
    ConvertPaymentToPayoutBody,
    RemoveCessionPayoutBody,
    RestoreRowPaymentBody,
    SetPaidByBody,
    UpsertPartnerTransferBody,
    UpsertSupplierPayeeBody,
    PayOrdersByPartnerBody,
    ALLOCATE_PURCHASE,
    REMOVE_PURCHASE_ALLOCATION,
    RECLASSIFY_PURCHASE,
    AllocatePurchaseBody,
    ReclassifyPurchaseBody,
    ImportSiiGirosBody,
    RemovePurchaseAllocationBody,
    IMPORT_SII_GIROS,
    IMPORT_SII_PURCHASES,
    RECORD_TAX_PERIOD,
    REMOVE_TAX_PERIOD,
    REMOVE_EXPENSE,
    SET_MONTHLY_TARGET,
    SET_PARTNER_RULE,
    UPSERT_EXPENSE,
    UPSERT_SUPPLIER_ORDER,
    RecordTaxPeriodBody,
    RemoveTaxPeriodBody,
    RemoveExpenseBody,
    SetMonthlyTargetBody,
    SetPartnerRuleBody,
    UpsertExpenseBody,
    UpsertSupplierOrderBody,
    validated_finance,
    RECORD_BANK_BALANCE,
    REMOVE_BANK_BALANCE,
    RECORD_TGR_AGREEMENT,
    RECORD_TGR_GIRO_TOTALS,
    REMOVE_TGR_AGREEMENT,
    RECORD_TGR_INSTALMENT_PAYMENT,
    REMOVE_TGR_INSTALMENT_PAYMENT,
    SET_CESSION_CLIENT_DUE,
    RECORD_CESSION_CLIENT_PAYMENT,
    REMOVE_CESSION_CLIENT_PAYMENT,
    SET_ASSUMED_PAY_ON,
    SET_IMPORT_ESTIMATE,
    LINK_ADVANCE_TO_INVOICE,
    UNLINK_ADVANCE_FROM_INVOICE,
    RecordBankBalanceBody,
    RemoveBankBalanceBody,
    RecordTgrAgreementBody,
    RecordTgrGiroTotalsBody,
    RemoveTgrAgreementBody,
    RecordTgrInstalmentPaymentBody,
    RemoveTgrInstalmentPaymentBody,
    SetCessionClientDueBody,
    RecordCessionClientPaymentBody,
    RemoveCessionClientPaymentBody,
    SetAssumedPayOnBody,
    SetImportEstimateBody,
    LinkAdvanceToInvoiceBody,
    UnlinkAdvanceFromInvoiceBody,
)
from origenlab_api.v2.finance.importaciones import read_importaciones
from origenlab_api.v2.finance.iva import read_iva
from origenlab_api.v2.finance.ocs import read_ocs
from origenlab_api.v2.finance.panel import read_panel, read_reparto_de_cobro
from origenlab_api.v2.finance.hoy import read_hoy
from origenlab_api.v2.finance.export import read_export
from origenlab_api.v2.finance.ventas_facturas import read_facturas_venta
from origenlab_api.v2.finance.gastos import read_compras, read_gastos, read_separar_candidatos
from origenlab_api.v2.finance.mi_plata import read_mi_plata
from origenlab_api.v2.finance.caja import read_caja
from origenlab_api.v2.finance.registro import AGGREGATES, read_quitadas, read_registro
from origenlab_api.v2.finance.reparto import read_reparto
from origenlab_api.v2.finance.venta import read_venta, read_ventas
from origenlab_api.v2.finance.sii_compras import parse_purchase_register, register_period
from origenlab_api.v2.finance.reads import FinanceReadRepository
from origenlab_api.v2.finance.repository import FinanceCommandRepository
from origenlab_api.v2.cockpit_routes import Operator

finance_command_router = APIRouter(prefix="/v2/commands", tags=["v2-commands"])
finance_read_router = APIRouter(
    prefix="/v2/workspace/finance", tags=["v2-finance"], route_class=ContactRedactingRoute
)


def get_finance_command_repository(request: Request) -> FinanceCommandRepository:
    repo = getattr(request.app.state, "v2_finance_command_repository", None)
    if repo is None:  # pragma: no cover
        raise HTTPException(status_code=503, detail="the V2 finance command boundary is not configured")
    return repo


def get_finance_read_repository(request: Request) -> FinanceReadRepository:
    repo = getattr(request.app.state, "v2_finance_read_repository", None)
    if repo is None:  # pragma: no cover
        raise HTTPException(status_code=503, detail="the V2 finance read boundary is not configured")
    return repo


FinanceCommandRepo = Annotated[FinanceCommandRepository, Depends(get_finance_command_repository)]
FinanceReadRepo = Annotated[FinanceReadRepository, Depends(get_finance_read_repository)]


def _run(*, command_name: str, body: Any, repo: FinanceCommandRepository,
         operator: Any, idempotency_key: str | None) -> dict[str, Any]:
    try:
        key = require_idempotency_key(idempotency_key)
        fields = validated_finance(command_name, body)
        digest = request_digest(command_name, body)
        return repo.execute(command_name=command_name, operator=operator, fields=fields,
                            idempotency_key=key, digest=digest)
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc


# ── reads ─────────────────────────────────────────────────────────────────────

@finance_read_router.get("/resumen")
def finance_resumen(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """Resumen v3: caja 30/60/90, meta 3-layer, indicadores, cobrar_hoy, pedidos_estimados."""
    return repo.resumen()


@finance_read_router.get("/mes")
def finance_mes(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """5 KPI cards for the Mes view: vendido vs meta, por cobrar, pipeline, capital atado, gastos."""
    return repo.mes()


@finance_read_router.get("/expenses")
def finance_expenses(
    _: Operator,
    repo: FinanceReadRepo,
    month: Annotated[date | None, Query()] = None,
) -> dict[str, Any]:
    """Expenses for a calendar month (`?month=YYYY-MM-DD`; default: current Santiago month)."""
    return repo.expenses(month=month.isoformat() if month else None)


@finance_read_router.get("/supplier-orders")
def finance_supplier_orders(
    _: Operator,
    repo: FinanceReadRepo,
    opportunity_id: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    """Supplier orders; `?opportunity_id=` narrows to one case."""
    try:
        opp = as_uuid(opportunity_id, "opportunity_id") if opportunity_id is not None else None
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc
    return repo.supplier_orders(opportunity_id=opp)


@finance_read_router.get("/settings")
def finance_settings(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """Active monthly target and active partner rule."""
    return repo.settings()


@finance_read_router.get("/calendario")
def finance_calendario(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """Dated expected movements (entra / sale) for the next 120 days plus anything overdue."""
    return repo.calendario()


@finance_read_router.get("/pronostico")
def finance_pronostico(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«Pronóstico por mes»: four months of entra / sale / IVA and the capital Sebastián must put up."""
    return repo.pronostico()


@finance_read_router.get("/iva")
def finance_iva(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«IVA del mes»: IVA ventas − IVA compras − remanente, per month of the current year (`finance/iva.py`)."""
    return read_iva(repo)


@finance_read_router.get("/importaciones")
def finance_importaciones(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«Importaciones»: envíos of the last 12 months, their allocations and estimated vs real cost (`finance/importaciones.py`)."""
    return read_importaciones(repo)


@finance_read_router.get("/ocs")
def finance_ocs(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«OCs»: every won case, newest first, with its live client OC and supplier-order documents (`finance/ocs.py`)."""
    return read_ocs(repo)


@finance_read_router.get("/hoy")
def finance_hoy(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«Hoy»: the Finanzas front page in one read (`finance/hoy.py`)."""
    return read_hoy(repo)


@finance_read_router.get("/panel")
def finance_panel(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«Finanzas (nuevo)»: the whole section's snapshot in one read (`finance/panel.py`)."""
    return read_panel(repo)


@finance_read_router.get("/ventas")
def finance_ventas(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«Ventas»: the ficha summary of each case won in the last 90 days (`finance/venta.py`)."""
    return read_ventas(repo)


@finance_read_router.get("/reparto")
def finance_reparto(
    _: Operator, repo: FinanceReadRepo,
    month: Annotated[str | None, Query(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")] = None,
) -> dict[str, Any]:
    """«Reparto del mes» on a cash basis (`finance/reparto.py`); default: the current Santiago month."""
    return read_reparto(repo, month)


_PERIOD = Annotated[str | None, Query(pattern=r"^20[0-9]{2}(-(0[1-9]|1[0-2]))?$")]


@finance_read_router.get("/mi-plata")
def finance_mi_plata(_: Operator, repo: FinanceReadRepo, period: _PERIOD = None) -> dict[str, Any]:
    """«Mi plata» (`finance/mi_plata.py`): the four figures, what is still owed to Sebastián (an estimate), Tatiana's share, the transfers."""
    return read_mi_plata(repo, period)


@finance_read_router.get("/gastos")
def finance_gastos(_: Operator, repo: FinanceReadRepo, period: _PERIOD = None) -> dict[str, Any]:
    """«Gastos»: every outflow once (`finance/gastos.py`); `period` is `YYYY-MM` or `YYYY`."""
    return read_gastos(repo, period)


@finance_read_router.get("/compras")
def finance_compras(_: Operator, repo: FinanceReadRepo, period: _PERIOD = None) -> dict[str, Any]:
    """The SII purchase documents, each once, with the order and expense it matches."""
    return read_compras(repo, period)


@finance_read_router.get("/facturas-venta")
def finance_facturas_venta(_: Operator, repo: FinanceReadRepo, period: _PERIOD = None) -> dict[str, Any]:
    """The sales documents by folio: case, collected, payments and files (`attach_to` says where a file goes)."""
    return read_facturas_venta(repo, period)


@finance_read_router.get("/separar-candidatos")
def finance_separar_candidatos(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """Where an entrega may be split to: one entry per purchase, with its case and what is still pending."""
    return read_separar_candidatos(repo)


@finance_read_router.get("/registro")
def finance_registro(
    _: Operator, repo: FinanceReadRepo,
    subject_kind: Annotated[Literal[AGGREGATES] | None, Query()] = None,  # type: ignore[valid-type]
    subject_id: Annotated[UUID | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 200,
    offset: Annotated[int, Query(ge=0)] = 0,
    event_kind: Annotated[Literal[AGGREGATES] | None, Query()] = None,  # type: ignore[valid-type]
    operator: Annotated[str | None, Query(max_length=80)] = None,
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
) -> dict[str, Any]:
    """«Registro»: who changed what, when and why; of one row with `subject_kind` + `subject_id`, else of everything."""
    if (subject_kind is None) != (subject_id is None):
        raise HTTPException(422, detail={"code": "subject_incomplete", "message": "give both subject_kind and subject_id, or neither"})
    return read_registro(repo, subject_kind, str(subject_id) if subject_id else None, limit, event_kind=event_kind, operator=operator,
                         date_from=date_from, date_to=date_to, offset=offset)


@finance_read_router.get("/quitadas")
def finance_quitadas(_: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """Every removed supplier order, expense and payment with its version and restore command (not limited by the Registro's window)."""
    return read_quitadas(repo)


@finance_read_router.get("/caja")
def finance_caja(_: Operator, repo: FinanceReadRepo, desde: Annotated[date | None, Query()] = None,
                 saldo_inicial: Annotated[int, Query(ge=-10**12, le=10**12)] = 0) -> dict[str, Any]:
    """«Caja»: every realized movement since `desde` (default: the first of this month) with its running balance and what is still owed."""
    return read_caja(repo, desde, saldo_inicial)


@finance_read_router.get("/export.xlsx")
def finance_export(_: Operator, repo: FinanceReadRepo, period: _PERIOD = None) -> Response:
    """One workbook: a sheet per section and the Registro."""
    name = f"finanzas-{period or 'todo'}.xlsx"
    return Response(read_export(repo, period), headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@finance_read_router.get("/venta/{opportunity_id}/reparto")
def finance_venta_reparto(opportunity_id: str, monto: Annotated[int, Query(gt=0, le=10_000_000_000)], _: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """The exact split of a client payment of `monto` pesos (con IVA) for one sale of the panel, before it is saved (404 when the sale is not in the panel)."""
    try:
        case = as_uuid(opportunity_id, "opportunity_id")
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc
    out = read_reparto_de_cobro(repo, str(case), monto)
    if out is None:
        raise HTTPException(status_code=404, detail="sale not in the panel")
    return out


@finance_read_router.get("/venta/{opportunity_id}")
def finance_venta(opportunity_id: str, _: Operator, repo: FinanceReadRepo) -> dict[str, Any]:
    """«Ficha de la venta» of one won case: real profit and the split (404 unknown case, 409 not won)."""
    try:
        case = as_uuid(opportunity_id, "opportunity_id")
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc
    ficha = read_venta(repo, case)
    if ficha is None:
        raise HTTPException(status_code=404, detail="case not found")
    if isinstance(ficha, str):
        raise HTTPException(status_code=409, detail="the case is not won: no ficha de la venta yet")
    return ficha


# ── commands ──────────────────────────────────────────────────────────────────

@finance_command_router.post("/upsert-expense")
def upsert_expense(
    body: UpsertExpenseBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Add or update an operating expense for a calendar month."""
    return _run(command_name=UPSERT_EXPENSE, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/record-tax-period")
def record_tax_period(
    body: RecordTaxPeriodBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Record a month's F29 (PPM, total, the day and amount paid)."""
    return _run(command_name=RECORD_TAX_PERIOD, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/remove-tax-period")
def remove_tax_period(body: RemoveTaxPeriodBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Take a month's F29 noted by mistake out (the month returns to «falta anotar»; the row and its history stay). The undo is `record-tax-period`."""
    return _run(command_name=REMOVE_TAX_PERIOD, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/import-sii-giros")
def import_sii_giros(
    body: ImportSiiGirosBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Post the SII giros vigentes of one day: upsert each, close the ones no longer listed."""
    return _run(command_name=IMPORT_SII_GIROS, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/allocate-purchase")
def allocate_purchase(
    body: AllocatePurchaseBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Assign a purchase document to cases with a share each; replaces its live allocations."""
    return _run(command_name=ALLOCATE_PURCHASE, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/remove-purchase-allocation")
def remove_purchase_allocation(
    body: RemovePurchaseAllocationBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Take one purchase allocation away: who, when and why are kept."""
    return _run(command_name=REMOVE_PURCHASE_ALLOCATION, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/reclassify-purchase")
def reclassify_purchase(
    body: ReclassifyPurchaseBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Correct a purchase document's class; a gasto's expense is removed (never deleted) or restored."""
    return _run(command_name=RECLASSIFY_PURCHASE, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/remove-expense")
def remove_expense(
    body: RemoveExpenseBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Remove an operating expense: who, when and why are kept; reads no longer count it."""
    return _run(command_name=REMOVE_EXPENSE, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


class ImportSiiPurchasesForm(BaseModel):
    """No text field: the form is the file alone."""

    model_config = ConfigDict(extra="forbid")


IMPORT_NOTE = "Registro de Compras del SII subido en «Gastos»."
MAX_CSV_BYTES = 2 * 1024 * 1024
_IMPORT_OPENAPI = {"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
    "type": "object",
    "required": ["file"],
    "properties": {
        "file": {"type": "string", "format": "binary",
                 "description": "the SII «Registro de Compras» detail CSV (RCV_COMPRA_…), at most 2 MiB"},
    },
}}}}}


def _execute_import(request: Request, operator: Any, key: str, data: bytes, name: str | None = None) -> dict[str, Any]:
    try:
        if len(data) > MAX_CSV_BYTES:
            raise CommandRefused(413, "sii_file_too_large", "the file is larger than 2 MiB")
        parsed = parse_purchase_register(data)
        sha256 = hashlib.sha256(data).hexdigest()
        fields = {"expenses": [e.as_fields() for e in parsed.expenses], "skipped": parsed.skipped,
                  "documents": [d.as_fields() for d in parsed.documents],
                  "sha256": sha256, "note": IMPORT_NOTE, "register_period": register_period(name)}
        digest = hashlib.sha256(json.dumps({"command": IMPORT_SII_PURCHASES, "body": {"sha256": sha256}},
                                           sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
        return get_finance_command_repository(request).execute(
            command_name=IMPORT_SII_PURCHASES, operator=operator, fields=fields,
            idempotency_key=key, digest=digest)
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc


@finance_command_router.post("/import-sii-purchases", openapi_extra=_IMPORT_OPENAPI)
async def import_sii_purchases(request: Request, operator: Deciding,
                               idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """«Subir CSV de compras del SII»: one expense per new purchase document (notas de crédito skipped)."""
    try:
        key = require_idempotency_key(idempotency_key)
    except CommandRefused as exc:
        raise HTTPException(exc.status_code, detail=_detail(exc)) from exc
    _, data, name = await read_document_form(request, ImportSiiPurchasesForm)
    return await run_in_threadpool(_execute_import, request, operator, key, data, name)


@finance_command_router.post("/upsert-supplier-order")
def upsert_supplier_order(
    body: UpsertSupplierOrderBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Add or update a supplier order placed for a case/quote."""
    return _run(command_name=UPSERT_SUPPLIER_ORDER, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/set-monthly-target")
def set_monthly_target(
    body: SetMonthlyTargetBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set the net-sales target for a calendar month."""
    return _run(command_name=SET_MONTHLY_TARGET, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@finance_command_router.post("/set-partner-rule")
def set_partner_rule(
    body: SetPartnerRuleBody,
    operator: Deciding,
    repo: FinanceCommandRepo,
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Add a new partner distribution rule (admin-only, append-only)."""
    if operator.role != "admin":
        raise HTTPException(status_code=403, detail="set_partner_rule requires the admin role")
    return _run(command_name=SET_PARTNER_RULE, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


# ── «Finanzas desde cero»: transfers, who paid, documents ─────────────────────

@finance_command_router.post("/upsert-partner-transfer")
def upsert_partner_transfer(body: UpsertPartnerTransferBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Register a transfer, or edit it at the version read."""
    return _run(command_name=UPSERT_PARTNER_TRANSFER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/upsert-supplier-payee")
def upsert_supplier_payee(body: UpsertSupplierPayeeBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Save where to pay one supplier («Datos para pagar»), or edit it at the version read."""
    return _run(command_name=UPSERT_SUPPLIER_PAYEE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/pay-orders-by-partner")
def pay_orders_by_partner(body: PayOrdersByPartnerBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Sebastián paid a group of supplier orders (to us or to the supplier): his entrega, its split, and the orders paid, in one transaction."""
    return _run(command_name=PAY_ORDERS_BY_PARTNER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/confirm-partner-transfer")
def confirm_partner_transfer(body: ConfirmPartnerTransferBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Confirm a transfer (never by the operator who registered it)."""
    return _run(command_name=CONFIRM_PARTNER_TRANSFER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-partner-transfer")
def remove_partner_transfer(body: RemovePartnerTransferBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Remove a transfer with a reason; the row stays."""
    return _run(command_name=REMOVE_PARTNER_TRANSFER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/restore-partner-transfer")
def restore_partner_transfer(body: RestorePartnerTransferBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Bring a removed transfer back."""
    return _run(command_name=RESTORE_PARTNER_TRANSFER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/allocate-partner-transfer")
def allocate_partner_transfer(body: AllocatePartnerTransferBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Split an entrega: replaces its live allocations."""
    return _run(command_name=ALLOCATE_PARTNER_TRANSFER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/set-paid-by")
def set_paid_by(body: SetPaidByBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Who paid a supplier order or an expense."""
    return _run(command_name=SET_PAID_BY, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/link-order-document")
def link_order_document(body: LinkOrderDocumentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """«Es la misma compra»: a purchase document is the invoice (`factura`) or the customs document (`aduana`) of a supplier order, or
    «son compras distintas» (`distinta`). The cost of the sale follows what a person linked."""
    return _run(command_name=LINK_ORDER_DOCUMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/unlink-order-document")
def unlink_order_document(body: UnlinkOrderDocumentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Take a link (or a «not the same» decision) back, with a reason; the row stays."""
    return _run(command_name=UNLINK_ORDER_DOCUMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-finance-document")
def remove_finance_document(body: RemoveFinanceDocumentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Remove a finance document with a reason; the row stays."""
    return _run(command_name=REMOVE_FINANCE_DOCUMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


class AttachFinanceDocumentForm(BaseModel):
    """The text fields of the `attach-finance-document` multipart form."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    subject_kind: Literal[DOCUMENT_SUBJECT_KINDS]  # type: ignore[valid-type]
    subject_id: str
    kind: Literal[DOCUMENT_KINDS] = "otro"  # type: ignore[valid-type]
    note: Annotated[str, Field(max_length=2000)] | None = None  # a file needs no explanation


_ATTACH_FINANCE_OPENAPI = {"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
    "type": "object", "required": ["subject_kind", "subject_id", "file"],
    "properties": {
        "subject_kind": {"type": "string", "enum": list(DOCUMENT_SUBJECT_KINDS)},
        "subject_id": {"type": "string", "format": "uuid"},
        "kind": {"type": "string", "enum": list(DOCUMENT_KINDS), "default": "otro"},
        "note": {"type": "string", "maxLength": 2000},
        "file": {"type": "string", "format": "binary", "description": "PDF, JPEG or PNG, at most 20 MiB; a comprobante may also be the text of a bank notice (UTF-8, at most 256 KiB)"},
    },
}}}}}


#: A bank notice kept as the e-mail text: only a comprobante, small, UTF-8 text with no control bytes and nothing that looks like markup.
MAX_NOTICE_BYTES = 256 * 1024
_TEXT_EXTENSIONS = {"text/plain": "txt", "message/rfc822": "eml"}
_MAIL_HEADER = re.compile(r"^(from|to|date|subject|received|return-path|message-id|mime-version):", re.IGNORECASE | re.MULTILINE)


def sniff_notice_text(data: bytes) -> str | None:
    """`message/rfc822` for an e-mail with its headers, `text/plain` for any other plain text; None for anything else (binary, markup, too big)."""
    if not data or len(data) > MAX_NOTICE_BYTES:
        return None
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return None
    if any(ord(c) < 32 and c not in "\t\r\n" or ord(c) == 127 for c in text) or not text.strip() or text.lstrip().startswith("<"):
        return None
    return "message/rfc822" if _MAIL_HEADER.search("\n".join(text.splitlines()[:30])) else "text/plain"


def _store_finance_document(request: Request, data: bytes, kind: str = "otro") -> dict[str, Any]:
    """Check the bytes, hash them and put the object under `finance/<sha256>.<ext>` (the bytes name their own object).
    A comprobante may also be the text of a bank notice (`text/plain` or `message/rfc822`); it is stored as `text/plain` so it is never rendered."""
    try:
        content_type = check_document(data)
    except DocumentRefused as exc:
        text_type = sniff_notice_text(data) if kind == "comprobante" and exc.code == "unsupported_document" else None
        if text_type is None:
            raise HTTPException(exc.status_code, detail={"code": exc.code, "message": exc.message}) from None
        content_type = text_type
    sha256 = hashlib.sha256(data).hexdigest()
    path = f"finance/{sha256}.{EXTENSIONS.get(content_type) or _TEXT_EXTENSIONS[content_type]}"
    try:
        document_storage(request, "case_document_storage").put_if_absent(
            path, data, "text/plain; charset=utf-8" if content_type in _TEXT_EXTENSIONS else content_type)
    except StorageUnavailable:
        raise HTTPException(503, detail=_STORAGE_UNAVAILABLE) from None
    return {"storage_path": path, "sha256": sha256, "content_type": content_type, "byte_size": len(data)}


def _execute_attach(request: Request, operator: Any, key: str, fields: dict[str, Any]) -> dict[str, Any]:
    stored = _store_finance_document(request, fields.pop("_data"), fields["kind"])
    fields.update(stored)
    digest = hashlib.sha256(json.dumps({"command": ATTACH_FINANCE_DOCUMENT, "body": fields}, sort_keys=True,
                                       separators=(",", ":"), default=str).encode("utf-8")).hexdigest()
    try:
        return get_finance_command_repository(request).execute(
            command_name=ATTACH_FINANCE_DOCUMENT, operator=operator, fields=fields, idempotency_key=key, digest=digest)
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc


@finance_command_router.post("/attach-finance-document", openapi_extra=_ATTACH_FINANCE_OPENAPI)
async def attach_finance_document(request: Request, operator: Deciding,
                                  idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Store one PDF, JPEG or PNG, then record it on a finance row (a transfer, expense, order, purchase document, invoice or giro)."""
    try:
        key = require_idempotency_key(idempotency_key)
    except CommandRefused as exc:
        raise HTTPException(exc.status_code, detail=_detail(exc)) from exc
    document_storage(request, "case_document_storage")
    parsed, data, filename = await read_document_form(request, AttachFinanceDocumentForm)
    try:
        subject_id = as_uuid(parsed.subject_id, "subject_id")
    except CommandRefused as exc:
        raise HTTPException(exc.status_code, detail=_detail(exc)) from exc
    try:  # the row must be there BEFORE the object is stored: a refusal leaves no orphan file
        await run_in_threadpool(get_finance_read_repository(request).check_finance_subject, parsed.subject_kind, subject_id)
    except CommandRefused as exc:
        raise HTTPException(exc.status_code, detail=_detail(exc)) from exc
    fields = {"subject_kind": parsed.subject_kind, "subject_id": subject_id, "kind": parsed.kind, "note": (parsed.note or "").strip() or None,
              "original_filename": filename, "_data": data}
    return await run_in_threadpool(_execute_attach, request, operator, key, fields)


@finance_read_router.get("/finance-documents/{document_id}/url")
def finance_document_url(document_id: UUID, request: Request, response: Response, _: Operator, repo: FinanceReadRepo,
                         subject_kind: str, subject_id: UUID) -> dict[str, Any]:
    """A signed link (10 minutes) to one live finance document; a removed or unknown one is a 404. The document must belong to the row named by
    `subject_kind` + `subject_id` (both required: each document of a read carries its own pair), so an id from another row opens nothing."""
    storage = document_storage(request, "case_document_storage")
    row = repo.finance_document(str(document_id), (subject_kind, str(subject_id)))
    if row is None:
        raise HTTPException(404, detail={"code": "document_not_found", "message": "no such document"})
    try:
        url = storage.signed_url(row["storage_path"], SIGNED_URL_SECONDS)
    except StorageUnavailable:
        raise HTTPException(503, detail=_STORAGE_UNAVAILABLE) from None
    if row.get("content_type") in _TEXT_EXTENSIONS:  # a bank notice is always downloaded, never opened in the browser
        url += "&download=" + quote(row["original_filename"], safe="")
    response.headers["Cache-Control"] = "no-store"
    return {"url": url, "expires_in": SIGNED_URL_SECONDS, "filename": row["original_filename"]}


@finance_command_router.post("/restore-expense")
def restore_expense(body: RestoreExpenseBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The undo of `remove-expense`."""
    return _run(command_name=RESTORE_EXPENSE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/restore-finance-document")
def restore_finance_document(body: RestoreFinanceDocumentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The undo of `remove-finance-document` (409 `subject_removed` if its row is gone)."""
    return _run(command_name=RESTORE_FINANCE_DOCUMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/restore-purchase-allocation")
def restore_purchase_allocation(body: RestorePurchaseAllocationBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The undo of `remove-purchase-allocation`."""
    return _run(command_name=RESTORE_PURCHASE_ALLOCATION, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/set-paid-on")
def set_paid_on(body: SetPaidOnBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The day an order or an expense was paid (never in the future; null clears it)."""
    return _run(command_name=SET_PAID_ON, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-supplier-order")
def remove_supplier_order(body: RemoveSupplierOrderBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Take a supplier order out of the books; `note` is the reason. 409 with a split, a link or a payment still on it."""
    return _run(command_name=REMOVE_SUPPLIER_ORDER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/restore-supplier-order")
def restore_supplier_order(body: RestoreSupplierOrderBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The undo of `remove-supplier-order`."""
    return _run(command_name=RESTORE_SUPPLIER_ORDER, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/add-row-payment")
def add_row_payment(body: AddRowPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Record a payment (date, amount per row, who paid, its comprobante) against one or several rows; a row's payments never exceed its total."""
    return _run(command_name=ADD_ROW_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-row-payment")
def remove_row_payment(body: RemoveRowPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Remove a payment (all the rows of its group) with a reason."""
    return _run(command_name=REMOVE_ROW_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/cede-invoice")
def cede_invoice(body: CedeInvoiceBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """A sales invoice was ceded to a factoring company: from now on only what the factor pays counts as collected."""
    return _run(command_name=CEDE_INVOICE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/undo-invoice-cession")
def undo_invoice_cession(body: UndoInvoiceCessionBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Take a cession back with a reason (409 while it has payouts)."""
    return _run(command_name=UNDO_INVOICE_CESSION, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-cession-payout")
def record_cession_payout(body: RecordCessionPayoutBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """What the factor paid the seller for a cession (and what it retains)."""
    return _run(command_name=RECORD_CESSION_PAYOUT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-cession-release")
def record_cession_release(body: RecordCessionReleaseBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The factor released part of a retention."""
    return _run(command_name=RECORD_CESSION_RELEASE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-cession-payout")
def remove_cession_payout(body: RemoveCessionPayoutBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Remove a payout or release recorded by mistake, with a reason."""
    return _run(command_name=REMOVE_CESSION_PAYOUT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/convert-payment-to-payout")
def convert_payment_to_payout(body: ConvertPaymentToPayoutBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """A client payment on a ceded invoice was the factor's settlement: remove it and record the payout, atomically."""
    return _run(command_name=CONVERT_PAYMENT_TO_PAYOUT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/restore-row-payment")
def restore_row_payment(body: RestoreRowPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Bring back a removed payment (all the rows of its group)."""
    return _run(command_name=RESTORE_ROW_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-bank-balance")
def record_bank_balance(body: RecordBankBalanceBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The balance of the company bank account as a person read it on a day (one live reading per account per day)."""
    return _run(command_name=RECORD_BANK_BALANCE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-bank-balance")
def remove_bank_balance(body: RemoveBankBalanceBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Take a reading out, with a reason; the row stays."""
    return _run(command_name=REMOVE_BANK_BALANCE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-tgr-agreement")
def record_tgr_agreement(body: RecordTgrAgreementBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """A Tesorería convenio de pago with its instalments."""
    return _run(command_name=RECORD_TGR_AGREEMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-tgr-giro-totals")
def record_tgr_giro_totals(body: RecordTgrGiroTotalsBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """What Tesorería says each giro costs today with its surcharges, and the day it was read."""
    return _run(command_name=RECORD_TGR_GIRO_TOTALS, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-tgr-agreement")
def remove_tgr_agreement(body: RemoveTgrAgreementBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Take an agreement out, with a reason (409 while an instalment is marked paid)."""
    return _run(command_name=REMOVE_TGR_AGREEMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-tgr-instalment-payment")
def record_tgr_instalment_payment(body: RecordTgrInstalmentPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Mark an instalment of an agreement paid (day and amount)."""
    return _run(command_name=RECORD_TGR_INSTALMENT_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-tgr-instalment-payment")
def remove_tgr_instalment_payment(body: RemoveTgrInstalmentPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Unmark a paid instalment, with a reason."""
    return _run(command_name=REMOVE_TGR_INSTALMENT_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/set-cession-client-due")
def set_cession_client_due(body: SetCessionClientDueBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The day the client must pay the factoring company (null clears it)."""
    return _run(command_name=SET_CESSION_CLIENT_DUE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/record-cession-client-payment")
def record_cession_client_payment(body: RecordCessionClientPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """«El cliente ya pagó a la financiera», with its day."""
    return _run(command_name=RECORD_CESSION_CLIENT_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/remove-cession-client-payment")
def remove_cession_client_payment(body: RemoveCessionClientPaymentBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """Undo «el cliente ya pagó a la financiera», with a reason."""
    return _run(command_name=REMOVE_CESSION_CLIENT_PAYMENT, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/set-assumed-pay-on")
def set_assumed_pay_on(body: SetAssumedPayOnBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """A person's assumed day for paying a supplier order (null clears it)."""
    return _run(command_name=SET_ASSUMED_PAY_ON, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/set-import-estimate")
def set_import_estimate(body: SetImportEstimateBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """A person's estimate of the freight + customs of the shipment of a supplier order, neto (null clears it)."""
    return _run(command_name=SET_IMPORT_ESTIMATE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/link-advance-to-invoice")
def link_advance_to_invoice(body: LinkAdvanceToInvoiceBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """«Ligar el anticipo a la factura»: the sale's advance becomes the factura's first payment (on the day the advance arrived) and stops being separate."""
    return _run(command_name=LINK_ADVANCE_TO_INVOICE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)


@finance_command_router.post("/unlink-advance-from-invoice")
def unlink_advance_from_invoice(body: UnlinkAdvanceFromInvoiceBody, operator: Deciding, repo: FinanceCommandRepo, idempotency_key: IdempotencyKey = None) -> dict[str, Any]:
    """The inverse of the link: the payment comes off the factura and is the sale's advance again."""
    return _run(command_name=UNLINK_ADVANCE_FROM_INVOICE, body=body, repo=repo, operator=operator, idempotency_key=idempotency_key)
