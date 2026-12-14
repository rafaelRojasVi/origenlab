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

All four require `Deciding` (a `viewer` is 403) and an `Idempotency-Key`. The bodies carry a
non-blank `note` via `DecisionBody`. `set_partner_rule` is additionally gated to admin-only at the
route level. An update of an expense or a supplier order names the `expected_version` the operator
saw; a row changed since is a 409 `stale_version`, as in every other V2 command.

**Partners.** The schema names the two partners generically (`partner_a`, `partner_b`; migration
20261122100000). The dashboard still sends and reads its own names for them, so the bodies accept
both and the reads answer in the dashboard's (`partners.py`).
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field

from origenlab_api.v2.commands import CommandRefused, DecisionBody, as_uuid
from origenlab_api.v2.finance.partners import (
    LEGACY_PARTNER_A_SALARY,
    LEGACY_PARTNER_B_RATE,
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
ALLOCATE_PURCHASE = "allocate_purchase"
REMOVE_PURCHASE_ALLOCATION = "remove_purchase_allocation"
RECLASSIFY_PURCHASE = "reclassify_purchase"
IMPORT_SII_GIROS = "import_sii_giros"

FINANCE_COMMAND_NAMES: tuple[str, ...] = (
    UPSERT_EXPENSE,
    UPSERT_SUPPLIER_ORDER,
    SET_MONTHLY_TARGET,
    SET_PARTNER_RULE,
    IMPORT_SII_PURCHASES,
    REMOVE_EXPENSE,
    RECORD_TAX_PERIOD,
    ALLOCATE_PURCHASE,
    REMOVE_PURCHASE_ALLOCATION,
    RECLASSIFY_PURCHASE,
    IMPORT_SII_GIROS,
)

EXPENSE_CATEGORIES = frozenset({
    "arriendo", "servidores", "contador", "telefono", "software",
    "viajes", "sueldos", "honorarios", "otros",
})

EXPENSE_PAID_BY = PAID_BY_VALUES  # what the column holds: empresa, partner_a, partner_b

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
    expected_version: Annotated[int, Field(ge=1)] | None = None
    month: date  # e.g. 2026-11-01
    category: str
    amount_clp: Annotated[int, Field(gt=0)]
    paid_by: str = "empresa"
    expense_notes: str | None = None


class RemoveExpenseBody(DecisionBody):
    """Take an expense out of the books (it is never deleted). `reason` is required.

    409 when it is already removed (`expense_removed`) or `expected_version` is stale.
    """

    expense_id: str
    expected_version: Annotated[int, Field(ge=1)]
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
    crédito are not reclassifiable (409). Becoming `gasto` is refused while the document is assigned to a sale
    (409 `purchase_document_has_allocations`).
    """

    purchase_document_id: str
    classification: Literal["gasto", "mercaderia", "flete"]


class SiiGiro(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folio: Annotated[int, Field(gt=0)]
    period: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    form: Annotated[int, Field(ge=1, le=999)]
    issued_on: date
    due_on: date
    balance: Annotated[int, Field(gt=0)]
    # None = this read does not know (keep what is stored); "" = not in a plan; text = the TGR convenio resolution(s).
    convenio: Annotated[str, Field(max_length=120)] | None = None


class ImportSiiGirosBody(DecisionBody):
    """The full list of giros vigentes the SII showed on `read_on`. Every stored vigente giro missing from
    the list becomes cerrado. An empty list is valid (nothing is owed any more)."""

    read_on: date
    giros: Annotated[list[SiiGiro], Field(max_length=200)]


class RecordTaxPeriodBody(DecisionBody):
    """Record what the owner knows of a month's F29. `period` is `YYYY-MM`.

    The month's IVA débito/crédito/remanente are computed on read; `vat_debit`, `vat_credit` and
    `carried_credit` are only for the F29's own figures when typed. `source` is `f29` when the F29's
    total is given, else `estimado`. An update names the `expected_version` of the row it read.
    """

    period: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    expected_version: Annotated[int, Field(ge=1)] | None = None
    vat_debit: Annotated[int, Field(ge=0)] | None = None
    vat_credit: Annotated[int, Field(ge=0)] | None = None
    carried_credit: Annotated[int, Field(ge=0)] | None = None
    ppm_rate: Annotated[float, Field(ge=0, le=0.1)] | None = None  # a fraction: 0.0025 is 0,25 %; 25 typed in a % form is no rate
    ppm_amount: Annotated[int, Field(ge=0)] | None = None
    f29_total: Annotated[int, Field(ge=0)] | None = None
    paid_on: date | None = None
    paid_amount: Annotated[int, Field(ge=0)] | None = None
    source: str | None = None
    tax_notes: str | None = None


class UpsertSupplierOrderBody(DecisionBody):
    """Add or update a supplier order placed for a case/quote.

    If `order_id` is supplied the existing row is updated; otherwise a new row is inserted.
    `amount_clp` is the CLP equivalent when the order is in a foreign currency.
    `received_on` marks delivery.
    """

    order_id: str | None = None
    #: The version the operator saw; required with `order_id`.
    expected_version: Annotated[int, Field(ge=1)] | None = None
    opportunity_id: str | None = None
    quote_id: str | None = None
    supplier_name: str
    ordered_on: date
    paid_on: date | None = None
    amount_original: Annotated[float, Field(gt=0)]
    currency: Annotated[str, Field(min_length=3, max_length=3)] = "CLP"
    amount_clp: Annotated[int, Field(gt=0)] | None = None
    expected_arrival_on: date | None = None
    received_on: date | None = None
    order_notes: str | None = None


class SetMonthlyTargetBody(DecisionBody):
    """Set the net-sales target for a calendar month. `month` must be the first day of the month."""

    month: date  # e.g. 2026-11-01
    sales_target_net: Annotated[int, Field(gt=0)]
    target_notes: str | None = None


class SetPartnerRuleBody(DecisionBody):
    """Add a new partner distribution rule (append-only; most-recent by valid_from wins).

    Admin-only. `valid_from` is the first day the new rule applies.
    """

    valid_from: date
    rule_name: str
    #: The monthly rent the rule splits. An operator's input: there is no default amount.
    arriendo_clp: Annotated[int, Field(gt=0)]
    #: Partner B's monthly rate on the capital lent (opción D); the dashboard's name is accepted too.
    partner_b_rate: Annotated[float | None, Field(ge=0, le=1, validation_alias=AliasChoices(
        "partner_b_rate", LEGACY_PARTNER_B_RATE))] = None
    #: Partner A's monthly salary before the split (opción B/C); the dashboard's name is accepted too.
    partner_a_salary: Annotated[int, Field(ge=0, validation_alias=AliasChoices(
        "partner_a_salary", LEGACY_PARTNER_A_SALARY))] = 0
    arriendo_pct_empresa: Annotated[float, Field(ge=0, le=1)] = 0.0
    split_pct: Annotated[float, Field(ge=0, le=1)] = 0.5
    #: Net CLP from which a sale is expected to carry an advance (the contador's `ventas_sin_anticipo`).
    anticipo_min_net: Annotated[int, Field(gt=0, le=1_000_000_000_000)] = 1_000_000
    rule_notes: str | None = None


def _require_version(row_id: str | None, expected_version: int | None) -> None:
    """An update names the version it was read at; an insert names none."""
    if row_id and expected_version is None:
        raise CommandRefused(422, "expected_version_required",
                             "an update names the expected_version of the row it was read at")


def validated_finance(command_name: str, body: Any) -> dict[str, Any]:
    """Field-level validation that needs no database, in one place."""
    fields: dict[str, Any] = {"note": body.note.strip()}

    if isinstance(body, UpsertExpenseBody):
        if body.category not in EXPENSE_CATEGORIES:
            raise CommandRefused(422, "expense_category_invalid",
                                 f"category must be one of {sorted(EXPENSE_CATEGORIES)}")
        paid_by = paid_by_from_json(body.paid_by)
        if paid_by is None:
            raise CommandRefused(422, "expense_paid_by_invalid",
                                 f"paid_by must be one of {sorted(EXPENSE_PAID_BY)}")
        _require_version(body.expense_id, body.expected_version)
        if body.month.day != 1:
            raise CommandRefused(422, "expense_month_not_first_day",
                                 "month must be the first day of the month (e.g. 2026-11-01)")
        fields.update({
            "expense_id": str(body.expense_id) if body.expense_id else None,
            "month": body.month,
            "category": body.category,
            "expected_version": body.expected_version,
            "amount_clp": body.amount_clp,
            "paid_by": paid_by,
            "expense_notes": (body.expense_notes or "").strip() or None,
        })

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

    elif isinstance(body, UpsertSupplierOrderBody):
        if body.expected_arrival_on is not None and body.expected_arrival_on < body.ordered_on:
            raise CommandRefused(422, "arrival_before_ordered",
                                 "expected_arrival_on cannot be before ordered_on")
        if body.received_on is not None and body.received_on < body.ordered_on:
            raise CommandRefused(422, "received_before_ordered",
                                 "received_on cannot be before ordered_on")
        _require_version(body.order_id, body.expected_version)
        if body.currency.upper() == "CLP" and body.amount_clp is None and round(body.amount_original) < 1:
            raise CommandRefused(422, "amount_clp_required", "a CLP order is at least one peso")
        if body.currency != "CLP" and body.amount_clp is None:
            raise CommandRefused(422, "amount_clp_required",
                                 "amount_clp (CLP equivalent) is required when currency is not CLP")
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
            "amount_clp": body.amount_clp if body.amount_clp else round(body.amount_original),
            "expected_arrival_on": body.expected_arrival_on,
            "received_on": body.received_on,
            "order_notes": (body.order_notes or "").strip() or None,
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

    return fields
