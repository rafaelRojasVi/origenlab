"""The transactional half of the «Finanzas» commands (`commands.py`).

The same `CommandTransaction` as every other V2 command: one transaction, one receipt per
`(operator, Idempotency-Key)`, one `crm.domain_event` per change, and a refusal rolls back all
three.

What it writes:
  * `crm.expense` — `upsert_expense` inserts a new row or updates an existing manual one;
    `remove_expense` marks one removed (never deleted)
  * `crm.purchase_document` — `import_sii_purchases` stores every document of the SII register
    (insert only, never deleted)
  * `crm.tax_period` — `record_tax_period` inserts a month's F29 record or updates it at its version
  * `crm.purchase_allocation` — `allocate_purchase` replaces a document's live allocations in one
    transaction (the sum-of-shares rule lives here, under an advisory lock on the document);
    `remove_purchase_allocation` marks one removed (never deleted)
  * `crm.tax_giro` — `import_sii_giros` inserts or updates the giros the SII lists and closes the others
  * `crm.supplier_order` — `upsert_supplier_order` inserts or updates
  * `crm.monthly_target` — `set_monthly_target` upserts (one row per calendar month)
  * `crm.partner_rule` — `set_partner_rule` inserts a new row (append-only by trigger)

An update names the version the operator saw (`expected_version`) and writes only at that
version (`where id = %s and version = %s`), advancing it by one; a row changed since is a 409
`stale_version` and nothing is written, so a stale form never wipes a newer save.

Each event names its row by a uuid: an expense or an order by its id, a month's target and a rule
by their `aggregate_id` (migration 20261122100000; `crm.domain_event.aggregate_id` is a uuid).

`crm.domain_event` and `platform.command_receipt` are written by `CommandTransaction`.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from origenlab_api.v2.command_core import CommandTransaction
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    ALLOCATE_PARTNER_TRANSFER,
    ATTACH_FINANCE_DOCUMENT,
    CONFIRM_PARTNER_TRANSFER,
    REMOVE_FINANCE_DOCUMENT,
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
    CONVERT_PAYMENT_TO_PAYOUT,
    REMOVE_CESSION_PAYOUT,
    RESTORE_ROW_PAYMENT,
    UPSERT_SUPPLIER_PAYEE,
    PAY_ORDERS_BY_PARTNER,
    LINK_ORDER_DOCUMENT,
    REMOVE_PARTNER_TRANSFER,
    RESTORE_PARTNER_TRANSFER,
    SET_PAID_BY,
    UNLINK_ORDER_DOCUMENT,
    UPSERT_PARTNER_TRANSFER,
    ALLOCATE_PURCHASE,
    REMOVE_PURCHASE_ALLOCATION,
    RECLASSIFY_PURCHASE,
    IMPORT_SII_GIROS,
    IMPORT_SII_PURCHASES,
    RECORD_TAX_PERIOD,
    REMOVE_TAX_PERIOD,
    REMOVE_EXPENSE,
    SET_MONTHLY_TARGET,
    SET_PARTNER_RULE,
    UPSERT_EXPENSE,
    UPSERT_SUPPLIER_ORDER,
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
)
from origenlab_api.v2.finance.advance_link import AdvanceLinkCommands
from origenlab_api.v2.finance.facts import FactCommands
from origenlab_api.v2.finance.sii_compras import CREDIT_NOTE, classify
from origenlab_api.v2.finance.transfers import TransferCommands
from origenlab_api.v2.identity import OperatorIdentity

_SANTIAGO = ZoneInfo("America/Santiago")


def _stale(kind: str, expected: int, found: int) -> CommandRefused:
    return CommandRefused(
        409, "stale_version",
        f"this {kind} changed since it was shown to you (you saw version {expected}, it is at {found}); re-read it",
    )


class FinanceCommandRepository(AdvanceLinkCommands, FactCommands, TransferCommands, CommandTransaction):
    """`upsert_expense`, `upsert_supplier_order`, `set_monthly_target`, `set_partner_rule`."""

    def _upsert_expense(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Insert a new expense or update an existing manual one."""
        expense_id = fields.get("expense_id")
        before = None
        today = datetime.now(_SANTIAGO).date()  # the API's clock: no round trip to ask the database
        if (fields.get("spent_on") or fields["month"]) > today:  # as a transfer: nothing is paid in the future
            raise CommandRefused(422, "expense_in_future", "un gasto no puede tener fecha futura")
        if expense_id:
            # Update path: load the existing row and check it is a manual entry
            cur.execute(
                "select id::text as id, source, version, removed_at, month::text as month, category, amount_clp, paid_by "
                "from crm.expense where id = %s for update",
                (expense_id,),
            )
            existing = self._row(cur)
            if existing is None:
                raise CommandRefused(404, "expense_not_found", "no such expense")
            if existing["removed_at"] is not None:
                raise CommandRefused(409, "expense_removed", "this expense was removed")
            if existing["source"] != "manual":
                raise CommandRefused(
                    409, "expense_not_manual",
                    "only manually-entered expenses may be updated; SII-imported ones are immutable",
                )
            before = existing
            cur.execute(
                """
                update crm.expense
                   set month = %s, spent_on = coalesce(%s, case when date_trunc('month', spent_on)::date = %s then spent_on end), category = %s, amount_clp = %s, paid_by = case when %s then %s else paid_by end,
                       notes = %s, retencion_clp = %s, sin_iva = %s, version = version + 1, updated_at = now()
                 where id = %s and version = %s
                returning version
                """,
                (fields["month"], fields.get("spent_on"), fields["month"], fields["category"], fields["amount_clp"], fields["paid_by_said"], fields["paid_by"],
                 fields["expense_notes"], fields["retencion_clp"], fields["sin_iva"], expense_id, fields["expected_version"]),
            )
            row = cur.fetchone()
            if row is None:
                raise _stale("expense", fields["expected_version"], int(existing["version"]))
            version = int(row[0])
            event_type = "expense.updated"
        else:
            # Insert path
            cur.execute(
                """
                insert into crm.expense
                    (month, spent_on, category, amount_clp, paid_by, notes, retencion_clp, sin_iva, source, created_by_operator_id)
                values (%s, %s, %s, %s, %s, %s, %s, %s, 'manual', %s)
                returning id::text, version
                """,
                (fields["month"], fields.get("spent_on"), fields["category"], fields["amount_clp"], fields["paid_by"],
                 fields["expense_notes"], fields["retencion_clp"], fields["sin_iva"], operator.operator_id),
            )
            expense_id, version = cur.fetchone()
            event_type = "expense.created"

        # an edit that did not name the payer keeps the stored one: the event says so, not «cleared»
        paid_by_after = fields["paid_by"] if (before is None or fields["paid_by_said"]) else before["paid_by"]
        self._append_event(
            cur,
            aggregate_kind="expense",
            aggregate_id=expense_id,
            event_type=event_type,
            payload={
                "month": fields["month"].isoformat(),
                "category": fields["category"],
                "amount_clp": fields["amount_clp"],
                "paid_by": paid_by_after,
                "note": fields["note"],
                **({"before": {k: before[k] for k in ("month", "category", "amount_clp", "paid_by")},
                    "after": {"month": fields["month"].isoformat(), "category": fields["category"], "amount_clp": fields["amount_clp"],
                              "paid_by": paid_by_after}} if before else {}),
            },
            operator=operator,
            receipt_id=receipt_id,
        )
        return {"command": UPSERT_EXPENSE, "expense_id": expense_id, "version": int(version),
                "event_type": event_type}

    def _remove_expense(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Mark an expense removed (who, when, why); the row stays."""
        cur.execute(
            "select version, removed_at, month::text as month, category, amount_clp, paid_by from crm.expense where id = %s for update",
            (fields["expense_id"],)
        )
        existing = self._row(cur)
        if existing is None:
            raise CommandRefused(404, "expense_not_found", "no such expense")
        if existing["removed_at"] is not None:
            raise CommandRefused(409, "expense_removed", "this expense was already removed")
        self.refuse_if_it_holds_a_split(cur, "expense_id", fields["expense_id"], "expense")
        cur.execute(
            """
            update crm.expense
               set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s,
                   version = version + 1, updated_at = now()
             where id = %s and version = %s
            returning version
            """,
            (operator.operator_id, fields["reason"], fields["expense_id"], fields["expected_version"]),
        )
        row = cur.fetchone()
        if row is None:
            raise _stale("expense", fields["expected_version"], int(existing["version"]))
        self._append_event(
            cur, aggregate_kind="expense", aggregate_id=fields["expense_id"], event_type="expense.removed",
            payload={"before": {k: existing[k] for k in ("month", "category", "amount_clp", "paid_by")}, "after": None,
                     "reason": fields["reason"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_EXPENSE, "expense_id": fields["expense_id"], "version": int(row[0]),
                "event_type": "expense.removed"}

    def _upsert_supplier_order(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Insert a new supplier order or update an existing one."""
        order_id = fields.get("order_id")
        fx = None
        if fields["amount_clp"] is None and fields["currency"].upper() != "CLP":
            day = fields["paid_on"] or fields["ordered_on"]
            cur.execute("select clp_per_unit, rate_date from catalog.fx_rate where currency = %s and rate_date <= %s and rate_date >= %s::date - 7 "
                        "order by rate_date desc, (source = 'manual') desc, (provider = 'bde') desc, created_at desc, id desc limit 1",
                        (fields["currency"].upper(), day, day))
            rate = cur.fetchone()
            if rate is None:
                raise CommandRefused(422, "fx_rate_missing", f"no hay dólar guardado para el {day:%d-%m-%Y} (ni la semana anterior): escribe lo que costó en pesos",
                                     {"currency": fields["currency"].upper(), "day": day.isoformat()})
            fields["amount_clp"] = int((Decimal(str(fields["amount_original"])) * Decimal(rate[0])).quantize(Decimal(1), rounding=ROUND_HALF_UP))
            fx = {"currency": fields["currency"].upper(), "rate": float(rate[0]), "as_of": rate[1].isoformat(), "estimado": True}
        if order_id:
            cur.execute(
                "select id::text as id, version, supplier_name, ordered_on::text as ordered_on, amount_clp, currency, paid_by, removed_at "
                "from crm.supplier_order where id = %s for update",
                (order_id,),
            )
            existing = self._row(cur)
            if existing is None:
                raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
            if existing["removed_at"] is not None:
                raise CommandRefused(409, "supplier_order_removed", "this supplier order was removed; restore it first")
            cur.execute(
                """
                update crm.supplier_order
                   set opportunity_id = %s, quote_id = %s, supplier_name = %s,
                       ordered_on = %s, paid_on = %s, amount_original = %s, currency = %s,
                       amount_clp = %s, expected_arrival_on = %s, received_on = %s,
                       notes = %s, paid_by = case when %s then %s else paid_by end, is_estimate = %s, version = version + 1, updated_at = now()
                 where id = %s and version = %s
                returning version
                """,
                (fields["opportunity_id"], fields["quote_id"], fields["supplier_name"],
                 fields["ordered_on"], fields["paid_on"], fields["amount_original"],
                 fields["currency"], fields["amount_clp"], fields["expected_arrival_on"],
                 fields["received_on"], fields["order_notes"], fields["paid_by_said"], fields["paid_by"], fields["is_estimate"], order_id, fields["expected_version"]),
            )
            row = cur.fetchone()
            if row is None:
                raise _stale("supplier order", fields["expected_version"], int(existing["version"]))
            version = int(row[0])
            event_type = "supplier_order.updated"
        else:
            cur.execute(
                """
                insert into crm.supplier_order
                    (opportunity_id, quote_id, supplier_name, ordered_on, paid_on,
                     amount_original, currency, amount_clp, expected_arrival_on, received_on,
                     notes, created_by_operator_id, paid_by, is_estimate)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning id::text, version
                """,
                (fields["opportunity_id"], fields["quote_id"], fields["supplier_name"],
                 fields["ordered_on"], fields["paid_on"], fields["amount_original"],
                 fields["currency"], fields["amount_clp"], fields["expected_arrival_on"],
                 fields["received_on"], fields["order_notes"], operator.operator_id, fields["paid_by"], fields["is_estimate"]),
            )
            order_id, version = cur.fetchone()
            event_type = "supplier_order.created"

        cur.execute("select paid_by from crm.supplier_order where id = %s", (order_id,))
        now_paid_by = cur.fetchone()[0]
        shown = {"supplier_name": fields["supplier_name"], "ordered_on": fields["ordered_on"].isoformat(),
                 "amount_clp": fields["amount_clp"], "currency": fields["currency"], "paid_by": now_paid_by}
        self._append_event(
            cur,
            aggregate_kind="supplier_order",
            aggregate_id=order_id,
            event_type=event_type,
            payload={
                **shown,
                "note": fields["note"],
                "before": {k: existing[k] for k in shown} if event_type == "supplier_order.updated" else None,
                "after": shown,
            },
            operator=operator,
            receipt_id=receipt_id,
        )
        return {"command": UPSERT_SUPPLIER_ORDER, "order_id": order_id, "version": int(version),
                "event_type": event_type, "amount_clp": fields["amount_clp"], "fx": fx}

    def _set_monthly_target(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Upsert the sales target for a calendar month."""
        cur.execute(
            """
            insert into crm.monthly_target (month, sales_target_net, notes, set_by_operator_id)
            values (%s, %s, %s, %s)
            on conflict (month) do update
               set sales_target_net = excluded.sales_target_net,
                   notes = excluded.notes,
                   set_by_operator_id = excluded.set_by_operator_id
            returning month::text, aggregate_id::text
            """,
            (fields["month"], fields["sales_target_net"],
             fields["target_notes"], operator.operator_id),
        )
        month, aggregate_id = cur.fetchone()
        self._append_event(
            cur,
            aggregate_kind="monthly_target",
            aggregate_id=aggregate_id,
            event_type="monthly_target.set",
            payload={
                "month": fields["month"].isoformat(),
                "sales_target_net": fields["sales_target_net"],
                "note": fields["note"],
            },
            operator=operator,
            receipt_id=receipt_id,
        )
        return {"command": SET_MONTHLY_TARGET, "month": month,
                "sales_target_net": fields["sales_target_net"]}

    def _set_partner_rule(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Append a new partner distribution rule."""
        cur.execute(
            """
            insert into crm.partner_rule
                (valid_from, rule_name, arriendo_clp, partner_b_rate, partner_a_salary,
                 arriendo_pct_empresa, split_pct, anticipo_min_net, notes, set_by_operator_id)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            returning id, aggregate_id::text
            """,
            (fields["valid_from"], fields["rule_name"], fields["arriendo_clp"],
             fields["partner_b_rate"], fields["partner_a_salary"],
             fields["arriendo_pct_empresa"], fields["split_pct"], fields["anticipo_min_net"],
             fields["rule_notes"], operator.operator_id),
        )
        rule_id, aggregate_id = cur.fetchone()
        self._append_event(
            cur,
            aggregate_kind="partner_rule",
            aggregate_id=aggregate_id,
            event_type="partner_rule.set",
            payload={
                "valid_from": fields["valid_from"].isoformat(),
                "rule_name": fields["rule_name"],
                "split_pct": fields["split_pct"],
                "anticipo_min_net": fields["anticipo_min_net"],
                "note": fields["note"],
            },
            operator=operator,
            receipt_id=receipt_id,
        )
        return {"command": SET_PARTNER_RULE, "rule_id": rule_id, "rule_name": fields["rule_name"]}

    def _import_sii_purchases(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """One `source='sii_purchase'` expense per new operating document and one `crm.purchase_document` per
        new document of any kind; a ref already on record (removed or not) adds nothing."""
        added = already = 0
        event_ids: list[str] = []
        # A supplier whose every factura on record a person marked «personal» (rent of the house, the supermarket)
        # stays personal: no gasto for the new one. One document set back to another class ends it.
        cur.execute("select supplier_rut from crm.purchase_document where classification <> 'importacion' and doc_type <> %s "
                    "group by 1 having bool_and(classification = 'personal')", (CREDIT_NOTE,))
        personal = {r[0] for r in cur.fetchall()}
        # A document already stored as personal stays out of Gastos on a new upload, whatever its supplier is now.
        cur.execute("select doc_type || ':' || supplier_rut || ':' || folio from crm.purchase_document where classification = 'personal'")
        personal_refs = {r[0] for r in cur.fetchall()}
        for doc in fields["expenses"]:
            if doc["supplier_rut"] in personal or doc["external_ref"] in personal_refs:
                continue
            cur.execute("select 1 from crm.expense where source = 'sii_purchase' and external_ref = %s",
                        (doc["external_ref"],))
            if cur.fetchone() is not None:
                already += 1
                continue
            cur.execute(
                """
                insert into crm.expense
                    (month, category, amount_clp, paid_by, notes, source, external_ref, supplier_rut,
                     created_by_operator_id)
                values (%s, %s, %s, null, %s, 'sii_purchase', %s, %s, %s)
                returning id::text
                """,
                (doc["month"], doc["category"], doc["amount_clp"], doc["notes"], doc["external_ref"],
                 doc["supplier_rut"], operator.operator_id),
            )
            added += 1
            event_ids.append(self._append_event(
                cur, aggregate_kind="expense", aggregate_id=cur.fetchone()[0], event_type="expense.created",
                payload={"month": doc["month"], "category": doc["category"], "amount_clp": doc["amount_clp"],
                         "source": "sii_purchase", "external_ref": doc["external_ref"],
                         "file_sha256": fields["sha256"], "note": fields["note"]},
                operator=operator, receipt_id=receipt_id))
            # A nota de crédito stored before this factura nets it now.
            event_ids += self._apply_credit_notes(cur, operator, receipt_id, doc["supplier_rut"], doc["month"])
        stored = stored_already = 0
        for d in fields["documents"]:
            expense_id = None
            if d["supplier_rut"] in personal and d["classification"] in ("gasto", "mercaderia", "flete"):
                d = {**d, "classification": "personal"}
            if d["classification"] == "gasto":  # the expense is new, or on record from an earlier upload (maybe removed)
                cur.execute("select id from crm.expense where source = 'sii_purchase' and external_ref = %s",
                            (d["external_ref"],))
                found = cur.fetchone()
                expense_id = found[0] if found else None
            cur.execute(
                """
                insert into crm.purchase_document
                    (doc_type, supplier_rut, supplier_name, folio, issued_on, exempt_amount, net_amount,
                     vat_recoverable, vat_non_recoverable, total_amount, classification, expense_id,
                     source_file_sha256, imported_by_operator_id, sii_period)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (doc_type, supplier_rut, folio) do nothing
                returning id::text
                """,
                (d["doc_type"], d["supplier_rut"], d["supplier_name"], d["folio"], d["issued_on"],
                 d["exempt_amount"], d["net_amount"], d["vat_recoverable"], d["vat_non_recoverable"],
                 d["total_amount"], d["classification"], expense_id, fields["sha256"], operator.operator_id,
                 fields.get("register_period")),
            )
            row = cur.fetchone()
            if row is None:
                if fields.get("register_period"):  # a document stored before the period was read learns it; one already known keeps it
                    cur.execute("update crm.purchase_document set sii_period = %s where doc_type = %s and supplier_rut = %s and folio = %s "
                                "and sii_period is null", (fields["register_period"], d["doc_type"], d["supplier_rut"], d["folio"]))
                stored_already += 1
                continue
            stored += 1
            if d["doc_type"] == 61:
                event_ids += self._apply_credit_notes(cur, operator, receipt_id, d["supplier_rut"], d["issued_on"][:8] + "01")
            event_ids.append(self._append_event(
                cur, aggregate_kind="purchase_document", aggregate_id=row[0], event_type="purchase_document.imported",
                payload={"external_ref": d["external_ref"], "issued_on": d["issued_on"],
                         "classification": d["classification"], "total_amount": d["total_amount"],
                         "vat_recoverable": d["vat_recoverable"], "file_sha256": fields["sha256"],
                         "note": fields["note"]},
                operator=operator, receipt_id=receipt_id))
        return {
            "command": IMPORT_SII_PURCHASES,
            "added": added,
            "already_on_record": already,
            "documents_stored": stored,
            "documents_already_on_record": stored_already,
            "skipped": fields["skipped"],
            "event_ids": event_ids,
        }

    def _apply_credit_notes(self, cur: Any, operator: OperatorIdentity, receipt_id: str, rut: str, month: Any) -> list[str]:
        """Apply the stored, not yet applied, notas de crédito of a supplier issued in `month` to the gasto they cancel.

        The file names no original document, so only an exact match applies: the supplier's one live SII gasto of
        the same month whose amount is exactly the note's neto, with no other of that amount in the previous month (a rent repeats); it is then removed softly (reason «nota de crédito»,
        an event, restorable). Any other shape changes nothing: the note shows in «nota de crédito sin gasto
        asociado» (`FinanceReadRepository.expenses`). A month in which a sale was already shared out is not touched.
        Runs when a note is stored and when a gasto is created, so the order of the two does not matter, and never
        twice for one note (its event). shortcut: «shared out» = a case with `distributed_on` in that month; the
        reparto itself has no close, upgrade when it has one."""
        cur.execute(
            "select d.total_amount - d.vat_recoverable, '61:' || d.supplier_rut || ':' || d.folio from crm.purchase_document d "
            "where d.doc_type = 61 and d.supplier_rut = %s and date_trunc('month', d.issued_on)::date = %s::date "
            "and d.total_amount - d.vat_recoverable > 0 and not exists (select 1 from crm.domain_event e "
            "where e.aggregate_kind = 'expense' and e.payload->>'credit_note' = '61:' || d.supplier_rut || ':' || d.folio) "
            "order by d.folio", (rut, month))
        event_ids: list[str] = []
        for credit, ref in cur.fetchall():
            cur.execute("select 1 from crm.opportunity where distributed_on >= %s::date and distributed_on < %s::date + interval '1 month'", (month, month))
            if cur.fetchone() is not None:
                continue
            cur.execute("select id::text, month = %s::date from crm.expense where source = 'sii_purchase' and removed_at is null and supplier_rut = %s "
                        "and month in (%s::date, %s::date - interval '1 month') and amount_clp = %s for update", (month, rut, month, month, int(credit)))
            found = cur.fetchall()
            if len(found) != 1 or not found[0][1]:
                continue
            cur.execute("select 1 from crm.partner_transfer_allocation where expense_id = %s and removed_at is null limit 1", (found[0][0],))
            if cur.fetchone() is not None:  # money of an entrega was split to it: a person decides, not an import
                continue
            cur.execute("update crm.expense set removed_at = now(), removed_by_operator_id = %s, remove_reason = 'nota de crédito', "
                        "version = version + 1, updated_at = now() where id = %s", (operator.operator_id, found[0][0]))
            event_ids.append(self._append_event(
                cur, aggregate_kind="expense", aggregate_id=found[0][0], event_type="expense.removed",
                payload={"amount_clp": int(credit), "credit_note": ref, "reason": "nota de crédito"},
                operator=operator, receipt_id=receipt_id))
        return event_ids

    def _record_tax_period(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Insert a month's F29 record, or update it at the version the operator saw."""
        cols = ("vat_debit", "vat_credit", "carried_credit", "ppm_rate", "ppm_amount", "f29_total",
                "paid_on", "paid_amount", "source", "tax_notes")
        values = [fields[c] for c in cols]
        self._not_in_future(cur, fields["paid_on"])
        cur.execute("select id::text, version, ppm_amount, f29_total, paid_amount, paid_on::text from crm.tax_period where period = %s for update",
                    (fields["period"],))
        existing = cur.fetchone()
        if existing is None:
            cur.execute(
                """
                insert into crm.tax_period
                    (period, vat_debit, vat_credit, carried_credit, ppm_rate, ppm_amount, f29_total,
                     paid_on, paid_amount, source, notes, set_by_operator_id)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning id::text, version
                """,
                (fields["period"], *values, operator.operator_id),
            )
        else:
            if fields["expected_version"] is None:
                raise CommandRefused(409, "tax_period_exists",
                                     "this month already has a record; re-read it and update it at its version")
            cur.execute(
                """
                update crm.tax_period
                   set vat_debit = coalesce(%s, vat_debit), vat_credit = coalesce(%s, vat_credit),
                       carried_credit = coalesce(%s, carried_credit), ppm_rate = coalesce(%s, ppm_rate),
                       ppm_amount = coalesce(%s, ppm_amount), f29_total = coalesce(%s, f29_total), paid_on = coalesce(%s, paid_on), paid_amount = coalesce(%s, paid_amount),
                       source = case when f29_total is not null and %s = 'estimado' then source else %s end, notes = %s,
                       set_by_operator_id = %s, version = version + 1, updated_at = now()
                 where id = %s and version = %s
                returning id::text, version
                """,
                (*values[:8], values[8], values[8], values[9], operator.operator_id, existing[0], fields["expected_version"]),
            )
        row = cur.fetchone()
        if row is None:
            raise _stale("tax period", fields["expected_version"], int(existing[1]))
        tax_id, version = row
        self._append_event(
            cur, aggregate_kind="tax_period", aggregate_id=tax_id, event_type="tax_period.recorded",
            payload={"period": fields["period"].isoformat(), "source": fields["source"],
                     "ppm_amount": fields["ppm_amount"], "f29_total": fields["f29_total"],
                     "paid_on": fields["paid_on"].isoformat() if fields["paid_on"] else None,
                     "paid_amount": fields["paid_amount"], "note": fields["note"],
                     **({"before": dict(zip(("ppm_amount", "f29_total", "paid_amount", "paid_on"), existing[2:], strict=True)),
                         "after": {"ppm_amount": fields["ppm_amount"], "f29_total": fields["f29_total"], "paid_amount": fields["paid_amount"],
                                   "paid_on": fields["paid_on"].isoformat() if fields["paid_on"] else None}} if existing else {})},
            operator=operator, receipt_id=receipt_id)
        return {"command": RECORD_TAX_PERIOD, "tax_period_id": tax_id, "version": int(version),
                "period": fields["period"].isoformat()}

    def _remove_tax_period(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """A month's F29 noted by mistake goes back to «falta anotar»: the row stays (one per month, read by the IVA chain) with the F29's figures emptied
        and `source` estimado; the event keeps every figure it had. Refused while its payment is noted, unless `clear_payment` takes that out too."""
        cur.execute("select id::text, version, source, vat_debit, vat_credit, carried_credit, ppm_rate::float8, ppm_amount, f29_total, paid_on, paid_amount, notes "
                    "from crm.tax_period where period = %s for update", (fields["period"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "tax_period_not_found", "este mes no tiene registro")
        tax_id, version, source, debit, credit, carried, rate, ppm, total, paid_on, paid_amount, notes = row
        if int(version) != fields["expected_version"]:
            raise _stale("tax period", fields["expected_version"], int(version))
        if source != "f29":
            raise CommandRefused(409, "tax_period_not_noted", "este mes no tiene un F29 anotado: no hay nada que quitar")
        if paid_on is not None and not fields["clear_payment"]:
            raise CommandRefused(409, "tax_period_has_payment",
                                 f"este F29 tiene su pago anotado (${int(paid_amount):,} el {paid_on:%d-%m-%Y}): quítalo junto con el F29, o no se quita nada".replace(",", "."),
                                 {"paid_on": paid_on.isoformat(), "paid_amount": int(paid_amount)})
        cur.execute("update crm.tax_period set source = 'estimado', vat_debit = null, vat_credit = null, carried_credit = null, ppm_amount = null, f29_total = null, "
                    "paid_on = null, paid_amount = null, notes = null, set_by_operator_id = %s, version = version + 1, updated_at = now() "
                    "where id = %s returning version", (operator.operator_id, tax_id))
        new_version = cur.fetchone()[0]
        before = {"source": source, "vat_debit": debit, "vat_credit": credit, "carried_credit": carried, "ppm_rate": rate, "ppm_amount": ppm,
                  "f29_total": total, "paid_on": paid_on.isoformat() if paid_on else None, "paid_amount": paid_amount, "notes": notes}
        self._append_event(
            cur, aggregate_kind="tax_period", aggregate_id=tax_id, event_type="tax_period.removed",
            payload={"period": fields["period"].isoformat(), "reason": fields["note"], "note": fields["note"], "payment_removed": paid_on is not None, "before": before},
            operator=operator, receipt_id=receipt_id)
        # `before` is answered too, so the undo notes the F29 again with exactly these values
        return {"command": REMOVE_TAX_PERIOD, "tax_period_id": tax_id, "version": int(new_version), "period": fields["period"].isoformat(),
                "event_type": "tax_period.removed", "before": before}

    def _allocate_purchase(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Replace a document's live allocations: remove the old ones (reason «reasignada»), insert the new ones."""
        doc_id, wanted = fields["purchase_document_id"], fields["allocations"]
        # The API may not `select ... for update` the document (it holds select/insert only), so two
        # operators allocating one document queue on an advisory lock; the sum is checked after it.
        cur.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", ("purchase_allocation:" + doc_id,))
        cur.execute("select classification, opportunity_id::text from crm.purchase_document where id = %s", (doc_id,))
        doc = cur.fetchone()
        if doc is None:
            raise CommandRefused(404, "purchase_document_not_found", "no such purchase document")
        if doc[0] in ("nota_credito", "gasto", "personal"):
            raise CommandRefused(409, "purchase_document_not_allocatable",
                                 "only goods, freight and customs declarations are assigned to sales")
        if wanted and doc[1] is not None and doc[1] not in wanted:
            # The ficha counts a document's allocations INSTEAD of its direct link: dropping the link would drop that cost.
            raise CommandRefused(409, "purchase_document_linked_to_case",
                                 "this document is already linked to a case: include that case in the list")
        if wanted:
            cur.execute("select id::text, stage from crm.opportunity where id = any(%s::uuid[])", (list(wanted),))
            stages = dict(cur.fetchall())
            for case in wanted:
                if case not in stages:
                    raise CommandRefused(404, "case_not_found", "no such case")
                if stages[case] in ("lost", "abandoned"):
                    raise CommandRefused(409, "case_closed", "only a won or open case takes a purchase document")
        cur.execute("select id::text, opportunity_id::text, share from crm.purchase_allocation "
                    "where purchase_document_id = %s and removed_at is null", (doc_id,))
        live = {row[1]: (row[0], row[2]) for row in cur.fetchall()}
        added: list[str] = []
        event_ids: list[str] = []
        for case, (alloc_id, share) in live.items():
            if case in wanted and wanted[case] == share:
                continue  # unchanged
            cur.execute(
                "update crm.purchase_allocation set removed_at = now(), removed_by_operator_id = %s, "
                "remove_reason = 'reasignada' where id = %s", (operator.operator_id, alloc_id))
            event_ids.append(self._append_event(
                cur, aggregate_kind="purchase_allocation", aggregate_id=alloc_id, event_type="purchase_allocation.removed",
                payload={"purchase_document_id": doc_id, "opportunity_id": case, "share": str(share),
                         "reason": "reasignada", "note": fields["note"]},
                operator=operator, receipt_id=receipt_id))
        for case, share in wanted.items():
            if case in live and live[case][1] == share:
                continue
            cur.execute(
                "insert into crm.purchase_allocation (purchase_document_id, opportunity_id, share, allocated_by_operator_id) "
                "values (%s, %s, %s, %s) returning id::text", (doc_id, case, share, operator.operator_id))
            alloc_id = cur.fetchone()[0]
            added.append(alloc_id)
            event_ids.append(self._append_event(
                cur, aggregate_kind="purchase_allocation", aggregate_id=alloc_id, event_type="purchase_allocation.added",
                payload={"purchase_document_id": doc_id, "opportunity_id": case, "share": str(share),
                         "note": fields["note"]},
                operator=operator, receipt_id=receipt_id))
        return {"command": ALLOCATE_PURCHASE, "purchase_document_id": doc_id, "allocation_ids": added,
                "unassigned_share": str(1 - sum(wanted.values(), Decimal(0))), "share_adjusted": fields["share_adjusted"],
                "event_ids": event_ids}

    def _restore_expense(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select version, removed_at, source, id::text from crm.expense where id = %s for update", (fields["expense_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "expense_not_found", "no such expense")
        if row[1] is None:
            raise CommandRefused(409, "expense_not_removed", "this expense is not removed")
        if int(row[0]) != fields["expected_version"]:
            raise _stale("expense", fields["expected_version"], int(row[0]))
        # An SII expense of a document that is no longer a gasto stays out: restoring it would count the document twice.
        cur.execute("select 1 from crm.purchase_document where expense_id = %s and classification <> 'gasto' limit 1", (fields["expense_id"],))
        if cur.fetchone() is not None:
            raise CommandRefused(409, "expense_document_reclassified", "its purchase document is no longer a gasto; reclassify it instead")
        cur.execute("update crm.expense set removed_at = null, removed_by_operator_id = null, remove_reason = null, "
                    "version = version + 1, updated_at = now() where id = %s returning version", (fields["expense_id"],))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="expense", aggregate_id=fields["expense_id"], event_type="expense.restored",
                           payload={"note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_EXPENSE, "expense_id": fields["expense_id"], "version": int(version), "event_type": "expense.restored"}

    def _restore_purchase_allocation(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select purchase_document_id::text, opportunity_id::text, share, removed_at from crm.purchase_allocation where id = %s for update",
                    (fields["allocation_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "purchase_allocation_not_found", "no such allocation")
        if row[3] is None:
            raise CommandRefused(409, "purchase_allocation_not_removed", "this allocation is not removed")
        cur.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", ("purchase_allocation:" + row[0],))
        cur.execute("select coalesce(sum(share), 0), bool_or(opportunity_id::text = %s) from crm.purchase_allocation "
                    "where purchase_document_id = %s and removed_at is null", (row[1], row[0]))
        live, same_case = cur.fetchone()
        if same_case:
            raise CommandRefused(409, "purchase_allocation_case_taken", "that case already has an allocation of this purchase")
        if live + row[2] > 1:
            raise CommandRefused(409, "purchase_allocation_over_one", "the shares of this purchase would add up to more than 1")
        cur.execute("update crm.purchase_allocation set removed_at = null, removed_by_operator_id = null, remove_reason = null where id = %s",
                    (fields["allocation_id"],))
        self._append_event(cur, aggregate_kind="purchase_allocation", aggregate_id=fields["allocation_id"], event_type="purchase_allocation.restored",
                           payload={"purchase_document_id": row[0], "opportunity_id": row[1], "share": str(row[2]), "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_PURCHASE_ALLOCATION, "allocation_id": fields["allocation_id"]}

    def _remove_purchase_allocation(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        cur.execute("select purchase_document_id::text, opportunity_id::text, share, removed_at "
                    "from crm.purchase_allocation where id = %s", (fields["allocation_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "purchase_allocation_not_found", "no such allocation")
        if row[3] is not None:
            raise CommandRefused(409, "purchase_allocation_removed", "this allocation was already removed")
        cur.execute(
            "update crm.purchase_allocation set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s "
            "where id = %s and removed_at is null", (operator.operator_id, fields["reason"], fields["allocation_id"]))
        self._append_event(
            cur, aggregate_kind="purchase_allocation", aggregate_id=fields["allocation_id"],
            event_type="purchase_allocation.removed",
            payload={"purchase_document_id": row[0], "opportunity_id": row[1], "share": str(row[2]),
                     "reason": fields["reason"], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_PURCHASE_ALLOCATION, "allocation_id": fields["allocation_id"]}

    def _reclassify_purchase(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Correct a purchase document's class. Leaving `gasto` removes its expense (soft, with the note); becoming
        `gasto` restores that expense, or creates it as the import does: the document is counted once. A factura may
        become `personal` (a partner's own purchase) and come back; a nota de crédito only becomes personal and back."""
        doc_id, new, note = fields["purchase_document_id"], fields["classification"], fields["note"]
        cur.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", ("purchase_allocation:" + doc_id,))
        cur.execute(
            "select classification, expense_id::text, doc_type, supplier_rut, supplier_name, folio, issued_on, "
            "total_amount - vat_recoverable, opportunity_id is not null from crm.purchase_document where id = %s", (doc_id,))
        doc = cur.fetchone()
        if doc is None:
            raise CommandRefused(404, "purchase_document_not_found", "no such purchase document")
        old, expense_id, doc_type, rut, name, folio, issued_on, total, has_case = doc
        if old == new:
            raise CommandRefused(409, "purchase_classification_unchanged", f"this document is already «{new}»")
        allowed = {"nota_credito", "personal"} if doc_type == CREDIT_NOTE else {"gasto", "mercaderia", "flete", "personal"}
        if old == "importacion" or new not in allowed:
            raise CommandRefused(409, "purchase_document_not_reclassifiable",
                                 "a customs declaration keeps its class; a nota de crédito only becomes personal and back")
        event_ids: list[str] = []
        if new == "personal":
            cur.execute("select 1 from crm.purchase_allocation where purchase_document_id = %s and removed_at is null "
                        "union all select 1 from crm.supplier_order_document where purchase_document_id = %s and removed_at is null", (doc_id, doc_id))
            if cur.fetchone() is not None or has_case:
                raise CommandRefused(409, "purchase_document_has_allocations",
                                     "this document is assigned to a sale or linked to an order: take that away before it becomes personal")
        elif new == "gasto":
            cur.execute("select 1 from crm.purchase_allocation where purchase_document_id = %s and removed_at is null",
                        (doc_id,))
            if cur.fetchone() is not None or has_case:
                raise CommandRefused(409, "purchase_document_has_allocations",
                                     "this document is assigned to a sale: take the assignment away before it becomes a gasto")
            if total <= 0:
                raise CommandRefused(409, "purchase_document_not_expense", "a document with no amount is not an expense")
            ref = f"{doc_type}:{rut}:{folio}"
            cur.execute("select id::text, removed_at is not null, remove_reason from crm.expense "
                        "where source = 'sii_purchase' and external_ref = %s for update", (ref,))
            found = cur.fetchone()
            if found is not None and found[2] == "nota de crédito":
                raise CommandRefused(409, "purchase_document_credited",
                                     "a nota de crédito cancelled this gasto: it does not come back as a gasto")
            if found is None:
                cur.execute(
                    "insert into crm.expense (month, category, amount_clp, paid_by, notes, source, external_ref, "
                    "supplier_rut, created_by_operator_id) values (%s, %s, %s, null, %s, 'sii_purchase', %s, %s, %s) "
                    "returning id::text",
                    (issued_on.replace(day=1), classify(name) or "otros", total,
                     f"{name} · folio {folio} · tipo {doc_type}", ref, rut, operator.operator_id))
                expense_id = cur.fetchone()[0]
                event_ids.append(self._append_event(
                    cur, aggregate_kind="expense", aggregate_id=expense_id, event_type="expense.created",
                    payload={"source": "sii_purchase", "external_ref": ref, "amount_clp": total,
                             "reclassified": True, "note": note}, operator=operator, receipt_id=receipt_id))
            else:
                expense_id = found[0]
                if found[1]:
                    cur.execute(
                        "update crm.expense set removed_at = null, removed_by_operator_id = null, remove_reason = null, "
                        "version = version + 1, updated_at = now() where id = %s", (expense_id,))
                    event_ids.append(self._append_event(
                        cur, aggregate_kind="expense", aggregate_id=expense_id, event_type="expense.updated",
                        payload={"restored": True, "note": note}, operator=operator, receipt_id=receipt_id))
        if old == "gasto":  # also on the way to `personal`
            if expense_id is None:  # an expense of the same SII document that was never linked
                cur.execute("select id::text from crm.expense where source = 'sii_purchase' and external_ref = %s",
                            (f"{doc_type}:{rut}:{folio}",))
                found = cur.fetchone()
                expense_id = found[0] if found else None
            if expense_id:
                self.refuse_if_it_holds_a_split(cur, "expense_id", expense_id, "expense")
                cur.execute(
                    "update crm.expense set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s, "
                    "version = version + 1, updated_at = now() where id = %s and removed_at is null",
                    (operator.operator_id, note, expense_id))
                if cur.rowcount == 1:
                    event_ids.append(self._append_event(
                        cur, aggregate_kind="expense", aggregate_id=expense_id, event_type="expense.removed",
                        payload={"reason": note, "reclassified": True, "note": note},
                        operator=operator, receipt_id=receipt_id))
            expense_id = None  # only a gasto has an expense (`purchase_document_expense_only_gasto`)
        cur.execute("update crm.purchase_document set classification = %s, expense_id = %s where id = %s",
                    (new, expense_id, doc_id))
        event_ids.append(self._append_event(
            cur, aggregate_kind="purchase_document", aggregate_id=doc_id, event_type="purchase_document.reclassified",
            payload={"previous_classification": old, "classification": new, "note": note},
            operator=operator, receipt_id=receipt_id))
        return {"command": RECLASSIFY_PURCHASE, "purchase_document_id": doc_id, "classification": new,
                "previous_classification": old, "expense_id": expense_id, "event_ids": event_ids}

    @staticmethod
    def _not_in_future(cur: Any, day: Any) -> None:
        cur.execute("select (now() at time zone 'America/Santiago')::date")
        if day is not None and day > cur.fetchone()[0]:
            raise CommandRefused(422, "date_in_future", "this date is in the future")

    def _import_sii_giros(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Upsert the listed giros; every stored vigente giro not listed becomes cerrado on `read_on`."""
        read_on, giros = fields["read_on"], fields["giros"]
        self._not_in_future(cur, read_on)
        cur.execute("select pg_advisory_xact_lock(hashtextextended('tax_giro', 0))")
        cur.execute("select max(greatest(last_seen_on, closed_seen_on)) from crm.tax_giro")
        newest = cur.fetchone()[0]
        if newest is not None and read_on < newest:
            raise CommandRefused(409, "giros_read_older",
                                 f"a read of {newest.isoformat()} is already stored; this one is older")
        cols = ("period", "form", "issued_on", "due_on", "balance")
        recorded = updated = 0
        event_ids: list[str] = []
        for g in giros:
            cur.execute("select id::text, status, period, form, issued_on, due_on, balance, convenio from crm.tax_giro "
                        "where folio = %s", (g["folio"],))
            row = cur.fetchone()
            # None = the read does not know: keep the stored one; "" = not in a plan.
            new_convenio = (g["convenio"] or None) if g["convenio"] is not None else (row[7] if row else None)
            if row is None:
                cur.execute(
                    "insert into crm.tax_giro (folio, period, form, issued_on, due_on, balance, convenio, first_seen_on, "
                    "last_seen_on) values (%s, %s, %s, %s, %s, %s, %s, %s, %s) returning id::text",
                    (g["folio"], *(g[c] for c in cols), new_convenio, read_on, read_on))
                giro_id, recorded = cur.fetchone()[0], recorded + 1
            else:
                giro_id = row[0]
                cur.execute(
                    "update crm.tax_giro set period = %s, form = %s, issued_on = %s, due_on = %s, balance = %s, "
                    "convenio = %s, status = 'vigente', closed_seen_on = null, last_seen_on = %s where id = %s",
                    (*(g[c] for c in cols), new_convenio, read_on, giro_id))
                if row[1] == "vigente" and tuple(row[2:7]) == tuple(g[c] for c in cols) and row[7] == new_convenio:
                    continue  # the same giro seen again: only last_seen_on moved, no event
                updated += 1
            event_ids.append(self._append_event(
                cur, aggregate_kind="tax_giro", aggregate_id=giro_id, event_type="tax_giro.recorded",
                payload={"folio": g["folio"], "period": g["period"].isoformat(), "due_on": g["due_on"].isoformat(),
                         "balance": g["balance"], "convenio": new_convenio, "read_on": read_on.isoformat(),
                         "note": fields["note"]},
                operator=operator, receipt_id=receipt_id))
        cur.execute(
            "update crm.tax_giro set status = 'cerrado', closed_seen_on = %s "
            "where status = 'vigente' and folio <> all(%s) returning id::text, folio, balance",
            (read_on, [g["folio"] for g in giros]))
        closed = cur.fetchall()
        for giro_id, folio, balance in closed:
            event_ids.append(self._append_event(
                cur, aggregate_kind="tax_giro", aggregate_id=giro_id, event_type="tax_giro.closed",
                payload={"folio": folio, "balance": balance, "read_on": read_on.isoformat(), "note": fields["note"]},
                operator=operator, receipt_id=receipt_id))
        return {"command": IMPORT_SII_GIROS, "read_on": read_on.isoformat(), "recorded": recorded,
                "updated": updated, "closed": sorted(c[1] for c in closed), "event_ids": event_ids}

    _HANDLERS = {
        UPSERT_PARTNER_TRANSFER: TransferCommands._upsert_partner_transfer,
        CONFIRM_PARTNER_TRANSFER: TransferCommands._confirm_partner_transfer,
        REMOVE_PARTNER_TRANSFER: TransferCommands._remove_partner_transfer,
        RESTORE_PARTNER_TRANSFER: TransferCommands._restore_partner_transfer,
        ALLOCATE_PARTNER_TRANSFER: TransferCommands._allocate_partner_transfer,
        SET_PAID_BY: TransferCommands._set_paid_by,
        ATTACH_FINANCE_DOCUMENT: TransferCommands._attach_finance_document,
        REMOVE_FINANCE_DOCUMENT: TransferCommands._remove_finance_document,
        RESTORE_FINANCE_DOCUMENT: TransferCommands._restore_finance_document,
        SET_PAID_ON: TransferCommands._set_paid_on,
        REMOVE_SUPPLIER_ORDER: TransferCommands._remove_supplier_order,
        RESTORE_SUPPLIER_ORDER: TransferCommands._restore_supplier_order,
        ADD_ROW_PAYMENT: TransferCommands._add_row_payment,
        REMOVE_ROW_PAYMENT: TransferCommands._remove_row_payment,
        CEDE_INVOICE: TransferCommands._cede_invoice,
        UNDO_INVOICE_CESSION: TransferCommands._undo_invoice_cession,
        RECORD_CESSION_PAYOUT: TransferCommands._record_cession_payout,
        RECORD_CESSION_RELEASE: TransferCommands._record_cession_payout,
        REMOVE_CESSION_PAYOUT: TransferCommands._remove_cession_payout,
        CONVERT_PAYMENT_TO_PAYOUT: TransferCommands._convert_payment_to_payout,
        RESTORE_ROW_PAYMENT: TransferCommands._restore_row_payment,
        UPSERT_SUPPLIER_PAYEE: TransferCommands._upsert_supplier_payee,
        PAY_ORDERS_BY_PARTNER: TransferCommands._pay_orders_by_partner,
        RESTORE_EXPENSE: _restore_expense,
        RESTORE_PURCHASE_ALLOCATION: _restore_purchase_allocation,
        LINK_ORDER_DOCUMENT: TransferCommands._link_order_document,
        UNLINK_ORDER_DOCUMENT: TransferCommands._unlink_order_document,
        IMPORT_SII_GIROS: _import_sii_giros,
        ALLOCATE_PURCHASE: _allocate_purchase,
        REMOVE_PURCHASE_ALLOCATION: _remove_purchase_allocation,
        RECLASSIFY_PURCHASE: _reclassify_purchase,
        RECORD_TAX_PERIOD: _record_tax_period,
        REMOVE_TAX_PERIOD: _remove_tax_period,
        IMPORT_SII_PURCHASES: _import_sii_purchases,
        UPSERT_EXPENSE: _upsert_expense,
        REMOVE_EXPENSE: _remove_expense,
        UPSERT_SUPPLIER_ORDER: _upsert_supplier_order,
        SET_MONTHLY_TARGET: _set_monthly_target,
        SET_PARTNER_RULE: _set_partner_rule,
        RECORD_BANK_BALANCE: FactCommands._record_bank_balance,
        REMOVE_BANK_BALANCE: FactCommands._remove_bank_balance,
        RECORD_TGR_AGREEMENT: FactCommands._record_tgr_agreement,
        REMOVE_TGR_AGREEMENT: FactCommands._remove_tgr_agreement,
        RECORD_TGR_INSTALMENT_PAYMENT: FactCommands._record_tgr_instalment_payment,
        REMOVE_TGR_INSTALMENT_PAYMENT: FactCommands._remove_tgr_instalment_payment,
        RECORD_TGR_GIRO_TOTALS: FactCommands._record_tgr_giro_totals,
        SET_CESSION_CLIENT_DUE: FactCommands._set_cession_client_due,
        RECORD_CESSION_CLIENT_PAYMENT: FactCommands._record_cession_client_payment,
        REMOVE_CESSION_CLIENT_PAYMENT: FactCommands._remove_cession_client_payment,
        SET_ASSUMED_PAY_ON: FactCommands._set_assumed_pay_on,
        SET_IMPORT_ESTIMATE: FactCommands._set_import_estimate,
        LINK_ADVANCE_TO_INVOICE: AdvanceLinkCommands._link_advance_to_invoice,
        UNLINK_ADVANCE_FROM_INVOICE: AdvanceLinkCommands._unlink_advance_from_invoice,
    }
