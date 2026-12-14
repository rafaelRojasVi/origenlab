"""The transactional half of «Finanzas desde cero»: partner transfers, their split, who paid, finance documents.

A mixin of `FinanceCommandRepository` (`repository.py`): the same `CommandTransaction`, so every command here is one
transaction with its receipt and its `crm.domain_event`s, and a refusal rolls all three back.

* `crm.partner_transfer` — registered by the session operator, confirmed by another, edited at its version (an edit
  that changes what was confirmed clears the confirmation), removed with a reason and restored. Never deleted.
* `crm.partner_transfer_allocation` — `allocate_partner_transfer` replaces an entrega's whole live split in one
  transaction under a row lock on the transfer; the old rows stay, removed «reasignada». The database guard
  (`crm.partner_transfer_allocation_guard`) refuses a split above the transfer even if this check were skipped.
* `paid_by` of a supplier order or an expense — one column, its own event with before and after.
* `crm.supplier_order_document` — the person's link between a purchase document and the supplier order(s) it invoices
  or clears through customs (or the decision that they are not the same purchase); linked once per live pair, unlinked
  with a reason at the version read.
* `crm.finance_document` — a stored file on any of six kinds of finance row; the route stores the object first.

Every event carries `before` and `after` so «Registro» can say what changed.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    ALLOCATE_PARTNER_TRANSFER,
    ATTACH_FINANCE_DOCUMENT,
    CONFIRM_PARTNER_TRANSFER,
    LINK_ORDER_DOCUMENT,
    REMOVE_FINANCE_DOCUMENT,
    RESTORE_FINANCE_DOCUMENT,
    SET_PAID_ON,
    REMOVE_SUPPLIER_ORDER,
    RESTORE_SUPPLIER_ORDER,
    ADD_ROW_PAYMENT,
    REMOVE_ROW_PAYMENT,
    REMOVE_PARTNER_TRANSFER,
    RESTORE_PARTNER_TRANSFER,
    SET_PAID_BY,
    UNLINK_ORDER_DOCUMENT,
    UPSERT_PARTNER_TRANSFER,
)
from origenlab_api.v2.finance.venta import _supplier_key, _tol
from origenlab_api.v2.identity import OperatorIdentity

#: Each document subject kind and the table that holds it.
SUBJECT_TABLES = {
    "partner_transfer": "crm.partner_transfer", "expense": "crm.expense", "supplier_order": "crm.supplier_order",
    "purchase_document": "crm.purchase_document", "invoice": "crm.invoice", "tax_giro": "crm.tax_giro",
}
_SOFT_REMOVED = ("expense", "supplier_order")  # the subject tables that carry removed_at
_TARGET_TABLES = {"supplier_order_id": "crm.supplier_order", "purchase_document_id": "crm.purchase_document",
                  "expense_id": "crm.expense", "opportunity_id": "crm.opportunity"}
_DOCUMENT_COLUMNS = """
    d.id::text as document_id, d.subject_kind, d.subject_id::text as subject_id, d.kind, d.original_filename,
    d.content_type, d.byte_size, d.sha256, d.attached_by_operator_id::text as attached_by_operator_id,
    d.attached_at, d.removed_at, d.remove_reason
"""


def _stale(kind: str, expected: int, found: int) -> CommandRefused:
    return CommandRefused(
        409, "stale_version",
        f"this {kind} changed since it was shown to you (you saw version {expected}, it is at {found}); re-read it")


def _iso(row: dict[str, Any]) -> dict[str, Any]:
    return {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()}


def _snapshot(t: dict[str, Any]) -> dict[str, Any]:
    return _iso({k: t[k] for k in ("partner", "direction", "transferred_on", "amount_clp", "paid_to", "notes")})


class TransferCommands:
    """Handlers mixed into `FinanceCommandRepository`; `self` is a `CommandTransaction`."""

    def _transfer(self, cur: Any, transfer_id: str) -> dict[str, Any]:
        """The transfer, locked, with what is allocated live."""
        cur.execute(
            """
            select t.id::text as id, t.partner, t.direction, t.transferred_on, t.amount_clp, t.paid_to, t.notes,
                   t.registered_by_operator_id::text as registered_by, t.updated_by_operator_id::text as updated_by,
                   t.confirmed_at, t.version, t.removed_at,
                   (select coalesce(sum(a.amount_clp), 0) from crm.partner_transfer_allocation a
                     where a.transfer_id = t.id and a.removed_at is null)::bigint as allocated
              from crm.partner_transfer t where t.id = %s for update
            """, (transfer_id,))
        found = self._row(cur)
        if found is None:
            raise CommandRefused(404, "partner_transfer_not_found", "no such transfer")
        return found

    @staticmethod
    def refuse_if_it_holds_a_split(cur: Any, column: str, row_id: str, what: str) -> None:
        """A row that holds live money of an entrega is not removed: the refusal names the entrega and the amount."""
        cur.execute(f"select a.transfer_id::text, t.transferred_on, sum(a.amount_clp)::bigint from crm.partner_transfer_allocation a "
                    f"join crm.partner_transfer t on t.id = a.transfer_id where a.{column} = %s and a.removed_at is null "
                    f"group by a.transfer_id, t.transferred_on order by t.transferred_on", (row_id,))
        held = cur.fetchall()
        if held:
            parts = "; ".join(f"${amount:,} of the entrega of {day} ({transfer})".replace(",", ".") for transfer, day, amount in held)
            raise CommandRefused(409, f"{what}_holds_allocation", f"this {what} holds money that was split to it: {parts}. Empty that split first.",
                                 {"transfers": [{"transfer_id": t, "amount_clp": int(a)} for t, _, a in held]})

    @staticmethod
    def _at_version(t: dict[str, Any], expected: int) -> None:
        if int(t["version"]) != expected:
            raise _stale("transfer", expected, int(t["version"]))

    @staticmethod
    def _not_removed(t: dict[str, Any]) -> None:
        if t["removed_at"] is not None:
            raise CommandRefused(409, "partner_transfer_removed", "this transfer was removed; restore it first")

    def _upsert_partner_transfer(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["transferred_on"])
        new = {k: fields[k] for k in ("partner", "direction", "transferred_on", "amount_clp", "paid_to")} | {"notes": fields["transfer_notes"]}
        if fields["transfer_id"] is None:
            if not fields["confirm_duplicate"]:
                cur.execute("select id::text, version from crm.partner_transfer where partner = %s and direction = %s and transferred_on = %s "
                            "and amount_clp = %s and registered_by_operator_id = %s and removed_at is null "
                            "and created_at > now() - interval '2 minutes' order by created_at desc limit 1",
                            (new["partner"], new["direction"], new["transferred_on"], new["amount_clp"], operator.operator_id))
                if (twin := cur.fetchone()) is not None:
                    raise CommandRefused(409, "possible_duplicate_transfer",
                                         "the same transfer was registered a moment ago; send confirm_duplicate: true if this is another one",
                                         {"transfer_id": twin[0], "version": int(twin[1])})
            cur.execute(
                "insert into crm.partner_transfer (partner, direction, transferred_on, amount_clp, paid_to, notes, "
                "registered_by_operator_id) values (%s, %s, %s, %s, %s, %s, %s) returning id::text, version",
                (*new.values(), operator.operator_id))
            transfer_id, version = cur.fetchone()
            event_type, before, cleared = "partner_transfer.registered", None, False
        else:
            transfer_id = fields["transfer_id"]
            t = self._transfer(cur, transfer_id)
            self._not_removed(t)
            self._at_version(t, fields["expected_version"])
            if t["allocated"] and (new["direction"] != "in" or new["partner"] != t["partner"]):
                raise CommandRefused(409, "partner_transfer_has_allocations", "an entrega that holds a split keeps its partner and cannot become a payment out")
            if new["amount_clp"] < t["allocated"]:
                raise CommandRefused(409, "transfer_below_allocated",
                                     f"{t['allocated']} is already allocated; the amount cannot be lower")
            before = _snapshot(t)
            cleared = t["confirmed_at"] is not None  # what was confirmed is no longer what the last person typed
            cur.execute(
                "update crm.partner_transfer set partner = %s, direction = %s, transferred_on = %s, amount_clp = %s, "
                "paid_to = %s, notes = %s, confirmed_at = null, confirmed_by_operator_id = null, updated_by_operator_id = %s, "
                "version = version + 1, updated_at = now() where id = %s returning version",
                (*new.values(), operator.operator_id, transfer_id))
            version = cur.fetchone()[0]
            event_type = "partner_transfer.updated"
        self._append_event(
            cur, aggregate_kind="partner_transfer", aggregate_id=transfer_id, event_type=event_type,
            payload={"before": before, "after": _iso(new), "confirmation_cleared": cleared, "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": UPSERT_PARTNER_TRANSFER, "transfer_id": transfer_id, "version": int(version), "event_type": event_type}

    def _confirm_partner_transfer(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        t = self._transfer(cur, fields["transfer_id"])
        self._not_removed(t)
        if t["confirmed_at"] is not None:
            raise CommandRefused(409, "partner_transfer_confirmed", "this transfer is already confirmed")
        if operator.operator_id in (t["registered_by"], t["updated_by"]):
            raise CommandRefused(409, "confirmation_by_registrant",
                                 "someone who neither registered the transfer nor last edited it confirms it")
        self._at_version(t, fields["expected_version"])
        cur.execute("update crm.partner_transfer set confirmed_at = now(), confirmed_by_operator_id = %s, version = version + 1, "
                    "updated_at = now() where id = %s returning version", (operator.operator_id, t["id"]))
        version = cur.fetchone()[0]
        self._append_event(
            cur, aggregate_kind="partner_transfer", aggregate_id=t["id"], event_type="partner_transfer.confirmed",
            payload={"before": {"confirmed": False}, "after": {"confirmed": True}, "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": CONFIRM_PARTNER_TRANSFER, "transfer_id": t["id"], "version": int(version), "event_type": "partner_transfer.confirmed"}

    def _remove_partner_transfer(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        t = self._transfer(cur, fields["transfer_id"])
        self._not_removed(t)
        self._at_version(t, fields["expected_version"])
        if t["allocated"]:
            raise CommandRefused(409, "partner_transfer_has_allocations", "split it back to nothing before removing it")
        cur.execute("update crm.partner_transfer set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s, "
                    "version = version + 1, updated_at = now() where id = %s returning version",
                    (operator.operator_id, fields["reason"], t["id"]))
        version = cur.fetchone()[0]
        self._append_event(
            cur, aggregate_kind="partner_transfer", aggregate_id=t["id"], event_type="partner_transfer.removed",
            payload={"before": _snapshot(t), "after": None, "reason": fields["reason"], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_PARTNER_TRANSFER, "transfer_id": t["id"], "version": int(version), "event_type": "partner_transfer.removed"}

    def _restore_partner_transfer(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        t = self._transfer(cur, fields["transfer_id"])
        if t["removed_at"] is None:
            raise CommandRefused(409, "partner_transfer_not_removed", "this transfer is not removed")
        self._at_version(t, fields["expected_version"])
        cur.execute("update crm.partner_transfer set removed_at = null, removed_by_operator_id = null, remove_reason = null, "
                    "version = version + 1, updated_at = now() where id = %s returning version", (t["id"],))
        version = cur.fetchone()[0]
        self._append_event(
            cur, aggregate_kind="partner_transfer", aggregate_id=t["id"], event_type="partner_transfer.restored",
            payload={"before": None, "after": _snapshot(t), "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_PARTNER_TRANSFER, "transfer_id": t["id"], "version": int(version), "event_type": "partner_transfer.restored"}

    def _allocate_partner_transfer(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        t = self._transfer(cur, fields["transfer_id"])
        self._not_removed(t)
        if t["direction"] != "in":
            raise CommandRefused(409, "partner_transfer_not_entrega", "only money a partner handed over is split")
        self._at_version(t, fields["expected_version"])
        wanted = fields["allocations"]
        if sum(a["amount_clp"] for a in wanted) > t["amount_clp"]:
            raise CommandRefused(422, "allocation_over_transfer",
                                 f"the parts add up to more than the transfer ({t['amount_clp']})")
        for a in wanted:
            for column, table in _TARGET_TABLES.items():
                if a[column]:
                    cur.execute(f"select {'removed_at is not null' if table == 'crm.expense' else 'false'} from {table} where id = %s", (a[column],))
                    found = cur.fetchone()
                    if found is None:
                        raise CommandRefused(404, "allocation_target_not_found", f"no such {column[:-3].replace('_', ' ')}")
                    if found[0]:
                        raise CommandRefused(409, "allocation_target_removed", f"this {column[:-3].replace('_', ' ')} was removed: money is not split to it")
        cols = "id::text as id, amount_clp, supplier_order_id::text, purchase_document_id::text, expense_id::text, opportunity_id::text, is_retiro, note"
        cur.execute(f"select {cols} from crm.partner_transfer_allocation where transfer_id = %s and removed_at is null order by created_at, id", (t["id"],))
        live = [self._row_of(cur, r) for r in cur.fetchall()]
        before = [self._brief(a) for a in live]
        if live:
            cur.execute("update crm.partner_transfer_allocation set removed_at = now(), removed_by_operator_id = %s, "
                        "remove_reason = 'reasignada' where transfer_id = %s and removed_at is null", (operator.operator_id, t["id"]))
        ids = []
        for a in wanted:
            cur.execute(
                "insert into crm.partner_transfer_allocation (transfer_id, amount_clp, supplier_order_id, purchase_document_id, "
                "expense_id, opportunity_id, is_retiro, note, created_by_operator_id) values (%s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "returning id::text", (t["id"], a["amount_clp"], a["supplier_order_id"], a["purchase_document_id"], a["expense_id"],
                                       a["opportunity_id"], a["is_retiro"], a["note"], operator.operator_id))
            ids.append(cur.fetchone()[0])
        cur.execute("update crm.partner_transfer set version = version + 1, updated_at = now() where id = %s returning version", (t["id"],))
        version = cur.fetchone()[0]
        allocated = sum(a["amount_clp"] for a in wanted)
        self._append_event(
            cur, aggregate_kind="partner_transfer", aggregate_id=t["id"], event_type="partner_transfer.allocated",
            payload={"before": before, "after": [self._brief(a) for a in wanted], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": ALLOCATE_PARTNER_TRANSFER, "transfer_id": t["id"], "version": int(version),
                "event_type": "partner_transfer.allocated", "allocation_ids": ids,
                "allocated_clp": allocated, "unallocated_clp": int(t["amount_clp"]) - allocated}

    @staticmethod
    def _row_of(cur: Any, row: Any) -> dict[str, Any]:
        names = ["id", "amount_clp", "supplier_order_id", "purchase_document_id", "expense_id", "opportunity_id", "is_retiro", "note"]
        return dict(zip(names, row, strict=True))

    @staticmethod
    def _brief(a: dict[str, Any]) -> dict[str, Any]:
        kind = next((k[:-3] for k in ("supplier_order_id", "purchase_document_id", "expense_id", "opportunity_id") if a[k]), "retiro")
        return {"amount_clp": int(a["amount_clp"]), "target_kind": "case" if kind == "opportunity" else kind,
                "target_id": next((a[k] for k in ("supplier_order_id", "purchase_document_id", "expense_id", "opportunity_id") if a[k]), None)}

    def _set_paid_by(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        kind = fields["subject_kind"]
        table = SUBJECT_TABLES[kind]
        removed = ", removed_at" if kind in _SOFT_REMOVED else ", null::timestamptz as removed_at"
        cur.execute(f"select version, paid_by{removed} from {table} where id = %s for update", (fields["subject_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "subject_not_found", f"no such {kind.replace('_', ' ')}")
        version, before, removed_at = row
        if removed_at is not None:
            raise CommandRefused(409, f"{kind}_removed", f"this {kind.replace('_', ' ')} was removed")
        if int(version) != fields["expected_version"]:
            raise _stale(kind.replace("_", " "), fields["expected_version"], int(version))
        cur.execute(f"update {table} set paid_by = %s, version = version + 1, updated_at = now() where id = %s returning version",
                    (fields["paid_by"], fields["subject_id"]))
        new_version = cur.fetchone()[0]
        event_type = f"{kind}.updated"
        self._append_event(
            cur, aggregate_kind=kind, aggregate_id=fields["subject_id"], event_type=event_type,
            payload={"field": "paid_by", "before": before, "after": fields["paid_by"], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": SET_PAID_BY, "subject_kind": kind, "subject_id": fields["subject_id"], "version": int(new_version),
                "paid_by": fields["paid_by"], "event_type": event_type}

    def _set_paid_on(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        kind = fields["subject_kind"]
        table = SUBJECT_TABLES[kind]
        removed = ", removed_at" if kind in _SOFT_REMOVED else ", null::timestamptz as removed_at"
        cur.execute(f"select version, paid_on{removed} from {table} where id = %s for update", (fields["subject_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "subject_not_found", f"no such {kind.replace('_', ' ')}")
        version, before, removed_at = row
        if removed_at is not None:
            raise CommandRefused(409, f"{kind}_removed", f"this {kind.replace('_', ' ')} was removed")
        if int(version) != fields["expected_version"]:
            raise _stale(kind.replace("_", " "), fields["expected_version"], int(version))
        self._not_in_future(cur, fields["paid_on"])
        cur.execute(f"update {table} set paid_on = %s, version = version + 1, updated_at = now() where id = %s returning version",
                    (fields["paid_on"], fields["subject_id"]))
        new_version = cur.fetchone()[0]
        event_type = f"{kind}.updated"
        self._append_event(
            cur, aggregate_kind=kind, aggregate_id=fields["subject_id"], event_type=event_type,
            payload={"field": "paid_on", "before": before and before.isoformat(), "after": fields["paid_on"] and fields["paid_on"].isoformat(),
                     "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": SET_PAID_ON, "subject_kind": kind, "subject_id": fields["subject_id"], "version": int(new_version),
                "paid_on": fields["paid_on"] and fields["paid_on"].isoformat(), "event_type": event_type}

    def _remove_supplier_order(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select version, removed_at, supplier_name, amount_clp, currency from crm.supplier_order where id = %s for update", (fields["order_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        if row[1] is not None:
            raise CommandRefused(409, "supplier_order_removed", "this supplier order was already removed")
        if int(row[0]) != fields["expected_version"]:
            raise _stale("supplier order", fields["expected_version"], int(row[0]))
        self.refuse_if_it_holds_a_split(cur, "supplier_order_id", fields["order_id"], "supplier_order")
        cur.execute("select id::text from crm.supplier_order_document where supplier_order_id = %s and removed_at is null", (fields["order_id"],))
        if (links := cur.fetchall()):
            raise CommandRefused(409, "supplier_order_has_links", "this order is linked to a purchase document (or says it is not): unlink it first",
                                 {"links": [x[0] for x in links]})
        cur.execute("select count(*), coalesce(sum(amount), 0) from crm.row_payment where subject_kind = 'supplier_order' and subject_id = %s and removed_at is null",
                    (fields["order_id"],))
        n, paid = cur.fetchone()
        if n:
            raise CommandRefused(409, "supplier_order_has_payments", f"this order has {n} recorded payment(s) (${int(paid):,}): remove them first".replace(",", "."),
                                 {"payments": int(n), "paid_clp": int(paid)})
        cur.execute("update crm.supplier_order set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s, version = version + 1, updated_at = now() "
                    "where id = %s returning version", (operator.operator_id, fields["note"], fields["order_id"]))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="supplier_order", aggregate_id=fields["order_id"], event_type="supplier_order.removed",
                           payload={"before": {"supplier_name": row[2], "amount_clp": row[3]}, "after": None, "reason": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_SUPPLIER_ORDER, "order_id": fields["order_id"], "version": int(version), "event_type": "supplier_order.removed"}

    def _restore_supplier_order(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select version, removed_at from crm.supplier_order where id = %s for update", (fields["order_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        if row[1] is None:
            raise CommandRefused(409, "supplier_order_not_removed", "this supplier order is not removed")
        if int(row[0]) != fields["expected_version"]:
            raise _stale("supplier order", fields["expected_version"], int(row[0]))
        cur.execute("update crm.supplier_order set removed_at = null, removed_by_operator_id = null, remove_reason = null, version = version + 1, "
                    "updated_at = now() where id = %s returning version", (fields["order_id"],))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="supplier_order", aggregate_id=fields["order_id"], event_type="supplier_order.restored",
                           payload={"note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_SUPPLIER_ORDER, "order_id": fields["order_id"], "version": int(version), "event_type": "supplier_order.restored"}

    _ROW_TOTALS = {
        "supplier_order": "select amount_clp::bigint, removed_at is not null from crm.supplier_order where id = %s for update",
        "expense": "select amount_clp::bigint, removed_at is not null from crm.expense where id = %s for update",
        "purchase_document": "select case when doc_type = 61 then 0 else total_amount end::bigint, false from crm.purchase_document where id = %s for update",
    }

    def _add_row_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["paid_on"])
        lines = sorted(fields["lines"], key=lambda x: (x["subject_kind"], x["subject_id"]))  # one lock order for every caller
        for x in lines:
            cur.execute(self._ROW_TOTALS[x["subject_kind"]], (x["subject_id"],))
            row = cur.fetchone()
            kind = x["subject_kind"].replace("_", " ")
            if row is None:
                raise CommandRefused(404, "subject_not_found", f"no such {kind}")
            if row[1]:
                raise CommandRefused(409, f"{x['subject_kind']}_removed", f"this {kind} was removed")
            if not row[0]:
                raise CommandRefused(409, "row_has_no_total", f"this {kind} has no amount in pesos to pay (a credit note, or an order without pesos)")
            cur.execute("select coalesce(sum(amount), 0) from crm.row_payment where subject_kind = %s and subject_id = %s and removed_at is null",
                        (x["subject_kind"], x["subject_id"]))
            paid = int(cur.fetchone()[0])
            if paid + x["amount_clp"] > int(row[0]):
                raise CommandRefused(409, "payment_exceeds_row", f"this {kind} is for ${int(row[0]):,} and already has ${paid:,} paid: ${x['amount_clp']:,} is too much".replace(",", "."),
                                     {"subject_kind": x["subject_kind"], "subject_id": x["subject_id"], "total_clp": int(row[0]), "paid_clp": paid})
        if fields["finance_document_id"]:
            cur.execute("select subject_kind, subject_id::text from crm.finance_document where id = %s and removed_at is null", (fields["finance_document_id"],))
            doc = cur.fetchone()
            if doc is None:
                raise CommandRefused(404, "document_not_found", "no such document")
            if (doc[0], doc[1]) not in {(x["subject_kind"], x["subject_id"]) for x in lines}:
                raise CommandRefused(409, "document_not_on_row", "the comprobante is attached to another row: attach it to one of the rows being paid first")
        cur.execute("select gen_random_uuid()::text")
        group = cur.fetchone()[0]
        out = []
        for x in lines:
            cur.execute("insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, finance_document_id, recorded_by_operator_id) "
                        "values (%s, %s, %s, %s, %s, %s, %s, %s) returning id::text",
                        (group, x["subject_kind"], x["subject_id"], fields["paid_on"], x["amount_clp"], fields["paid_by"], fields["finance_document_id"], operator.operator_id))
            out.append({**x, "id": cur.fetchone()[0]})
        self._append_event(cur, aggregate_kind="row_payment", aggregate_id=group, event_type="row_payment.added",
                           payload={"paid_on": fields["paid_on"].isoformat(), "paid_by": fields["paid_by"], "lines": [
                               {"subject_kind": x["subject_kind"], "subject_id": x["subject_id"], "amount_clp": x["amount_clp"]} for x in out],
                               "finance_document_id": fields["finance_document_id"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": ADD_ROW_PAYMENT, "payment_group": group, "payments": out, "event_type": "row_payment.added"}

    def _remove_row_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select id::text, subject_kind, subject_id::text, amount, removed_at is not null, paid_on from crm.row_payment where payment_group = %s "
                    "order by subject_kind, subject_id for update", (fields["payment_group"],))
        rows = cur.fetchall()
        if not rows:
            raise CommandRefused(404, "payment_not_found", "no such payment")
        if all(r[4] for r in rows):
            raise CommandRefused(409, "payment_already_removed", "this payment was already removed")
        live = [r for r in rows if not r[4]]
        cur.execute("update crm.row_payment set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s where payment_group = %s and removed_at is null",
                    (operator.operator_id, fields["note"], fields["payment_group"]))
        self._append_event(cur, aggregate_kind="row_payment", aggregate_id=fields["payment_group"], event_type="row_payment.removed",
                           payload={"paid_on": live[0][5].isoformat(), "lines": [{"subject_kind": r[1], "subject_id": r[2], "amount_clp": int(r[3])} for r in live],
                                    "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_ROW_PAYMENT, "payment_group": fields["payment_group"], "removed": len(live), "event_type": "row_payment.removed"}

    def _restore_finance_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute(f"select {_DOCUMENT_COLUMNS} from crm.finance_document d where d.id = %s for update", (fields["document_id"],))
        document = self._row(cur)
        if document is None:
            raise CommandRefused(404, "document_not_found", "no such document")
        if document["removed_at"] is None:
            raise CommandRefused(409, "document_not_removed", "this document is not removed")
        self.check_subject(cur, document["subject_kind"], document["subject_id"])  # not onto a row that is gone
        cur.execute(f"update crm.finance_document d set removed_at = null, removed_by_operator_id = null, remove_reason = null "
                    f"where d.id = %s returning {_DOCUMENT_COLUMNS}", (fields["document_id"],))
        document = self._row(cur)
        self._append_event(
            cur, aggregate_kind="finance_document", aggregate_id=document["document_id"], event_type="finance_document.restored",
            payload={"subject_kind": document["subject_kind"], "subject_id": document["subject_id"], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_FINANCE_DOCUMENT, "document": _iso(document)}

    @staticmethod
    def check_subject(cur: Any, kind: str, subject_id: str) -> None:
        """The row a document attaches to exists and is not removed (404 / 409); also the route's check BEFORE it stores the object."""
        removed = "removed_at is not null" if kind in (*_SOFT_REMOVED, "partner_transfer") else "false"
        cur.execute(f"select {removed} from {SUBJECT_TABLES[kind]} where id = %s", (subject_id,))
        found = cur.fetchone()
        if found is None:
            raise CommandRefused(404, "subject_not_found", f"no such {kind.replace('_', ' ')}")
        if found[0]:
            raise CommandRefused(409, "subject_removed", f"this {kind.replace('_', ' ')} was removed: a document is not attached to it")

    def _attach_finance_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        kind, subject_id = fields["subject_kind"], fields["subject_id"]
        self.check_subject(cur, kind, subject_id)
        cur.execute("select id::text from crm.finance_document where subject_kind = %s and subject_id = %s and sha256 = %s and removed_at is null",
                    (kind, subject_id, fields["sha256"]))
        existing = cur.fetchone()
        if existing is not None:
            raise CommandRefused(409, "document_already_attached", f"this document is already attached to the row ({existing[0]})")
        cur.execute(
            f"""insert into crm.finance_document (subject_kind, subject_id, kind, storage_path, sha256, content_type, byte_size,
                    original_filename, attached_by_operator_id)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                returning {_DOCUMENT_COLUMNS.replace('d.', '')}""",
            (kind, subject_id, fields["kind"], fields["storage_path"], fields["sha256"], fields["content_type"],
             fields["byte_size"], fields["original_filename"], operator.operator_id))
        document = self._row(cur)
        self._append_event(
            cur, aggregate_kind="finance_document", aggregate_id=document["document_id"], event_type="finance_document.attached",
            payload={"subject_kind": kind, "subject_id": subject_id, "kind": fields["kind"], "sha256": fields["sha256"],
                     "original_filename": fields["original_filename"], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": ATTACH_FINANCE_DOCUMENT, "document": _iso(document)}

    def _remove_finance_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute(f"select {_DOCUMENT_COLUMNS} from crm.finance_document d where d.id = %s for update", (fields["document_id"],))
        document = self._row(cur)
        if document is None:
            raise CommandRefused(404, "document_not_found", "no such document")
        if document["removed_at"] is not None:
            raise CommandRefused(409, "document_already_removed", "this document was already removed")
        cur.execute(f"update crm.finance_document d set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s "
                    f"where d.id = %s returning {_DOCUMENT_COLUMNS}", (operator.operator_id, fields["note"], fields["document_id"]))
        document = self._row(cur)
        self._append_event(
            cur, aggregate_kind="finance_document", aggregate_id=document["document_id"], event_type="finance_document.removed",
            payload={"subject_kind": document["subject_kind"], "subject_id": document["subject_id"], "reason": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_FINANCE_DOCUMENT, "document": _iso(document)}


    def _link_order_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select supplier_name, currency, amount_clp, opportunity_id::text from crm.supplier_order where id = %s", (fields["supplier_order_id"],))
        order = cur.fetchone()
        if order is None:
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        cur.execute("select doc_type, supplier_name, net_amount, vat_recoverable from crm.purchase_document where id = %s", (fields["purchase_document_id"],))
        doc = cur.fetchone()
        if doc is None:
            raise CommandRefused(404, "purchase_document_not_found", "no such purchase document")
        if fields["kind"] != "distinta":
            self._check_linkable(cur, fields, order, doc)
        cur.execute("select id::text from crm.supplier_order_document where supplier_order_id = %s and purchase_document_id = %s "
                    "and removed_at is null", (fields["supplier_order_id"], fields["purchase_document_id"]))
        if (existing := cur.fetchone()) is not None:
            raise CommandRefused(409, "link_exists", f"this order and document are already linked ({existing[0]}); unlink it first to change it")
        cur.execute("insert into crm.supplier_order_document (supplier_order_id, purchase_document_id, kind, linked_by_operator_id) "
                    "values (%s, %s, %s, %s) returning id::text, version",
                    (fields["supplier_order_id"], fields["purchase_document_id"], fields["kind"], operator.operator_id))
        link_id, version = cur.fetchone()
        self._append_event(
            cur, aggregate_kind="supplier_order_document", aggregate_id=link_id, event_type="supplier_order_document.linked",
            payload={"supplier_order_id": fields["supplier_order_id"], "purchase_document_id": fields["purchase_document_id"],
                     "kind": fields["kind"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": LINK_ORDER_DOCUMENT, "link_id": link_id, "version": int(version), "kind": fields["kind"],
                "event_type": "supplier_order_document.linked"}

    @staticmethod
    def _check_linkable(cur: Any, fields: dict[str, Any], order: tuple, doc: tuple) -> None:
        """Only a real invoice of the same supplier, for about the order's total, is linked as its «factura» (a credit note never; a total that
        differs only with `partial: true`), so a link cannot drive a case's cost negative or to a fraction of what was paid."""
        supplier, currency, order_total, case_id = order
        doc_type, doc_supplier, net, vat = doc
        if doc_type == 61:
            raise CommandRefused(409, "link_document_is_credit_note", "a nota de crédito is not the invoice or the customs document of an order")
        if fields["kind"] != "factura":
            return
        if _supplier_key(supplier) != _supplier_key(doc_supplier):
            raise CommandRefused(409, "link_supplier_differs", f"the invoice is from «{doc_supplier}», the order is to «{supplier}»")
        if fields["partial"] or order_total is None or currency != "CLP":
            return
        cur.execute("select coalesce(sum(share), 1) from crm.purchase_allocation where purchase_document_id = %s and removed_at is null "
                    "and opportunity_id = %s", (fields["purchase_document_id"], case_id))
        share = cur.fetchone()[0]
        share = Decimal(1) if share == 0 else Decimal(share)
        expected = int((net + vat) * share)
        if abs(int(order_total) - expected) > _tol({"share": share, "net_amount": net, "vat_recoverable": vat}):
            raise CommandRefused(409, "link_total_differs",
                                 f"the invoice is ${expected:,} and the order ${int(order_total):,}; link it as a partial invoice (partial: true) if that is right"
                                 .replace(",", "."), {"order_total": int(order_total), "document_total": expected})

    def _unlink_order_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select supplier_order_id::text, purchase_document_id::text, kind, version, removed_at "
                    "from crm.supplier_order_document where id = %s for update", (fields["link_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "link_not_found", "no such link")
        order_id, document_id, kind, version, removed_at = row
        if removed_at is not None:
            raise CommandRefused(409, "link_already_removed", "this link was already removed")
        if int(version) != fields["expected_version"]:
            raise _stale("link", fields["expected_version"], int(version))
        cur.execute("update crm.supplier_order_document set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s, "
                    "version = version + 1 where id = %s returning version", (operator.operator_id, fields["reason"], fields["link_id"]))
        new_version = cur.fetchone()[0]
        self._append_event(
            cur, aggregate_kind="supplier_order_document", aggregate_id=fields["link_id"], event_type="supplier_order_document.unlinked",
            payload={"supplier_order_id": order_id, "purchase_document_id": document_id, "kind": kind, "reason": fields["reason"],
                     "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": UNLINK_ORDER_DOCUMENT, "link_id": fields["link_id"], "version": int(new_version),
                "event_type": "supplier_order_document.unlinked"}
