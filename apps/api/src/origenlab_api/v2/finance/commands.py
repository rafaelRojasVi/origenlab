"""The «Finanzas» commands (the fifth, `import_sii_purchases`, is multipart: see `routes.py`).

| Command | What durable fact it records |
|---|---|
| `upsert_expense` | one operating expense for a calendar month (insert or update) |
| `remove_expense` | an expense taken out of the books, with who, when and why (never deleted) |
| `allocate_purchase` | the cases a purchase document paid for, each with its share (replaces the document's live allocations) |
| `remove_purchase_allocation` | one allocation taken away, with a reason (never deleted) |
| `reclassify_purchase` | a purchase document's class corrected (gasto, mercadería, flete); its expense is removed or restored so it is never counted twice |
| `import_sii_giros` | the SII giros vigentes of one day, posted by the local robot (upserts them, closes the ones no longer listed) |
| `record_tax_period` | a month's F29: PPM, total, the day and amount paid (insert or update; `iva.py` reads it) |
| `upsert_supplier_order` | one supplier order placed for a case/quote (insert or update) |
| `set_monthly_target` | the net-sales target for a calendar month |
| `set_partner_rule` | a new partner distribution rule (append-only; most-recent row wins) |
| `upsert_partner_transfer` | money a partner handed over or was paid back (insert or edit at its version) |
| `confirm_partner_transfer` | a transfer confirmed by an operator other than the one who registered it |
| `remove_partner_transfer` / `restore_partner_transfer` | a transfer taken out with a reason, and brought back |
| `allocate_partner_transfer` | what an entrega paid for (replaces its live split in one transaction) |
| `set_paid_by` | who paid a supplier order or an expense |
| `attach_finance_document` (multipart) / `remove_finance_document` | a PDF, JPEG or PNG on any finance row, and its removal |
| `record_bank_balance` / `remove_bank_balance` | the bank balance a person read on a day, and its removal with a reason |
| `record_tgr_agreement` / `remove_tgr_agreement` | a Tesorería convenio with its instalments, and its removal with a reason |
| `record_tgr_giro_totals` | what Tesorería says each giro costs today with its surcharges, and the day it was read |
| `record_tgr_instalment_payment` / `remove_tgr_instalment_payment` | an instalment marked paid (day and amount), and unmarked |
| `set_cession_client_due` | the day the client must pay the factoring company (null clears it) |
| `record_cession_client_payment` / `remove_cession_client_payment` | «el cliente ya pagó a la financiera», and its undo |
| `set_assumed_pay_on` | a person's assumed day for paying a supplier order (null clears it) |
| `set_import_estimate` | a person's estimate of the freight + customs of the shipment of a supplier order, neto (null clears it) |
| `link_advance_to_invoice` / `unlink_advance_from_invoice` | a sale's advance becomes the first payment of its factura (with the advance's own day) in one transaction, and the exact inverse |

All four require `Deciding` (a `viewer` is 403) and an `Idempotency-Key`. The bodies carry a
non-blank `note` via `DecisionBody`. `set_partner_rule` is additionally gated to admin-only at the
route level. An update of an expense or a supplier order names the `expected_version` the operator
saw; a row changed since is a 409 `stale_version`, as in every other V2 command.

**Partners.** The schema names the two partners generically (`partner_a`, `partner_b`; migration
20261122100000). The dashboard still sends and reads its own names for them, so the bodies accept
both and the reads answer in the dashboard's (`partners.py`).
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal

from zoneinfo import ZoneInfo

from pydantic import AfterValidator, AliasChoices, BaseModel, ConfigDict, Field, StrictInt

from origenlab_api.v2.commands import CommandRefused, DecisionBody, as_uuid
from origenlab_api.v2.finance.partners import (
    LEGACY_PARTNER_A_SALARY,
    LEGACY_PARTNER_B_RATE,
    PAID_BY_REFUSAL,
    PAID_BY_VALUES,
    paid_by_from_json,
)

UPSERT_EXPENSE = "upsert_expense"
UPSERT_SUPPLIER_ORDER = "upsert_supplier_order"
SET_MONTHLY_TARGET = "set_monthly_target"
SET_PARTNER_RULE = "set_partner_rule"
IMPORT_SII_PURCHASES = "import_sii_purchases"
REMOVE_EXPENSE = "remove_expense"
RECORD_TAX_PERIOD = "record_tax_period"
REMOVE_TAX_PERIOD = "remove_tax_period"
ALLOCATE_PURCHASE = "allocate_purchase"
REMOVE_PURCHASE_ALLOCATION = "remove_purchase_allocation"
RECLASSIFY_PURCHASE = "reclassify_purchase"
IMPORT_SII_GIROS = "import_sii_giros"
UPSERT_PARTNER_TRANSFER = "upsert_partner_transfer"
CONFIRM_PARTNER_TRANSFER = "confirm_partner_transfer"
REMOVE_PARTNER_TRANSFER = "remove_partner_transfer"
RESTORE_PARTNER_TRANSFER = "restore_partner_transfer"
ALLOCATE_PARTNER_TRANSFER = "allocate_partner_transfer"
SET_PAID_BY = "set_paid_by"
ATTACH_FINANCE_DOCUMENT = "attach_finance_document"
REMOVE_FINANCE_DOCUMENT = "remove_finance_document"
LINK_ORDER_DOCUMENT = "link_order_document"
UNLINK_ORDER_DOCUMENT = "unlink_order_document"
RESTORE_EXPENSE = "restore_expense"
RESTORE_FINANCE_DOCUMENT = "restore_finance_document"
RESTORE_PURCHASE_ALLOCATION = "restore_purchase_allocation"
SET_PAID_ON = "set_paid_on"
REMOVE_SUPPLIER_ORDER = "remove_supplier_order"
RESTORE_SUPPLIER_ORDER = "restore_supplier_order"
ADD_ROW_PAYMENT = "add_row_payment"
REMOVE_ROW_PAYMENT = "remove_row_payment"
CEDE_INVOICE = "cede_invoice"
UNDO_INVOICE_CESSION = "undo_invoice_cession"
RECORD_CESSION_PAYOUT = "record_cession_payout"
RECORD_CESSION_RELEASE = "record_cession_release"
REMOVE_CESSION_PAYOUT = "remove_cession_payout"
CONVERT_PAYMENT_TO_PAYOUT = "convert_payment_to_payout"
RESTORE_ROW_PAYMENT = "restore_row_payment"
UPSERT_SUPPLIER_PAYEE = "upsert_supplier_payee"
PAY_ORDERS_BY_PARTNER = "pay_orders_by_partner"
RECORD_BANK_BALANCE = "record_bank_balance"
REMOVE_BANK_BALANCE = "remove_bank_balance"
RECORD_TGR_AGREEMENT = "record_tgr_agreement"
REMOVE_TGR_AGREEMENT = "remove_tgr_agreement"
RECORD_TGR_INSTALMENT_PAYMENT = "record_tgr_instalment_payment"
REMOVE_TGR_INSTALMENT_PAYMENT = "remove_tgr_instalment_payment"
RECORD_TGR_GIRO_TOTALS = "record_tgr_giro_totals"
SET_CESSION_CLIENT_DUE = "set_cession_client_due"
RECORD_CESSION_CLIENT_PAYMENT = "record_cession_client_payment"
REMOVE_CESSION_CLIENT_PAYMENT = "remove_cession_client_payment"
SET_ASSUMED_PAY_ON = "set_assumed_pay_on"
SET_IMPORT_ESTIMATE = "set_import_estimate"
LINK_ADVANCE_TO_INVOICE = "link_advance_to_invoice"
UNLINK_ADVANCE_FROM_INVOICE = "unlink_advance_from_invoice"


def _since_2020(d: date) -> date:
    if d.year < 2020:
        raise ValueError("la fecha es anterior a 2020")
    return d


def _not_future(d: date) -> date:
    if _since_2020(d) > datetime.now(ZoneInfo("America/Santiago")).date():
        raise ValueError("la fecha está en el futuro")
    return d


#: A day of the calendar (no year 1900); and a day something already happened (never in the future).
SaneDate = Annotated[date, AfterValidator(_since_2020)]
PastDate = Annotated[date, AfterValidator(_not_future)]

FINANCE_COMMAND_NAMES: tuple[str, ...] = (
    LINK_ADVANCE_TO_INVOICE,
    UNLINK_ADVANCE_FROM_INVOICE,
    UPSERT_EXPENSE,
    UPSERT_SUPPLIER_ORDER,
    SET_MONTHLY_TARGET,
    SET_PARTNER_RULE,
    IMPORT_SII_PURCHASES,
    REMOVE_EXPENSE,
    RECORD_TAX_PERIOD,
    REMOVE_TAX_PERIOD,
    ALLOCATE_PURCHASE,
    REMOVE_PURCHASE_ALLOCATION,
    RECLASSIFY_PURCHASE,
    IMPORT_SII_GIROS,
    UPSERT_PARTNER_TRANSFER,
    CONFIRM_PARTNER_TRANSFER,
    REMOVE_PARTNER_TRANSFER,
    RESTORE_PARTNER_TRANSFER,
    ALLOCATE_PARTNER_TRANSFER,
    SET_PAID_BY,
    ATTACH_FINANCE_DOCUMENT,
    REMOVE_FINANCE_DOCUMENT,
    LINK_ORDER_DOCUMENT,
    UNLINK_ORDER_DOCUMENT,
    RESTORE_EXPENSE,
    RESTORE_FINANCE_DOCUMENT,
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
    REMOVE_CESSION_PAYOUT,
    CONVERT_PAYMENT_TO_PAYOUT,
    RESTORE_ROW_PAYMENT,
    UPSERT_SUPPLIER_PAYEE,
    PAY_ORDERS_BY_PARTNER,
    RECORD_BANK_BALANCE,
    REMOVE_BANK_BALANCE,
    RECORD_TGR_AGREEMENT,
    REMOVE_TGR_AGREEMENT,
    RECORD_TGR_INSTALMENT_PAYMENT,
    REMOVE_TGR_INSTALMENT_PAYMENT,
    RECORD_TGR_GIRO_TOTALS,
    SET_CESSION_CLIENT_DUE,
    RECORD_CESSION_CLIENT_PAYMENT,
    REMOVE_CESSION_CLIENT_PAYMENT,
    SET_ASSUMED_PAY_ON,
    SET_IMPORT_ESTIMATE,
    LINK_ADVANCE_TO_INVOICE,
    UNLINK_ADVANCE_FROM_INVOICE,
)

#: The six kinds of row a finance document attaches to (`crm.finance_document.subject_kind`).
DOCUMENT_SUBJECT_KINDS = ("partner_transfer", "expense", "supplier_order", "purchase_document", "invoice", "tax_giro", "invoice_cession")
DOCUMENT_KINDS = ("factura", "boleta", "comprobante", "oc", "aduana", "otro")

EXPENSE_CATEGORIES = frozenset({
    "arriendo", "servidores", "contador", "telefono", "software",
    "viajes", "sueldos", "honorarios", "otros",
})

EXPENSE_PAID_BY = PAID_BY_VALUES  # what the column holds: partner_a, partner_b

PARTNER_RULE_NAMES = frozenset({
    "actual_50_50", "opcion_a", "opcion_b", "opcion_c", "opcion_d",
})


class UpsertExpenseBody(DecisionBody):
    """Add or update an operating expense for a calendar month.

    If `expense_id` is supplied the existing row is updated (must be a manual entry); otherwise a
    new row is inserted. `month` must be the first day of the month.
    """

    expense_id: str | None = None
    #: The version the operator saw; required with `expense_id`.
    expected_version: Annotated[StrictInt, Field(ge=1)] | None = None
    month: SaneDate  # e.g. 2026-11-01 (replaced by the month of `spent_on` when that is given)
    #: The day it was paid; omitted = only the month is known. Not in the future.
    spent_on: PastDate | None = None
    category: str
    amount_clp: Annotated[StrictInt, Field(gt=0)]
    #: Omitted = nobody chose yet (a new expense), or keep what is stored (an edit).
    paid_by: str | None = None
    expense_notes: str | None = None
    #: Withholding of a boleta de honorarios the company pays to the SII (never above `amount_clp`); omitted = none.
    retencion_clp: Annotated[StrictInt, Field(ge=0)] | None = None
    #: The amount carries no IVA.
    sin_iva: bool = False


class RemoveExpenseBody(DecisionBody):
    """Take an expense out of the books (it is never deleted). `reason` is required.

    409 when it is already removed (`expense_removed`) or `expected_version` is stale.
    """

    expense_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]  # stripped by DecisionBody's config


class PurchaseShare(BaseModel):
    model_config = ConfigDict(extra="forbid")

    opportunity_id: str
    #: A fraction of the document: 0.5 is half, 1 is all of it.
    share: Annotated[float, Field(gt=0, le=1)]


class AllocatePurchaseBody(DecisionBody):
    """Say which cases a purchase document paid for. The list REPLACES the document's live allocations
    (an empty list clears them); the shares add up to at most 1 and a case appears once."""

    purchase_document_id: str
    allocations: Annotated[list[PurchaseShare], Field(max_length=40)]


class RemovePurchaseAllocationBody(DecisionBody):
    """Take one allocation away (the row stays). `reason` is required; 409 when already removed."""

    allocation_id: str
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class ReclassifyPurchaseBody(DecisionBody):
    """Correct a purchase document's class. `note` says why.

    A `gasto` becomes `mercaderia` or `flete` (its expense is removed, with the note, so it is not counted
    twice) and back (the expense is restored or created). A customs declaration (`importacion`) and a nota de
    crédito are not reclassifiable (409), except that a nota de crédito may become `personal` (a partner's own purchase, out of
    Gastos; refused while the document is assigned to a sale or linked to an order) and back. Becoming `gasto` is refused while the document is assigned to a sale
    (409 `purchase_document_has_allocations`).
    """

    purchase_document_id: str
    classification: Literal["gasto", "mercaderia", "flete", "personal", "nota_credito"]


class SiiGiro(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folio: Annotated[StrictInt, Field(gt=0)]
    period: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    form: Annotated[StrictInt, Field(ge=1, le=999)]
    issued_on: SaneDate
    due_on: SaneDate
    balance: Annotated[StrictInt, Field(gt=0)]
    # None = this read does not know (keep what is stored); "" = not in a plan; text = the TGR convenio resolution(s).
    convenio: Annotated[str, Field(max_length=120)] | None = None


class ImportSiiGirosBody(DecisionBody):
    """The full list of giros vigentes the SII showed on `read_on`. Every stored vigente giro missing from
    the list becomes cerrado. An empty list is valid (nothing is owed any more)."""

    read_on: SaneDate
    giros: Annotated[list[SiiGiro], Field(max_length=200)]


class RecordTaxPeriodBody(DecisionBody):
    """Record what the owner knows of a month's F29. `period` is `YYYY-MM`.

    The month's IVA débito/crédito/remanente are computed on read; `vat_debit`, `vat_credit` and
    `carried_credit` are only for the F29's own figures when typed. `source` is `f29` when the F29's
    total is given, else `estimado`. An update names the `expected_version` of the row it read.
    """

    period: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    expected_version: Annotated[StrictInt, Field(ge=1)] | None = None
    vat_debit: Annotated[StrictInt, Field(ge=0)] | None = None
    vat_credit: Annotated[StrictInt, Field(ge=0)] | None = None
    carried_credit: Annotated[StrictInt, Field(ge=0)] | None = None
    ppm_rate: Annotated[float, Field(ge=0, le=0.1)] | None = None  # a fraction: 0.0025 is 0,25 %; 25 typed in a % form is no rate
    ppm_amount: Annotated[StrictInt, Field(ge=0)] | None = None
    f29_total: Annotated[StrictInt, Field(ge=0)] | None = None
    paid_on: PastDate | None = None
    paid_amount: Annotated[StrictInt, Field(ge=0)] | None = None
    source: str | None = None
    tax_notes: str | None = None


class RemoveTaxPeriodBody(DecisionBody):
    """Take a month's F29 that was noted by mistake out: the month goes back to «falta anotar» (`source` estimado, the F29's figures empty; the PPM rate stays),
    keeping its history. `note` is the reason. `expected_version` is the row's. 409 `tax_period_has_payment` while the F29 has its payment noted, unless
    `clear_payment` says that payment goes too. The undo is `record-tax-period` again with the same values."""

    period: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    expected_version: Annotated[StrictInt, Field(ge=1)]
    clear_payment: bool = False


class UpsertSupplierOrderBody(DecisionBody):
    """Add or update a supplier order placed for a case/quote.

    If `order_id` is supplied the existing row is updated; otherwise a new row is inserted.
    `amount_clp` is the CLP equivalent when the order is in a foreign currency.
    `received_on` marks delivery.
    """

    order_id: str | None = None
    #: The version the operator saw; required with `order_id`.
    expected_version: Annotated[StrictInt, Field(ge=1)] | None = None
    opportunity_id: str | None = None
    quote_id: str | None = None
    supplier_name: str
    ordered_on: SaneDate
    paid_on: PastDate | None = None
    amount_original: Annotated[float, Field(gt=0, strict=True)]
    currency: Annotated[str, Field(min_length=3, max_length=3)] = "CLP"
    amount_clp: Annotated[StrictInt, Field(gt=0)] | None = None
    expected_arrival_on: SaneDate | None = None
    received_on: PastDate | None = None
    order_notes: str | None = None
    #: Who paid it: omitted keeps what is stored (a new order is paid by `empresa`).
    paid_by: str | None = None
    #: The row is a cost estimated from a quote, not an order placed with the supplier (never a payment to make). Omitted = false: saving
    #: an order as it is now makes it the real one.
    is_estimate: bool = False


class SetMonthlyTargetBody(DecisionBody):
    """Set the net-sales target for a calendar month. `month` must be the first day of the month."""

    month: SaneDate  # e.g. 2026-11-01
    sales_target_net: Annotated[StrictInt, Field(gt=0)]
    target_notes: str | None = None


class SetPartnerRuleBody(DecisionBody):
    """Add a new partner distribution rule (append-only; most-recent by valid_from wins).

    Admin-only. `valid_from` is the first day the new rule applies.
    """

    valid_from: SaneDate
    rule_name: str
    #: The monthly rent the rule splits. An operator's input: there is no default amount.
    arriendo_clp: Annotated[StrictInt, Field(gt=0)]
    #: Partner B's monthly rate on the capital lent (opción D); the dashboard's name is accepted too.
    partner_b_rate: Annotated[float | None, Field(ge=0, le=1, validation_alias=AliasChoices(
        "partner_b_rate", LEGACY_PARTNER_B_RATE))] = None
    #: Partner A's monthly salary before the split (opción B/C); the dashboard's name is accepted too.
    partner_a_salary: Annotated[StrictInt, Field(ge=0, validation_alias=AliasChoices(
        "partner_a_salary", LEGACY_PARTNER_A_SALARY))] = 0
    arriendo_pct_empresa: Annotated[float, Field(ge=0, le=1)] = 0.0
    split_pct: Annotated[float, Field(ge=0, le=1)] = 0.5
    #: Net CLP from which a sale is expected to carry an advance (the contador's `ventas_sin_anticipo`).
    anticipo_min_net: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)] = 1_000_000
    rule_notes: str | None = None


class UpsertPartnerTransferBody(DecisionBody):
    """Register money moving between a partner and the company, or edit it at the version read.

    `partner` is `sebastian` / `tatiana` (the dashboard's names) or `partner_b` / `partner_a`. `direction` `in`: the
    partner hands money over (an entrega); `out`: the company pays the partner (te volvió, a retiro). The operator is
    the session's, never a field. An edit clears a confirmation: what was confirmed is no longer what is stored.
    """

    transfer_id: str | None = None
    expected_version: Annotated[StrictInt, Field(ge=1)] | None = None
    partner: str
    direction: Literal["in", "out"]
    transferred_on: PastDate
    #: Whole pesos.
    amount_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]
    paid_to: Literal["empresa", "proveedor"] = "empresa"
    transfer_notes: str | None = None
    #: true: settles accounts from before the accounts start (counts in Caja, not in Mi plata). None: keep what is stored (false when new).
    before_start: bool | None = None
    #: A second identical registration a moment later is refused (a double click); `true` says «es otra entrega igual».
    confirm_duplicate: bool = False


class ConfirmPartnerTransferBody(DecisionBody):
    """Confirm a transfer at the version read. 409 when the operator is the one who registered it."""

    transfer_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class RemovePartnerTransferBody(DecisionBody):
    """Take a transfer out (it stays, restorable). `reason` is required."""

    transfer_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class RestorePartnerTransferBody(DecisionBody):
    """Bring a removed transfer back."""

    transfer_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class TransferAllocation(BaseModel):
    """What part of an entrega paid for exactly one thing: an order, a purchase document, an expense, a case or a retiro."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    amount_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]
    supplier_order_id: str | None = None
    purchase_document_id: str | None = None
    expense_id: str | None = None
    opportunity_id: str | None = None
    is_retiro: bool = False
    note: Annotated[str, Field(max_length=500)] | None = None


class AllocatePartnerTransferBody(DecisionBody):
    """Split an entrega. The list REPLACES the live split (an empty list clears it); the amounts add up to at most the transfer's."""

    transfer_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    allocations: Annotated[list[TransferAllocation], Field(max_length=60)]


class SetPaidByBody(DecisionBody):
    """Who paid a supplier order or an expense: `sebastian` or `tatiana` (or `partner_b` / `partner_a`); never `empresa`."""

    subject_kind: Literal["supplier_order", "expense", "purchase_document"]
    subject_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    paid_by: str | None = None  # null = nobody chose: «Pagó con» can be cleared back


class LinkOrderDocumentBody(DecisionBody):
    """Say that a purchase document is the invoice (`factura`) of a supplier order, or the customs document that cleared it
    (`aduana`), or that they are NOT the same purchase (`distinta`: the «revisar» warning stops). The operator is the session's."""

    supplier_order_id: str
    purchase_document_id: str
    kind: Literal["factura", "aduana", "distinta"]
    #: A `factura` whose total differs from the order's is refused unless the link says it is a partial invoice.
    partial: bool = False


class UnlinkOrderDocumentBody(DecisionBody):
    """Take a link (or a «not the same» decision) back, at the version read; the reason stays in the Registro."""

    link_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    reason: Annotated[str, Field(min_length=1, max_length=500)]


class RestoreExpenseBody(DecisionBody):
    """Bring a removed expense back (the undo of `remove-expense`)."""

    expense_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class RestoreFinanceDocumentBody(DecisionBody):
    """Bring a removed file back onto its row (the row must be there)."""

    document_id: str


class RestorePurchaseAllocationBody(DecisionBody):
    """Bring a removed purchase allocation back (the shares of its document must still add up to at most 1)."""

    allocation_id: str


class SetPaidOnBody(DecisionBody):
    """The day an order or an expense was paid; `null` clears it. Never in the future."""

    subject_kind: Literal["supplier_order", "expense", "purchase_document"]
    subject_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    paid_on: PastDate | None = None


class RemoveSupplierOrderBody(DecisionBody):
    """Take a supplier order out of the books (never deleted); `note` is the reason. 409 while it holds a split of an entrega, a live
    link to a factura or a live payment: undo those first. The order, its manual paid-on and who paid come back with `restore-supplier-order`."""

    order_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class RestoreSupplierOrderBody(DecisionBody):
    """The undo of `remove-supplier-order`."""

    order_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class RowPaymentLine(BaseModel):
    """The part of a payment that pays one row."""

    model_config = ConfigDict(extra="forbid")

    subject_kind: Literal["supplier_order", "expense", "purchase_document"]
    subject_id: str
    amount_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]


class AddRowPaymentBody(DecisionBody):
    """One payment (a bank transfer, a receipt) against one or several rows. A row is paid in full when its payments reach its total;
    `lines` split one transfer across rows (each row's payments may not exceed its total). `finance_document_id` is the comprobante
    already attached to one of the rows. `paid_by` omitted or null = nobody said.

    `with_partner_entrega` (only with `paid_by` Sebastián, and with at least one purchase document among the rows): his money paid it, so the same
    transaction also records his entrega (paid to the supplier, por confirmar) split onto the purchase documents, exactly as paying an order by
    him does. What he had already put in for a document (an entrega already split onto it) is not counted twice. `remove-row-payment` takes the
    entrega back with the payment and `restore-row-payment` brings both back."""

    paid_on: PastDate
    paid_by: str | None = None
    with_partner_entrega: bool = False
    finance_document_id: str | None = None
    lines: Annotated[list[RowPaymentLine], Field(min_length=1, max_length=20)]


class RemoveRowPaymentBody(DecisionBody):
    """Remove a payment (every row of its `payment_group`); `note` is the reason."""

    payment_group: str


class CedeInvoiceBody(DecisionBody):
    """A sales invoice was ceded to a factoring company (the SII «Registro de transferencia de crédito» notice proves it).
    `expected_version` is the invoice's (from `facturas-venta`); `amount_ceded` omitted = the invoice total. The debtor then pays the
    factor, so the invoice's own client payments stop counting; what the factor pays the seller is `record-cession-payout`."""

    invoice_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    ceded_on: PastDate
    factor_name: Annotated[str, Field(min_length=1, max_length=200)]
    factor_rut: Annotated[str, Field(max_length=20)] | None = None
    amount_ceded: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)] | None = None


class UndoInvoiceCessionBody(DecisionBody):
    """Take a cession back (it was a mistake); `note` is the reason. 409 while it still has payouts: remove them first."""

    cession_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class RecordCessionPayoutBody(DecisionBody):
    """What the factor paid the seller: `amount_received` on `paid_on`, and `retained_amount` it keeps until the debtor pays.
    The discount is what is left of the amount ceded. `finance_document_id` is the settlement already attached to the cession or its invoice."""

    cession_id: str
    paid_on: PastDate
    amount_received: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]
    retained_amount: Annotated[StrictInt, Field(ge=0, le=1_000_000_000_000)] = 0
    finance_document_id: str | None = None


class RecordCessionReleaseBody(DecisionBody):
    """The factor released (part of) a retention: `amount_received` on `paid_on`, never more than what it still holds."""

    cession_id: str
    paid_on: PastDate
    amount_received: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]
    finance_document_id: str | None = None


class RemoveCessionPayoutBody(DecisionBody):
    """Remove a payout or a release recorded by mistake; `note` is the reason."""

    payout_id: str


class ConvertPaymentToPayoutBody(DecisionBody):
    """A client payment on a ceded invoice was really the factor's settlement: remove that payment and record a payout of the same
    amount on the same day, in one step. `payment_id` is the `crm.invoice_payment` (from `facturas-venta`); `note` says why."""

    payment_id: str


class RestoreRowPaymentBody(DecisionBody):
    """Bring a removed payment (every row of its `payment_group`) back; the undo of `remove-row-payment`."""

    payment_group: str


class UpsertSupplierPayeeBody(DecisionBody):
    """Where to pay one supplier («Datos para pagar»), typed once. `supplier_key` is the supplier part of an order's name (the text before
    « — »), any case; `nosotros` is the company's own account. A key already stored is edited at `expected_version` (the version read)."""

    supplier_key: Annotated[str, Field(min_length=1, max_length=120)]
    details: Annotated[str, Field(min_length=1, max_length=2000)]
    expected_version: Annotated[StrictInt, Field(ge=1)] | None = None


class PayOrdersByPartnerBody(DecisionBody):
    """Sebastián pays a group of unpaid supplier orders, in one transaction: his entrega, split over the orders. `paid_to` `empresa`: he
    transferred to us (each order gets what it owes; less money is split by what each owes; the orders stay owed until we pay them).
    `proveedor`: he paid the supplier himself (e.g. by Wise): a peso order gets exactly what it owes, the foreign ones share the rest by
    what each owes and take it as their real cost, and every order is marked paid by him that day. The entrega stays por confirmar."""

    order_ids: Annotated[list[str], Field(min_length=1, max_length=20)]
    paid_to: Literal["empresa", "proveedor"]
    transferred_on: PastDate
    #: The pesos that left his account (with Wise: what Wise charged him).
    amount_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]
    transfer_notes: Annotated[str, Field(max_length=500)] | None = None


class RecordBankBalanceBody(DecisionBody):
    """The balance of the company bank account as a person read it on `read_on` (the day of the statement; never in the future).

    `account` is a label (the bank and last digits) or `todas` for the sum of every account; one live reading per account per day (409
    `bank_balance_exists`: remove the old one first). `balance_note` is where it was read from. Whole pesos, zero allowed.
    """

    read_on: PastDate
    account: Annotated[str, Field(min_length=1, max_length=60)] = "todas"
    amount_clp: Annotated[StrictInt, Field(ge=0, le=1_000_000_000_000)]
    balance_note: Annotated[str, Field(min_length=1, max_length=500)] | None = None


class RemoveBankBalanceBody(DecisionBody):
    """Take a reading out (the row stays); `note` is the reason. Its inverse is recording it again."""

    balance_id: str


class TgrInstalment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    number: Annotated[StrictInt, Field(ge=1, le=360)]
    due_on: SaneDate
    amount_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]


class RecordTgrAgreementBody(DecisionBody):
    """A Tesorería convenio de pago: its `resolution`, the day agreed, the SII giro folios it covers (1 to 20), its total and its instalments
    (each number once). One live agreement per resolution (409 `tgr_agreement_exists`)."""

    resolution: Annotated[str, Field(min_length=1, max_length=60)]
    agreed_on: PastDate
    giro_folios: Annotated[list[Annotated[StrictInt, Field(gt=0)]], Field(min_length=1, max_length=20)]
    total_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]
    has_condonacion: bool = False
    agreement_note: Annotated[str, Field(min_length=1, max_length=500)] | None = None
    instalments: Annotated[list[TgrInstalment], Field(min_length=1, max_length=120)]


class TgrGiroTotal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folio: Annotated[StrictInt, Field(gt=0)]
    total_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]


class RecordTgrGiroTotalsBody(DecisionBody):
    """What Tesorería says each giro costs on `read_on` WITH reajuste, interés and multa (its Certificado de Deuda Fiscal). Each folio must be a giro
    the SII read stored; a read older than the one stored for a giro is refused (409 `tgr_read_older`). The SII balance is not touched."""

    read_on: PastDate
    giros: Annotated[list[TgrGiroTotal], Field(min_length=1, max_length=20)]


class RemoveTgrAgreementBody(DecisionBody):
    """Take an agreement out (the row stays); `note` is the reason. 409 while one of its instalments is marked paid: unmark it first."""

    agreement_id: str


class RecordTgrInstalmentPaymentBody(DecisionBody):
    """An instalment was paid on `paid_on` for `paid_amount_clp`, at the version read (409 when it is already marked paid)."""

    instalment_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    paid_on: PastDate
    paid_amount_clp: Annotated[StrictInt, Field(gt=0, le=1_000_000_000_000)]


class RemoveTgrInstalmentPaymentBody(DecisionBody):
    """The undo of `record-tgr-instalment-payment`, at the version read; `note` is the reason."""

    instalment_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class SetCessionClientDueBody(DecisionBody):
    """The day the client must pay the factoring company, at the cession's version; `null` clears it. Its inverse is the same command with the old value."""

    cession_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    client_due_on: SaneDate | None = None


class RecordCessionClientPaymentBody(DecisionBody):
    """«El cliente ya pagó a la financiera» on `paid_on` (never in the future, not before the cession), at the cession's version."""

    cession_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    paid_on: PastDate


class RemoveCessionClientPaymentBody(DecisionBody):
    """The undo of `record-cession-client-payment`, at the cession's version; `note` is the reason."""

    cession_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]


class SetAssumedPayOnBody(DecisionBody):
    """The day a person assumes a supplier order will be paid, only to place it on the calendar; `null` clears it. It also dates the import costs
    (freight, customs, IVA) of the order's shipment, so it may be set on an order that is already paid. It never counts as paid."""

    order_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    assumed_pay_on: SaneDate | None = None


class SetImportEstimateBody(DecisionBody):
    """A person's estimate of what the import of the shipment of this supplier order will cost (freight + customs + clearance, whole CLP neto);
    `null` clears it. One per shipment: when several orders of a shipment carry one, the latest typed counts. Real documents replace it."""

    order_id: str
    expected_version: Annotated[StrictInt, Field(ge=1)]
    import_estimate_clp: Annotated[StrictInt, Field(ge=0, le=1_000_000_000_000)] | None = None
    #: The inverse of an edit: the old value goes back with the day it was typed and the person who typed it (the snapshot shows both), so the
    #: «latest typed» rule of the shipment sees the old estimate as old again. Both together, and only with a value.
    restore_at: datetime | None = None
    restore_by_operator_id: str | None = None


class LinkAdvanceToInvoiceBody(DecisionBody):
    """«Ligar el anticipo a la factura»: the advance a client paid with the OC (`crm.opportunity.advance_received_*`) is the same money as a payment
    of this factura. One transaction records it as the factura's first payment, dated the day the advance arrived (so an advance received before the
    accounts started stays before them), and clears the standalone advance. Both versions are the ones the person saw."""

    opportunity_id: str
    opportunity_version: Annotated[StrictInt, Field(ge=1)]
    invoice_id: str
    invoice_version: Annotated[StrictInt, Field(ge=1)]


class UnlinkAdvanceFromInvoiceBody(DecisionBody):
    """The exact inverse: the payment (named) comes off the factura and its amount and day are the sale's advance again (the sale must have none)."""

    opportunity_id: str
    opportunity_version: Annotated[StrictInt, Field(ge=1)]
    invoice_id: str
    invoice_version: Annotated[StrictInt, Field(ge=1)]
    payment_id: str


class RemoveFinanceDocumentBody(DecisionBody):
    """Remove one finance document; `note` is the reason."""

    document_id: str


def _require_version(row_id: str | None, expected_version: int | None) -> None:
    """An update names the version it was read at; an insert names none."""
    if row_id and expected_version is None:
        raise CommandRefused(422, "expected_version_required",
                             "an update names the expected_version of the row it was read at")


def payee_key(supplier_name: str | None) -> str:
    """The `crm.supplier_payee` key of an order's supplier: the text before « — », case and spaces folded («Proveedor Ficticio — pedido 9» → «proveedor ficticio»)."""
    return " ".join((supplier_name or "").split()).split(" — ")[0].casefold().strip()  # spaces folded first: the same key twice over


def validated_finance(command_name: str, body: Any) -> dict[str, Any]:
    """Field-level validation that needs no database, in one place."""
    fields: dict[str, Any] = {"note": body.note.strip()}

    if isinstance(body, UpsertExpenseBody):
        if body.category not in EXPENSE_CATEGORIES:
            raise CommandRefused(422, "expense_category_invalid",
                                 f"category must be one of {sorted(EXPENSE_CATEGORIES)}")
        paid_by = paid_by_from_json(body.paid_by) if body.paid_by else None  # "" = nobody chose
        if body.paid_by and paid_by is None:
            raise CommandRefused(422, "expense_paid_by_invalid", PAID_BY_REFUSAL)
        _require_version(body.expense_id, body.expected_version)
        if body.spent_on is not None:
            body.month = body.spent_on.replace(day=1)
        if body.month.day != 1:
            raise CommandRefused(422, "expense_month_not_first_day",
                                 "month must be the first day of the month (e.g. 2026-11-01)")
        fields.update({
            "expense_id": str(body.expense_id) if body.expense_id else None,
            "month": body.month,
            "spent_on": body.spent_on,
            "category": body.category,
            "expected_version": body.expected_version,
            "amount_clp": body.amount_clp,
            "paid_by": paid_by, "paid_by_said": "paid_by" in body.model_fields_set,
            "expense_notes": (body.expense_notes or "").strip() or None,
            "retencion_clp": body.retencion_clp or None, "sin_iva": body.sin_iva,
        })
        if fields["retencion_clp"] and fields["retencion_clp"] > body.amount_clp:
            raise CommandRefused(422, "expense_retencion_above_amount", "la retención no puede ser mayor que el monto del gasto")

    elif isinstance(body, RemoveExpenseBody):
        fields.update({"expense_id": str(body.expense_id), "expected_version": body.expected_version,
                       "reason": body.reason})

    elif isinstance(body, AllocatePurchaseBody):
        shares: dict[str, Decimal] = {}
        for a in body.allocations:
            case = str(as_uuid(a.opportunity_id, "opportunity_id"))
            if case in shares:
                raise CommandRefused(422, "allocation_case_repeated", "a case may appear once per document")
            shares[case] = Decimal(str(a.share)).quantize(Decimal("0.00001"))
        total = sum(shares.values(), Decimal(0))
        adjusted: dict[str, str] = {}
        # 0.3333 three ways: the last one closes the whole to the peso. Only equal shares: a typed 0.5 + 0.4999 is the operator's.
        if shares and Decimal("0.9999") <= total < 1 and max(shares.values()) == min(shares.values()):
            last = next(reversed(shares))
            adjusted[last] = str(1 - total)
            shares[last] += 1 - total
            total = Decimal(1)
        if total > 1:
            raise CommandRefused(422, "allocation_shares_over_one", "the shares of a document add up to at most 100 %")
        if any(v <= 0 for v in shares.values()):
            raise CommandRefused(422, "allocation_share_too_small", "a share must be at least 0,001 %")
        fields.update({"purchase_document_id": str(as_uuid(body.purchase_document_id, "purchase_document_id")),
                       "allocations": shares, "share_adjusted": adjusted})

    elif isinstance(body, RemovePurchaseAllocationBody):
        fields.update({"allocation_id": str(as_uuid(body.allocation_id, "allocation_id")), "reason": body.reason})

    elif isinstance(body, ReclassifyPurchaseBody):
        fields.update({"purchase_document_id": str(as_uuid(body.purchase_document_id, "purchase_document_id")),
                       "classification": body.classification})

    elif isinstance(body, ImportSiiGirosBody):
        folios = [g.folio for g in body.giros]
        if len(set(folios)) != len(folios):
            raise CommandRefused(422, "giro_folio_repeated", "a folio may appear once in the list")
        try:
            giros = [{"folio": g.folio, "period": date.fromisoformat(g.period + "-01"), "form": g.form,
                      "issued_on": g.issued_on, "due_on": g.due_on, "balance": g.balance,
                      "convenio": None if g.convenio is None else g.convenio.strip()} for g in body.giros]
        except ValueError as exc:  # e.g. year 0000 passes the pattern but is no date
            raise CommandRefused(422, "giro_period_invalid", "period must be a real month, YYYY-MM") from exc
        fields.update({"read_on": body.read_on, "giros": giros})

    elif isinstance(body, RecordTaxPeriodBody):
        if body.source not in (None, "estimado", "f29"):
            raise CommandRefused(422, "tax_period_source_invalid", "source must be estimado or f29")
        if (body.paid_on is None) != (body.paid_amount is None):
            raise CommandRefused(422, "tax_period_payment_incomplete", "paid_on and paid_amount go together")
        fields.update({
            "period": date.fromisoformat(body.period + "-01"),
            "expected_version": body.expected_version,
            "vat_debit": body.vat_debit, "vat_credit": body.vat_credit, "carried_credit": body.carried_credit,
            "ppm_rate": body.ppm_rate, "ppm_amount": body.ppm_amount, "f29_total": body.f29_total,
            "paid_on": body.paid_on, "paid_amount": body.paid_amount,
            "source": body.source or ("f29" if body.f29_total is not None else "estimado"),
            "tax_notes": (body.tax_notes or "").strip() or None,
        })

    elif isinstance(body, RemoveTaxPeriodBody):
        fields.update({"period": date.fromisoformat(body.period + "-01"), "expected_version": body.expected_version, "clear_payment": body.clear_payment})

    elif isinstance(body, UpsertSupplierOrderBody):
        if body.expected_arrival_on is not None and body.expected_arrival_on < body.ordered_on:
            raise CommandRefused(422, "arrival_before_ordered",
                                 "expected_arrival_on cannot be before ordered_on")
        if body.received_on is not None and body.received_on < body.ordered_on:
            raise CommandRefused(422, "received_before_ordered",
                                 "received_on cannot be before ordered_on")
        _require_version(body.order_id, body.expected_version)
        paid_by = paid_by_from_json(body.paid_by) if body.paid_by else None
        if body.paid_by and paid_by is None:
            raise CommandRefused(422, "paid_by_invalid", PAID_BY_REFUSAL)
        if body.currency.upper() == "CLP" and body.amount_clp is None and round(body.amount_original) < 1:
            raise CommandRefused(422, "amount_clp_required", "a CLP order is at least one peso")
        # a foreign order without its pesos is converted with the stored daily rate when it is written (`_upsert_supplier_order`)
        fields.update({
            "order_id": str(body.order_id) if body.order_id else None,
            "expected_version": body.expected_version,
            "opportunity_id": str(body.opportunity_id) if body.opportunity_id else None,
            "quote_id": str(body.quote_id) if body.quote_id else None,
            "supplier_name": body.supplier_name.strip(),
            "ordered_on": body.ordered_on,
            "paid_on": body.paid_on,
            "amount_original": body.amount_original,
            "currency": body.currency.upper(),
            "amount_clp": body.amount_clp or (round(body.amount_original) if body.currency.upper() == "CLP" else None),  # a foreign order without pesos is converted on write
            "expected_arrival_on": body.expected_arrival_on,
            "received_on": body.received_on,
            "order_notes": (body.order_notes or "").strip() or None,
            "paid_by": paid_by, "paid_by_said": "paid_by" in body.model_fields_set, "is_estimate": body.is_estimate,
        })

    elif isinstance(body, SetMonthlyTargetBody):
        if body.month.day != 1:
            raise CommandRefused(422, "target_month_not_first_day",
                                 "month must be the first day of the month (e.g. 2026-11-01)")
        fields.update({
            "month": body.month,
            "sales_target_net": body.sales_target_net,
            "target_notes": (body.target_notes or "").strip() or None,
        })

    elif isinstance(body, SetPartnerRuleBody):
        if body.rule_name not in PARTNER_RULE_NAMES:
            raise CommandRefused(422, "partner_rule_name_invalid",
                                 f"rule_name must be one of {sorted(PARTNER_RULE_NAMES)}")
        fields.update({
            "valid_from": body.valid_from,
            "rule_name": body.rule_name,
            "arriendo_clp": body.arriendo_clp,
            "partner_b_rate": body.partner_b_rate,
            "partner_a_salary": body.partner_a_salary,
            "arriendo_pct_empresa": body.arriendo_pct_empresa,
            "split_pct": body.split_pct,
            "anticipo_min_net": body.anticipo_min_net,
            "rule_notes": (body.rule_notes or "").strip() or None,
        })

    elif isinstance(body, UpsertPartnerTransferBody):
        partner = paid_by_from_json(body.partner)
        if partner not in ("partner_a", "partner_b"):
            raise CommandRefused(422, "partner_invalid", "partner must be sebastian or tatiana")
        _require_version(body.transfer_id, body.expected_version)
        fields.update({
            "transfer_id": str(as_uuid(body.transfer_id, "transfer_id")) if body.transfer_id else None,
            "expected_version": body.expected_version, "partner": partner, "direction": body.direction,
            "transferred_on": body.transferred_on, "amount_clp": body.amount_clp, "paid_to": body.paid_to,
            "transfer_notes": (body.transfer_notes or "").strip() or None, "confirm_duplicate": body.confirm_duplicate, "before_start": body.before_start})

    elif isinstance(body, (ConfirmPartnerTransferBody, RestorePartnerTransferBody, RemovePartnerTransferBody)):
        fields.update({"transfer_id": str(as_uuid(body.transfer_id, "transfer_id")), "expected_version": body.expected_version})
        if isinstance(body, RemovePartnerTransferBody):
            fields["reason"] = body.reason

    elif isinstance(body, AllocatePartnerTransferBody):
        items = []
        for a in body.allocations:
            targets = {k: str(as_uuid(v, k)) for k in ("supplier_order_id", "purchase_document_id", "expense_id", "opportunity_id")
                       if (v := getattr(a, k))}
            if len(targets) + int(a.is_retiro) == 0:
                raise CommandRefused(422, "allocation_target_required", "each part says what it paid for")
            if len(targets) + int(a.is_retiro) > 1:
                raise CommandRefused(422, "allocation_one_target", "each part pays for exactly one thing")
            items.append({"amount_clp": a.amount_clp, "is_retiro": a.is_retiro, "note": (a.note or "").strip() or None,
                          **{k: targets.get(k) for k in ("supplier_order_id", "purchase_document_id", "expense_id", "opportunity_id")}})
        if sum(i["amount_clp"] for i in items) > 1_000_000_000_000:
            raise CommandRefused(422, "allocation_over_transfer", "the parts add up to more than any transfer")
        fields.update({"transfer_id": str(as_uuid(body.transfer_id, "transfer_id")),
                       "expected_version": body.expected_version, "allocations": items})

    elif isinstance(body, SetPaidByBody):
        paid_by = paid_by_from_json(body.paid_by) if body.paid_by else None
        if body.paid_by and paid_by is None:
            raise CommandRefused(422, "paid_by_invalid", PAID_BY_REFUSAL)
        fields.update({"subject_kind": body.subject_kind, "subject_id": str(as_uuid(body.subject_id, "subject_id")),
                       "expected_version": body.expected_version, "paid_by": paid_by})

    elif isinstance(body, LinkOrderDocumentBody):
        fields.update({"supplier_order_id": str(as_uuid(body.supplier_order_id, "supplier_order_id")),
                       "purchase_document_id": str(as_uuid(body.purchase_document_id, "purchase_document_id")), "kind": body.kind,
                       "partial": body.partial})

    elif isinstance(body, UnlinkOrderDocumentBody):
        fields.update({"link_id": str(as_uuid(body.link_id, "link_id")), "expected_version": body.expected_version, "reason": body.reason})

    elif isinstance(body, (RemoveFinanceDocumentBody, RestoreFinanceDocumentBody)):
        fields.update({"document_id": str(as_uuid(body.document_id, "document_id"))})

    elif isinstance(body, RestoreExpenseBody):
        fields.update({"expense_id": str(as_uuid(body.expense_id, "expense_id")), "expected_version": body.expected_version})

    elif isinstance(body, RestorePurchaseAllocationBody):
        fields.update({"allocation_id": str(as_uuid(body.allocation_id, "allocation_id"))})

    elif isinstance(body, (RemoveSupplierOrderBody, RestoreSupplierOrderBody)):
        fields.update({"order_id": str(as_uuid(body.order_id, "order_id")), "expected_version": body.expected_version})

    elif isinstance(body, AddRowPaymentBody):
        paid_by = paid_by_from_json(body.paid_by) if body.paid_by else None
        if body.paid_by and paid_by is None:
            raise CommandRefused(422, "paid_by_invalid", PAID_BY_REFUSAL)
        lines = [{"subject_kind": x.subject_kind, "subject_id": str(as_uuid(x.subject_id, "subject_id")), "amount_clp": x.amount_clp} for x in body.lines]
        if len({(x["subject_kind"], x["subject_id"]) for x in lines}) != len(lines):
            raise CommandRefused(422, "duplicate_payment_row", "a row appears twice in the same payment; add its amounts together")
        if body.with_partner_entrega and paid_by != "partner_b":
            raise CommandRefused(422, "entrega_needs_sebastian", "solo un pago con plata de Sebastián registra su entrega: elige «Pagó con: Sebastián»")
        if body.with_partner_entrega and not any(x["subject_kind"] == "purchase_document" for x in lines):
            raise CommandRefused(422, "entrega_needs_purchase_document", "la entrega se registra al pagar facturas de compra; un pedido se paga con «Pago a proveedor» de Sebastián")
        fields.update({"paid_on": body.paid_on, "paid_by": paid_by, "lines": lines, "with_partner_entrega": body.with_partner_entrega,
                       "finance_document_id": str(as_uuid(body.finance_document_id, "finance_document_id")) if body.finance_document_id else None})

    elif isinstance(body, RemoveRowPaymentBody):
        fields.update({"payment_group": str(as_uuid(body.payment_group, "payment_group"))})

    elif isinstance(body, CedeInvoiceBody):
        fields.update({"invoice_id": str(as_uuid(body.invoice_id, "invoice_id")), "expected_version": body.expected_version, "ceded_on": body.ceded_on,
                       "factor_name": body.factor_name.strip(), "factor_rut": (body.factor_rut or "").strip() or None, "amount_ceded": body.amount_ceded})
        if not fields["factor_name"]:
            raise CommandRefused(422, "factor_name_blank", "the factoring company needs a name")

    elif isinstance(body, UndoInvoiceCessionBody):
        fields.update({"cession_id": str(as_uuid(body.cession_id, "cession_id")), "expected_version": body.expected_version})

    elif isinstance(body, (RecordCessionPayoutBody, RecordCessionReleaseBody)):
        fields.update({"cession_id": str(as_uuid(body.cession_id, "cession_id")), "paid_on": body.paid_on, "amount_received": body.amount_received,
                       "retained_amount": getattr(body, "retained_amount", 0),
                       "finance_document_id": str(as_uuid(body.finance_document_id, "finance_document_id")) if body.finance_document_id else None,
                       "kind": "payout" if isinstance(body, RecordCessionPayoutBody) else "release"})

    elif isinstance(body, ConvertPaymentToPayoutBody):
        fields.update({"payment_id": str(as_uuid(body.payment_id, "payment_id"))})

    elif isinstance(body, RestoreRowPaymentBody):
        fields.update({"payment_group": str(as_uuid(body.payment_group, "payment_group"))})

    elif isinstance(body, RemoveCessionPayoutBody):
        fields.update({"payout_id": str(as_uuid(body.payout_id, "payout_id"))})

    elif isinstance(body, UpsertSupplierPayeeBody):
        key, details = payee_key(body.supplier_key), body.details.strip()
        if not key or not details:
            raise CommandRefused(422, "supplier_payee_empty", "escribe el proveedor y sus datos para pagar")
        fields.update({"supplier_key": key, "details": details, "expected_version": body.expected_version})

    elif isinstance(body, PayOrdersByPartnerBody):
        ids = [str(as_uuid(i, "order_id")) for i in body.order_ids]
        if len(set(ids)) != len(ids):
            raise CommandRefused(422, "order_repeated", "un pedido aparece dos veces")
        fields.update({"order_ids": ids, "paid_to": body.paid_to, "transferred_on": body.transferred_on, "amount_clp": body.amount_clp,
                       "transfer_notes": (body.transfer_notes or "").strip() or None})

    elif isinstance(body, SetPaidOnBody):
        fields.update({"subject_kind": body.subject_kind, "subject_id": str(as_uuid(body.subject_id, "subject_id")),
                       "expected_version": body.expected_version, "paid_on": body.paid_on})

    elif isinstance(body, RecordBankBalanceBody):
        fields.update({"read_on": body.read_on, "account": " ".join(body.account.split()), "amount_clp": body.amount_clp,
                       "balance_note": (body.balance_note or "").strip() or None})

    elif isinstance(body, RemoveBankBalanceBody):
        fields.update({"balance_id": str(as_uuid(body.balance_id, "balance_id"))})

    elif isinstance(body, RecordTgrAgreementBody):
        if len(set(body.giro_folios)) != len(body.giro_folios):
            raise CommandRefused(422, "giro_folio_repeated", "a giro folio may appear once")
        numbers = [i.number for i in body.instalments]
        if len(set(numbers)) != len(numbers):
            raise CommandRefused(422, "instalment_number_repeated", "an instalment number may appear once")
        resolution = " ".join(body.resolution.split())
        if not resolution:
            raise CommandRefused(422, "resolution_blank", "the agreement needs its resolution number")
        fields.update({"resolution": resolution, "agreed_on": body.agreed_on, "giro_folios": list(body.giro_folios), "total_clp": body.total_clp,
                       "has_condonacion": body.has_condonacion, "agreement_note": (body.agreement_note or "").strip() or None,
                       "instalments": [{"number": i.number, "due_on": i.due_on, "amount_clp": i.amount_clp} for i in sorted(body.instalments, key=lambda i: i.number)]})

    elif isinstance(body, RecordTgrGiroTotalsBody):
        folios = [g.folio for g in body.giros]
        if len(set(folios)) != len(folios):
            raise CommandRefused(422, "giro_folio_repeated", "a giro folio may appear once")
        fields.update({"read_on": body.read_on, "giros": [{"folio": g.folio, "total_clp": g.total_clp} for g in body.giros]})

    elif isinstance(body, RemoveTgrAgreementBody):
        fields.update({"agreement_id": str(as_uuid(body.agreement_id, "agreement_id"))})

    elif isinstance(body, (RecordTgrInstalmentPaymentBody, RemoveTgrInstalmentPaymentBody)):
        fields.update({"instalment_id": str(as_uuid(body.instalment_id, "instalment_id")), "expected_version": body.expected_version})
        if isinstance(body, RecordTgrInstalmentPaymentBody):
            fields.update({"paid_on": body.paid_on, "paid_amount_clp": body.paid_amount_clp})

    elif isinstance(body, (SetCessionClientDueBody, RecordCessionClientPaymentBody, RemoveCessionClientPaymentBody)):
        fields.update({"cession_id": str(as_uuid(body.cession_id, "cession_id")), "expected_version": body.expected_version})
        if isinstance(body, SetCessionClientDueBody):
            fields["client_due_on"] = body.client_due_on
        elif isinstance(body, RecordCessionClientPaymentBody):
            fields["paid_on"] = body.paid_on

    elif isinstance(body, SetAssumedPayOnBody):
        fields.update({"order_id": str(as_uuid(body.order_id, "order_id")), "expected_version": body.expected_version, "assumed_pay_on": body.assumed_pay_on})
    elif isinstance(body, (LinkAdvanceToInvoiceBody, UnlinkAdvanceFromInvoiceBody)):
        fields.update({"opportunity_id": str(as_uuid(body.opportunity_id, "opportunity_id")), "opportunity_version": body.opportunity_version,
                       "invoice_id": str(as_uuid(body.invoice_id, "invoice_id")), "invoice_version": body.invoice_version})
        if isinstance(body, UnlinkAdvanceFromInvoiceBody):
            fields["payment_id"] = str(as_uuid(body.payment_id, "payment_id"))

    elif isinstance(body, SetImportEstimateBody):
        if (body.restore_at is None) != (body.restore_by_operator_id is None) or (body.restore_at is not None and (body.import_estimate_clp is None or body.restore_at.tzinfo is None)):
            raise CommandRefused(422, "restore_incomplete", "restoring an estimate needs its value, the day it was typed (with time zone) and who typed it, together")
        fields.update({"order_id": str(as_uuid(body.order_id, "order_id")), "expected_version": body.expected_version, "import_estimate_clp": body.import_estimate_clp,
                       "restore_at": body.restore_at, "restore_by": str(as_uuid(body.restore_by_operator_id, "restore_by_operator_id")) if body.restore_by_operator_id is not None else None})

    return fields
