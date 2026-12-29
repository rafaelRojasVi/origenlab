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
    CEDE_INVOICE,
    UNDO_INVOICE_CESSION,
    RECORD_CESSION_PAYOUT,
    RECORD_CESSION_RELEASE,
    CONVERT_PAYMENT_TO_PAYOUT,
    REMOVE_CESSION_PAYOUT,
    RESTORE_ROW_PAYMENT,
    REMOVE_PARTNER_TRANSFER,
    RESTORE_PARTNER_TRANSFER,
    SET_PAID_BY,
    UNLINK_ORDER_DOCUMENT,
    UPSERT_PARTNER_TRANSFER,
    PAY_ORDERS_BY_PARTNER,
    UPSERT_SUPPLIER_PAYEE,
)
from origenlab_api.v2.finance._util import order_paid_on
from origenlab_api.v2.finance.venta import _supplier_key, _tol
from origenlab_api.v2.identity import OperatorIdentity

#: Each document subject kind and the table that holds it.
SUBJECT_TABLES = {
    "partner_transfer": "crm.partner_transfer", "expense": "crm.expense", "supplier_order": "crm.supplier_order",
    "purchase_document": "crm.purchase_document", "invoice": "crm.invoice", "tax_giro": "crm.tax_giro", "invoice_cession": "crm.invoice_cession",
}
_SOFT_REMOVED = ("expense", "supplier_order", "invoice_cession")  # the subject tables that carry removed_at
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
    return _iso({k: t[k] for k in ("partner", "direction", "transferred_on", "amount_clp", "paid_to", "notes", "before_start")})


class TransferCommands:
    """Handlers mixed into `FinanceCommandRepository`; `self` is a `CommandTransaction`."""

    def _transfer(self, cur: Any, transfer_id: str) -> dict[str, Any]:
        """The transfer, locked, with what is allocated live."""
        cur.execute(
            """
            select t.id::text as id, t.partner, t.direction, t.transferred_on, t.amount_clp, t.paid_to, t.notes, t.before_start,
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
        before_start = fields["before_start"]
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
                "before_start, registered_by_operator_id) values (%s, %s, %s, %s, %s, %s, %s, %s) returning id::text, version",
                (*new.values(), bool(before_start), operator.operator_id))
            new["before_start"] = bool(before_start)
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
            new["before_start"] = t["before_start"] if before_start is None else before_start
            cleared = t["confirmed_at"] is not None  # what was confirmed is no longer what the last person typed
            cur.execute(
                "update crm.partner_transfer set partner = %s, direction = %s, transferred_on = %s, amount_clp = %s, "
                "paid_to = %s, notes = %s, before_start = %s, confirmed_at = null, confirmed_by_operator_id = null, updated_by_operator_id = %s, "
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
            cur.execute("select id::text, display_name from platform.operator where id = any(%s::uuid[])", ([t["registered_by"], t["updated_by"]],))
            names = dict(cur.fetchall())
            by = [names.get(str(x)) for x in dict.fromkeys([t["registered_by"], t["updated_by"]]) if x]
            raise CommandRefused(409, "confirmation_by_registrant",
                                 f"esta entrega la registró o editó por última vez {' y '.join(n for n in by if n) or 'tu usuario'}: debe confirmarla otra persona, "
                                 "con su propio acceso. Mientras no se confirme no cuenta como plata entregada",
                                 {"registered_by": names.get(str(t["registered_by"])), "last_edited_by": names.get(str(t["updated_by"])),
                                  "must_confirm": "otra persona, distinta de quien la registró o la editó por última vez"})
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
        if t["partner"] != "partner_b":  # Gastos and Mi plata credit a split to Sebastián: an aporte of Tatiana would be credited to him
            raise CommandRefused(409, "allocation_not_sebastian", "solo la plata que entregó Sebastián se separa en gastos; el aporte de Tatiana no")
        self._at_version(t, fields["expected_version"])
        wanted = fields["allocations"]
        if sum(a["amount_clp"] for a in wanted) > t["amount_clp"]:
            raise CommandRefused(422, "allocation_over_transfer",
                                 f"the parts add up to more than the transfer ({t['amount_clp']})")
        for a in wanted:
            for column, table in _TARGET_TABLES.items():
                if a[column]:
                    cur.execute(f"select {'removed_at is not null' if table in ('crm.expense', 'crm.supplier_order') else 'false'} from {table} where id = %s for share", (a[column],))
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
        return self._set_row_field(cur, operator, fields, receipt_id, "paid_by", SET_PAID_BY)

    def _set_paid_on(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        return self._set_row_field(cur, operator, fields, receipt_id, "paid_on", SET_PAID_ON)

    def _set_row_field(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str, field: str, command: str) -> dict[str, Any]:
        """`set-paid-by` and `set-paid-on`: one column of a finance row, at the version read, with a `<kind>.updated` event."""
        kind = fields["subject_kind"]
        table = SUBJECT_TABLES[kind]
        removed = ", removed_at" if kind in _SOFT_REMOVED else ", null::timestamptz as removed_at"
        cur.execute(f"select version, {field}{removed} from {table} where id = %s for update", (fields["subject_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "subject_not_found", f"no such {kind.replace('_', ' ')}")
        version, before, removed_at = row
        if removed_at is not None:
            raise CommandRefused(409, f"{kind}_removed", f"this {kind.replace('_', ' ')} was removed")
        if int(version) != fields["expected_version"]:
            raise _stale(kind.replace("_", " "), fields["expected_version"], int(version))
        if fields[field] is not None:  # N2: with payments, who paid and when come from them; the row's own field is only the shorthand
            cur.execute("select 1 from crm.row_payment where subject_kind = %s and subject_id = %s and removed_at is null limit 1", (kind, fields["subject_id"]))
            if cur.fetchone():
                raise CommandRefused(409, "row_has_payments", "esta fila ya tiene pagos registrados: quién pagó y cuándo salen de esos pagos. Quita los pagos, o registra este como un pago más")
        if field == "paid_on":
            self._not_in_future(cur, fields["paid_on"])
        cur.execute(f"update {table} set {field} = %s, version = version + 1, updated_at = now() where id = %s returning version",
                    (fields[field], fields["subject_id"]))
        new_version = cur.fetchone()[0]
        event_type = f"{kind}.updated"
        text = (lambda v: v.isoformat() if hasattr(v, "isoformat") else v)  # noqa: E731  # a date is stored as ISO text in the event
        self._append_event(
            cur, aggregate_kind=kind, aggregate_id=fields["subject_id"], event_type=event_type,
            payload={"field": field, "before": text(before), "after": text(fields[field]), "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": command, "subject_kind": kind, "subject_id": fields["subject_id"], "version": int(new_version),
                field: text(fields[field]), "event_type": event_type}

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
        "supplier_order": "select amount_clp::bigint, removed_at is not null, paid_on from crm.supplier_order where id = %s for update",
        "expense": "select amount_clp::bigint, removed_at is not null, paid_on from crm.expense where id = %s for update",
        "purchase_document": "select case when doc_type = 61 then 0 else total_amount end::bigint, false, paid_on from crm.purchase_document where id = %s for update",
    }

    def _add_row_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["paid_on"])
        lines = sorted(fields["lines"], key=lambda x: (x["subject_kind"], x["subject_id"]))  # one lock order for every caller
        if len({(x["subject_kind"], x["subject_id"]) for x in lines}) != len(lines):  # two lines of one row would each pass the «fits» check alone
            raise CommandRefused(422, "duplicate_payment_line", "una fila aparece dos veces en el mismo pago: junta los montos en una sola línea")
        for x in lines:
            cur.execute(self._ROW_TOTALS[x["subject_kind"]], (x["subject_id"],))
            row = cur.fetchone()
            kind = x["subject_kind"].replace("_", " ")
            if row is None:
                raise CommandRefused(404, "subject_not_found", f"no such {kind}")
            if row[1]:
                raise CommandRefused(409, f"{x['subject_kind']}_removed", f"this {kind} was removed")
            if row[2] is not None:  # «paid in full on D» is already said by hand: a payment on top would count the same pesos twice
                raise CommandRefused(409, "row_paid_by_hand", f"este {kind} ya está marcado como pagado el {row[2]:%d-%m-%Y}: quita esa fecha antes de registrar abonos")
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
        entrega, transfer_id = {}, None
        if fields.get("with_partner_entrega"):
            entrega = self._his_part_of(cur, lines, fields["paid_on"])
            if entrega:  # his money paid it: the entrega is registered (por confirmar) and split onto what it paid, in this same transaction
                transfer_id = self._record_entrega(cur, operator, fields, receipt_id, entrega)
        out = []
        for x in lines:
            part = entrega.get(x["subject_id"]) if x["subject_kind"] == "purchase_document" else None
            cur.execute("insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, finance_document_id, recorded_by_operator_id, "
                        "partner_transfer_id, partner_entrega_clp) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) returning id::text",
                        (group, x["subject_kind"], x["subject_id"], fields["paid_on"], x["amount_clp"], fields["paid_by"], fields["finance_document_id"],
                         operator.operator_id, transfer_id if part else None, part))
            out.append({**x, "id": cur.fetchone()[0]})
        self._append_event(cur, aggregate_kind="row_payment", aggregate_id=group, event_type="row_payment.added",
                           payload={"paid_on": fields["paid_on"].isoformat(), "paid_by": fields["paid_by"], "lines": [
                               {"subject_kind": x["subject_kind"], "subject_id": x["subject_id"], "amount_clp": x["amount_clp"]} for x in out],
                               "finance_document_id": fields["finance_document_id"], "note": fields["note"],
                               **({"partner_transfer_id": transfer_id, "entrega_clp": sum(entrega.values())} if fields.get("with_partner_entrega") else {})},
                           operator=operator, receipt_id=receipt_id)
        res = {"command": ADD_ROW_PAYMENT, "payment_group": group, "payments": out, "event_type": "row_payment.added"}
        if fields.get("with_partner_entrega"):
            res |= {"partner_transfer_id": transfer_id, "entrega_clp": sum(entrega.values())}
        return res

    @staticmethod
    def _his_part_of(cur: Any, lines: list[dict[str, Any]], paid_on: Any) -> dict[str, int]:
        """For each purchase document of a payment made with Sebastián's money, the pesos of his entrega this payment adds: the payment less what he had
        put in for that document without a payment yet (an entrega already split onto it), so nothing is counted twice. Documents with nothing to add are left out."""
        part: dict[str, int] = {}
        for x in lines:
            if x["subject_kind"] != "purchase_document":
                continue
            cur.execute("select coalesce(sum(a.amount_clp), 0) from crm.partner_transfer_allocation a join crm.partner_transfer t on t.id = a.transfer_id "
                        "where a.purchase_document_id = %s and a.removed_at is null and t.removed_at is null and t.partner = 'partner_b' and t.direction = 'in'", (x["subject_id"],))
            put = int(cur.fetchone()[0])
            cur.execute("select coalesce(sum(amount), 0) from crm.row_payment where subject_kind = 'purchase_document' and subject_id = %s and paid_by = 'partner_b' and removed_at is null",
                        (x["subject_id"],))
            paid_before = int(cur.fetchone()[0])
            new = x["amount_clp"] - max(0, put - paid_before)
            if new > 0:
                part[x["subject_id"]] = new
        return part

    def _record_entrega(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str, parts: dict[str, int]) -> str:
        """His entrega for a payment: paid to the supplier, por confirmar (the other person confirms it), split onto the documents it paid."""
        transfer = self._upsert_partner_transfer(cur, operator, {
            "transfer_id": None, "expected_version": None, "partner": "partner_b", "direction": "in", "transferred_on": fields["paid_on"],
            "amount_clp": sum(parts.values()), "paid_to": "proveedor", "transfer_notes": "Pago de facturas de compra con plata de Sebastián",
            "confirm_duplicate": True, "before_start": None, "note": fields["note"]}, receipt_id)
        self._allocate_partner_transfer(cur, operator, {
            "transfer_id": transfer["transfer_id"], "expected_version": transfer["version"], "note": fields["note"],
            "allocations": [{"amount_clp": v, "supplier_order_id": None, "purchase_document_id": k, "expense_id": None, "opportunity_id": None,
                             "is_retiro": False, "note": None} for k, v in parts.items()]}, receipt_id)
        return transfer["transfer_id"]

    def _entrega_of(self, cur: Any, rows: list[tuple]) -> tuple[dict[str, Any], dict[str, int]] | None:
        """The transfer a payment's rows recorded and what it must still hold (document → pesos); None when they recorded none."""
        tids = {r[0] for r in rows if r[0]}
        if not tids:
            return None
        (tid,) = tids  # one payment records one entrega
        want: dict[str, int] = {}
        for r in rows:
            if r[0]:
                want[r[2]] = want.get(r[2], 0) + int(r[1])
        return self._transfer(cur, tid), want

    def _undo_entrega(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str, rows: list[tuple]) -> None:
        """Remove the entrega a payment recorded, with its split. Refused when someone changed that split since (a person decides what to do with it)."""
        found = self._entrega_of(cur, rows)
        if found is None or found[0]["removed_at"] is not None:
            return
        t, want = found
        cur.execute("select purchase_document_id::text, coalesce(sum(amount_clp), 0)::bigint from crm.partner_transfer_allocation "
                    "where transfer_id = %s and removed_at is null group by purchase_document_id", (t["id"],))
        have = {k: int(v) for k, v in cur.fetchall()}
        if int(t["amount_clp"]) != sum(want.values()):
            raise CommandRefused(409, "payment_entrega_changed", "la entrega de este pago cambió de monto: corrígela o quítala a mano antes de quitar el pago")
        if have and have != want:
            raise CommandRefused(409, "payment_entrega_changed", "la entrega de este pago ya se repartió de otra forma: déjala como estaba (o vacía su reparto) antes de quitar el pago")
        if have:
            version = self._allocate_partner_transfer(cur, operator, {"transfer_id": t["id"], "expected_version": int(t["version"]), "allocations": [], "note": fields["note"]}, receipt_id)["version"]
        else:
            version = t["version"]
        self._remove_partner_transfer(cur, operator, {"transfer_id": t["id"], "expected_version": int(version), "reason": fields["note"], "note": fields["note"]}, receipt_id)

    def _redo_entrega(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str, rows: list[tuple]) -> None:
        """The inverse of `_undo_entrega`: bring the transfer and its split back."""
        found = self._entrega_of(cur, rows)
        if found is None:
            return
        t, want = found
        version = int(t["version"])
        if t["removed_at"] is not None:
            version = self._restore_partner_transfer(cur, operator, {"transfer_id": t["id"], "expected_version": version, "note": fields["note"]}, receipt_id)["version"]
        elif int(t["allocated"]):
            return  # someone brought it back by hand: nothing to do
        self._allocate_partner_transfer(cur, operator, {
            "transfer_id": t["id"], "expected_version": int(version), "note": fields["note"],
            "allocations": [{"amount_clp": v, "supplier_order_id": None, "purchase_document_id": k, "expense_id": None, "opportunity_id": None,
                             "is_retiro": False, "note": None} for k, v in want.items()]}, receipt_id)

    def _remove_row_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select id::text, subject_kind, subject_id::text, amount, removed_at is not null, paid_on, partner_transfer_id::text, partner_entrega_clp "
                    "from crm.row_payment where payment_group = %s order by subject_kind, subject_id for update", (fields["payment_group"],))
        rows = cur.fetchall()
        if not rows:
            raise CommandRefused(404, "payment_not_found", "no such payment")
        if all(r[4] for r in rows):
            raise CommandRefused(409, "payment_already_removed", "this payment was already removed")
        live = [r for r in rows if not r[4]]
        self._undo_entrega(cur, operator, fields, receipt_id, [(r[6], r[7], r[2]) for r in live])
        cur.execute("update crm.row_payment set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s where payment_group = %s and removed_at is null",
                    (operator.operator_id, fields["note"], fields["payment_group"]))
        self._append_event(cur, aggregate_kind="row_payment", aggregate_id=fields["payment_group"], event_type="row_payment.removed",
                           payload={"paid_on": live[0][5].isoformat(), "lines": [{"subject_kind": r[1], "subject_id": r[2], "amount_clp": int(r[3])} for r in live],
                                    "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_ROW_PAYMENT, "payment_group": fields["payment_group"], "removed": len(live), "event_type": "row_payment.removed"}

    def _restore_row_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select id::text, subject_kind, subject_id::text, amount, removed_at is not null, paid_on, paid_by, partner_transfer_id::text, partner_entrega_clp "
                    "from crm.row_payment where payment_group = %s order by subject_kind, subject_id for update", (fields["payment_group"],))
        rows = cur.fetchall()
        if not rows:
            raise CommandRefused(404, "payment_not_found", "no such payment")
        removed = [r for r in rows if r[4]]
        if not removed:
            raise CommandRefused(409, "payment_not_removed", "this payment is not removed")
        for r in removed:  # it must still fit: the row may have been paid some other way since
            cur.execute(self._ROW_TOTALS[r[1]], (r[2],))
            row = cur.fetchone()
            if row is None or row[1]:
                raise CommandRefused(409, f"{r[1]}_removed", "the row of this payment was removed: restore it first")
            if row[2] is not None:
                raise CommandRefused(409, "row_paid_by_hand", "esta fila ya está marcada como pagada a mano: quita esa fecha antes de devolver el abono")
            cur.execute("select coalesce(sum(amount), 0) from crm.row_payment where subject_kind = %s and subject_id = %s and removed_at is null", (r[1], r[2]))
            if int(cur.fetchone()[0]) + int(r[3]) > int(row[0]):
                raise CommandRefused(409, "payment_exceeds_row", "the row has been paid since: this payment no longer fits")
        cur.execute("update crm.row_payment set removed_at = null, removed_by_operator_id = null, remove_reason = null where payment_group = %s and removed_at is not null",
                    (fields["payment_group"],))
        self._redo_entrega(cur, operator, fields, receipt_id, [(r[7], r[8], r[2]) for r in removed])
        self._append_event(cur, aggregate_kind="row_payment", aggregate_id=fields["payment_group"], event_type="row_payment.added",
                           payload={"restored": True, "paid_on": removed[0][5].isoformat(), "paid_by": removed[0][6], "lines": [
                               {"subject_kind": r[1], "subject_id": r[2], "amount_clp": int(r[3])} for r in removed], "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_ROW_PAYMENT, "payment_group": fields["payment_group"], "restored": len(removed), "event_type": "row_payment.added"}

    def _convert_payment_to_payout(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        """N5: a client payment of the whole invoice, dated after the cession, is most likely the factor's settlement (the client pays the factor)."""
        cur.execute("select p.id::text, p.invoice_id::text, p.amount, p.paid_on, p.removed_at, i.total_amount from crm.invoice_payment p "
                    "join crm.invoice i on i.id = p.invoice_id where p.id = %s for update of p", (fields["payment_id"],))
        p = cur.fetchone()
        if p is None:
            raise CommandRefused(404, "payment_not_found", "no such payment")
        if p[4] is not None:
            raise CommandRefused(409, "payment_removed", "this payment was already removed")
        cur.execute("select id::text from crm.invoice_cession where invoice_id = %s and removed_at is null for update", (p[1],))
        ces = cur.fetchone()
        if ces is None:
            raise CommandRefused(409, "invoice_not_ceded", "this invoice is not ceded: a payment on it is a normal client payment")
        c = self._lock_cession(cur, ces[0])
        if int(p[2]) != int(p[5]) or p[3] < c[2]:
            raise CommandRefused(409, "payment_not_a_settlement", "only a payment of the whole invoice dated on or after the cession can be the factor's settlement")
        cur.execute("select count(*) from crm.invoice_cession_payout where cession_id = %s and removed_at is null", (c[0],))
        if cur.fetchone()[0]:
            raise CommandRefused(409, "cession_has_payouts", "this cession already has a settlement recorded")
        cur.execute("update crm.invoice_payment set removed_at = now(), removed_by_operator_id = %s where id = %s", (operator.operator_id, p[0]))
        out = self._record_cession_payout(cur, operator, {"cession_id": c[0], "paid_on": p[3], "amount_received": int(p[2]), "retained_amount": 0,
                                                          "finance_document_id": None, "kind": "payout",
                                                          "note": fields["note"]}, receipt_id)
        # the removed client payment keeps its trace: the invoice's own history says where its pesos went
        self._append_event(cur, aggregate_kind="invoice", aggregate_id=p[1], event_type="invoice.unpaid",
                           payload={"payment_id": p[0], "amount": int(p[2]), "converted_to_payout": out["payout_id"], "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {**out, "command": CONVERT_PAYMENT_TO_PAYOUT, "payment_id": p[0], "event_type": "invoice_cession.payout_recorded"}

    def _cede_invoice(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["ceded_on"])
        cur.execute("select doc_type, folio, total_amount, version, issued_on from crm.invoice where id = %s for update", (fields["invoice_id"],))
        inv = cur.fetchone()
        if inv is None:
            raise CommandRefused(404, "invoice_not_found", "no such invoice")
        doc_type, folio, total, version, issued_on = inv
        if int(version) != fields["expected_version"]:
            raise _stale("invoice", fields["expected_version"], int(version))
        if doc_type not in (33, 34):
            raise CommandRefused(409, "invoice_not_cedable", "only a factura is ceded, not a nota de crédito or de débito")
        cur.execute("select coalesce(sum(total_amount), 0) from crm.invoice where doc_type = 61 and reference_doc_type = %s and reference_folio = %s", (doc_type, folio))
        if int(cur.fetchone()[0]) >= int(total):
            raise CommandRefused(409, "invoice_annulled", "this invoice is annulled by a nota de crédito")
        cur.execute("select id::text from crm.invoice_cession where invoice_id = %s and removed_at is null", (fields["invoice_id"],))
        if (live := cur.fetchone()) is not None:
            raise CommandRefused(409, "invoice_already_ceded", f"this invoice is already ceded ({live[0]}); undo that cession first")
        if fields["ceded_on"] < issued_on:
            raise CommandRefused(409, "cession_before_invoice", "the cession cannot be before the invoice was issued")
        amount = fields["amount_ceded"] or int(total)
        if amount > int(total):
            raise CommandRefused(409, "amount_exceeds_invoice", f"the amount ceded (${amount:,}) is more than the invoice total (${int(total):,})".replace(",", "."))
        cur.execute("insert into crm.invoice_cession (invoice_id, ceded_on, factor_name, factor_rut, amount_ceded, created_by_operator_id) "
                    "values (%s, %s, %s, %s, %s, %s) returning id::text, version",
                    (fields["invoice_id"], fields["ceded_on"], fields["factor_name"], fields["factor_rut"], amount, operator.operator_id))
        cession_id, v = cur.fetchone()
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=cession_id, event_type="invoice_cession.ceded",
                           payload={"invoice_id": fields["invoice_id"], "folio": int(folio), "ceded_on": fields["ceded_on"].isoformat(),
                                    "factor_name": fields["factor_name"], "amount_clp": amount, "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": CEDE_INVOICE, "cession_id": cession_id, "version": int(v), "amount_ceded": amount, "event_type": "invoice_cession.ceded"}

    def _lock_cession(self, cur: Any, cession_id: str) -> tuple[Any, ...]:
        cur.execute("select id::text, invoice_id::text, ceded_on, amount_ceded, version, removed_at from crm.invoice_cession where id = %s for update", (cession_id,))
        c = cur.fetchone()
        if c is None:
            raise CommandRefused(404, "cession_not_found", "no such cession")
        if c[5] is not None:
            raise CommandRefused(409, "cession_removed", "this cession was undone")
        return c

    def _undo_invoice_cession(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        c = self._lock_cession(cur, fields["cession_id"])
        if int(c[4]) != fields["expected_version"]:
            raise _stale("cession", fields["expected_version"], int(c[4]))
        cur.execute("select count(*) from crm.invoice_cession_payout where cession_id = %s and removed_at is null", (c[0],))
        if (n := cur.fetchone()[0]):
            raise CommandRefused(409, "cession_has_payouts", f"this cession has {n} recorded payout(s): remove them first", {"payouts": int(n)})
        cur.execute("update crm.invoice_cession set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s, version = version + 1 where id = %s returning version",
                    (operator.operator_id, fields["note"], c[0]))
        v = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=c[0], event_type="invoice_cession.undone",
                           payload={"invoice_id": c[1], "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": UNDO_INVOICE_CESSION, "cession_id": c[0], "version": int(v), "event_type": "invoice_cession.undone"}

    def _record_cession_payout(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["paid_on"])
        c = self._lock_cession(cur, fields["cession_id"])
        if fields["paid_on"] < c[2]:
            raise CommandRefused(409, "payout_before_cession", "the factor cannot have paid before the invoice was ceded")
        cur.execute("select coalesce(sum(amount_received + retained_amount) filter (where kind = 'payout'), 0), "
                    "coalesce(sum(retained_amount) filter (where kind = 'payout'), 0), coalesce(sum(amount_received) filter (where kind = 'release'), 0) "
                    "from crm.invoice_cession_payout where cession_id = %s and removed_at is null", (c[0],))
        settled, retained, released = (int(x) for x in cur.fetchone())
        if fields["kind"] == "payout":
            if settled + fields["amount_received"] + fields["retained_amount"] > int(c[3]):
                raise CommandRefused(409, "payout_exceeds_cession", "what the factor paid plus what it retains is more than the amount ceded",
                                     {"amount_ceded": int(c[3]), "already_settled": settled})
        else:
            if fields["amount_received"] > retained - released:
                raise CommandRefused(409, "release_exceeds_retention", f"the factor only holds ${retained - released:,} back".replace(",", "."),
                                     {"retention_clp": retained - released})
        if fields["finance_document_id"]:
            cur.execute("select subject_kind, subject_id::text from crm.finance_document where id = %s and removed_at is null", (fields["finance_document_id"],))
            doc = cur.fetchone()
            if doc is None:
                raise CommandRefused(404, "document_not_found", "no such document")
            if (doc[0], doc[1]) not in (("invoice_cession", c[0]), ("invoice", c[1])):
                raise CommandRefused(409, "document_not_on_cession", "the document is attached to another row: attach it to the cession or its invoice first")
        cur.execute("insert into crm.invoice_cession_payout (cession_id, kind, paid_on, amount_received, retained_amount, finance_document_id, recorded_by_operator_id) "
                    "values (%s, %s, %s, %s, %s, %s, %s) returning id::text",
                    (c[0], fields["kind"], fields["paid_on"], fields["amount_received"], fields["retained_amount"], fields["finance_document_id"], operator.operator_id))
        payout_id = cur.fetchone()[0]
        event = "invoice_cession.payout_recorded" if fields["kind"] == "payout" else "invoice_cession.release_recorded"
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=c[0], event_type=event,
                           payload={"invoice_id": c[1], "payout_id": payout_id, "paid_on": fields["paid_on"].isoformat(), "amount_clp": fields["amount_received"],
                                    "retained_amount": fields["retained_amount"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RECORD_CESSION_PAYOUT if fields["kind"] == "payout" else RECORD_CESSION_RELEASE, "payout_id": payout_id, "cession_id": c[0], "event_type": event}

    def _remove_cession_payout(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        # The cession is locked first (as `record-cession-payout` does), so a release and the removal of the payout it rests on take turns.
        cur.execute("select cession_id::text from crm.invoice_cession_payout where id = %s", (fields["payout_id"],))
        if (owner := cur.fetchone()) is not None:
            cur.execute("select 1 from crm.invoice_cession where id = %s for update", (owner[0],))
        cur.execute("select p.id::text, p.cession_id::text, p.kind, p.retained_amount, p.removed_at, c.invoice_id::text from crm.invoice_cession_payout p "
                    "join crm.invoice_cession c on c.id = p.cession_id where p.id = %s for update of p", (fields["payout_id"],))
        p = cur.fetchone()
        if p is None:
            raise CommandRefused(404, "payout_not_found", "no such payout")
        if p[4] is not None:
            raise CommandRefused(409, "payout_already_removed", "this payout was already removed")
        if p[2] == "payout":
            cur.execute("select coalesce(sum(retained_amount) filter (where kind = 'payout' and id <> %s), 0), coalesce(sum(amount_received) filter (where kind = 'release'), 0) "
                        "from crm.invoice_cession_payout where cession_id = %s and removed_at is null", (p[0], p[1]))
            retained, released = (int(x) for x in cur.fetchone())
            if released > retained:
                raise CommandRefused(409, "payout_has_releases", "a release of its retention is recorded: remove the release first")
        cur.execute("update crm.invoice_cession_payout set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s where id = %s",
                    (operator.operator_id, fields["note"], p[0]))
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=p[1], event_type="invoice_cession.payout_removed",
                           payload={"invoice_id": p[5], "payout_id": p[0], "kind": p[2], "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_CESSION_PAYOUT, "payout_id": p[0], "event_type": "invoice_cession.payout_removed"}

    def _restore_finance_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute(f"select {_DOCUMENT_COLUMNS} from crm.finance_document d where d.id = %s for update", (fields["document_id"],))
        document = self._row(cur)
        if document is None:
            raise CommandRefused(404, "document_not_found", "no such document")
        if document["removed_at"] is None:
            raise CommandRefused(409, "document_not_removed", "this document is not removed")
        self.check_subject(cur, document["subject_kind"], document["subject_id"], lock=True)  # not onto a row that is gone
        cur.execute(f"update crm.finance_document d set removed_at = null, removed_by_operator_id = null, remove_reason = null "
                    f"where d.id = %s returning {_DOCUMENT_COLUMNS}", (fields["document_id"],))
        document = self._row(cur)
        self._append_event(
            cur, aggregate_kind="finance_document", aggregate_id=document["document_id"], event_type="finance_document.restored",
            payload={"subject_kind": document["subject_kind"], "subject_id": document["subject_id"], "note": fields["note"]},
            operator=operator, receipt_id=receipt_id)
        return {"command": RESTORE_FINANCE_DOCUMENT, "document": _iso(document)}

    @staticmethod
    def check_subject(cur: Any, kind: str, subject_id: str, lock: bool = False) -> None:
        """The row a document attaches to exists and is not removed (404 / 409); also the route's check BEFORE it stores the object."""
        removed = "removed_at is not null" if kind in (*_SOFT_REMOVED, "partner_transfer") else "false"
        # lock = a command: a removal committing between this check and the insert waits for it (the route's read-only check cannot lock)
        cur.execute(f"select {removed} from {SUBJECT_TABLES[kind]} where id = %s{' for share' if lock else ''}", (subject_id,))
        found = cur.fetchone()
        if found is None:
            raise CommandRefused(404, "subject_not_found", f"no such {kind.replace('_', ' ')}")
        if found[0]:
            raise CommandRefused(409, "subject_removed", f"this {kind.replace('_', ' ')} was removed: a document is not attached to it")

    def _attach_finance_document(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        kind, subject_id = fields["subject_kind"], fields["subject_id"]
        self.check_subject(cur, kind, subject_id, lock=True)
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
        cur.execute("select supplier_name, currency, amount_clp, opportunity_id::text, removed_at from crm.supplier_order where id = %s for share", (fields["supplier_order_id"],))
        order = cur.fetchone()
        if order is None:
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        if order[4] is not None:
            raise CommandRefused(409, "supplier_order_removed", "this supplier order was removed: restore it before linking a document")
        cur.execute("select doc_type, supplier_name, net_amount, vat_recoverable from crm.purchase_document where id = %s", (fields["purchase_document_id"],))
        doc = cur.fetchone()
        if doc is None:
            raise CommandRefused(404, "purchase_document_not_found", "no such purchase document")
        if fields["kind"] != "distinta":
            self._check_linkable(cur, fields, order[:4], doc)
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

    def _upsert_supplier_payee(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select id::text, version, details from crm.supplier_payee where supplier_key = %s for update", (fields["supplier_key"],))
        found = cur.fetchone()
        if found is None:
            cur.execute("insert into crm.supplier_payee (supplier_key, details, created_by_operator_id) values (%s, %s, %s) returning id::text, version",
                        (fields["supplier_key"], fields["details"], operator.operator_id))
            payee_id, version = cur.fetchone()
            before = None
        else:
            payee_id, before = found[0], found[2]
            if fields["expected_version"] != int(found[1]):
                raise _stale("supplier payee", fields["expected_version"] or 0, int(found[1]))
            cur.execute("update crm.supplier_payee set details = %s, version = version + 1, updated_at = now(), updated_by_operator_id = %s "
                        "where id = %s returning version", (fields["details"], operator.operator_id, payee_id))
            version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="supplier_payee", aggregate_id=payee_id, event_type="supplier_payee.saved",
                           payload={"supplier_key": fields["supplier_key"], "before": before, "after": fields["details"], "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": UPSERT_SUPPLIER_PAYEE, "payee_id": payee_id, "version": int(version), "event_type": "supplier_payee.saved"}

    def _pay_orders_by_partner(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        ids = fields["order_ids"]
        cur.execute("select id from crm.supplier_order where id = any(%s::uuid[]) order by id for update", (ids,))  # one lock order for every caller
        cur.execute("select so.id::text as id, so.version, so.opportunity_id::text as opportunity_id, so.quote_id::text as quote_id, so.supplier_name, "
                    "so.ordered_on, so.amount_original, so.currency, so.amount_clp, so.expected_arrival_on, so.received_on, so.notes, so.removed_at, "
                    f"{order_paid_on('so')} as paid_on, exists (select 1 from crm.row_payment rp where rp.subject_kind = 'supplier_order' "
                    "and rp.subject_id = so.id and rp.removed_at is null) as has_payments from crm.supplier_order so where so.id = any(%s::uuid[])", (ids,))
        names = [d.name for d in cur.description]
        found = {r[0]: dict(zip(names, r, strict=True)) for r in cur.fetchall()}
        if len(found) != len(ids):
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        orders = [found[i] for i in ids]
        for o in orders:
            if o["removed_at"] is not None:
                raise CommandRefused(409, "supplier_order_removed", f"el pedido {o['supplier_name']} fue quitado")
            if o["paid_on"] is not None:
                raise CommandRefused(409, "supplier_order_paid", f"el pedido {o['supplier_name']} ya está pagado el {o['paid_on']:%d-%m-%Y}")
            if o["has_payments"]:
                raise CommandRefused(409, "supplier_order_has_payments", f"el pedido {o['supplier_name']} tiene abonos: regístralo en Gastos")
            if not o["amount_clp"]:
                raise CommandRefused(409, "row_has_no_total", f"el pedido {o['supplier_name']} no tiene monto en pesos")
            self.refuse_if_it_holds_a_split(cur, "supplier_order_id", o["id"], "supplier_order")  # one entrega per order: never paid twice
        shares = split_payment(fields["amount_clp"], [(o["currency"].upper(), int(o["amount_clp"])) for o in orders], fields["paid_to"])
        transfer = self._upsert_partner_transfer(cur, operator, {
            "transfer_id": None, "expected_version": None, "partner": "partner_b", "direction": "in", "transferred_on": fields["transferred_on"],
            "amount_clp": fields["amount_clp"], "paid_to": fields["paid_to"], "transfer_notes": fields["transfer_notes"],
            "confirm_duplicate": False, "before_start": None, "note": fields["note"]}, receipt_id)
        split = self._allocate_partner_transfer(cur, operator, {
            "transfer_id": transfer["transfer_id"], "expected_version": transfer["version"], "note": fields["note"],
            "allocations": [{"amount_clp": s, "supplier_order_id": o["id"], "purchase_document_id": None, "expense_id": None,
                             "opportunity_id": None, "is_retiro": False, "note": None} for o, s in zip(orders, shares, strict=True) if s]}, receipt_id)
        if fields["paid_to"] == "proveedor":
            for o, s in zip(orders, shares, strict=True):  # what he paid IS the order's cost in pesos: the estimate is replaced
                self._upsert_supplier_order(cur, operator, {
                    "order_id": o["id"], "expected_version": int(o["version"]), "opportunity_id": o["opportunity_id"], "quote_id": o["quote_id"],
                    "supplier_name": o["supplier_name"], "ordered_on": o["ordered_on"], "paid_on": fields["transferred_on"],
                    "amount_original": o["amount_original"], "currency": o["currency"], "amount_clp": s, "expected_arrival_on": o["expected_arrival_on"],
                    "received_on": o["received_on"], "order_notes": o["notes"], "paid_by_said": True, "paid_by": "partner_b", "is_estimate": False, "note": fields["note"]}, receipt_id)
        return {"command": PAY_ORDERS_BY_PARTNER, "transfer_id": transfer["transfer_id"], "version": split["version"],
                "event_type": "partner_transfer.registered", "orders": [{"order_id": o["id"], "amount_clp": s} for o, s in zip(orders, shares, strict=True)]}


def split_payment(amount: int, orders: list[tuple[str, int]], paid_to: str) -> list[int]:
    """The pesos of one payment for each (currency, owed pesos) order, in order. Paid to us (`empresa`): each order what it owes (more money
    stays unassigned), or less money split by what each owes. Paid to the supplier (`proveedor`): a peso order exactly what it owes, the
    foreign ones the rest, split by what each owes; the last one closes the sum to the peso."""
    owed = sum(o for _, o in orders)
    if paid_to == "empresa" and amount >= owed:
        return [o for _, o in orders]
    if paid_to == "empresa":
        return _by_weight(amount, [o for _, o in orders])
    pesos = sum(o for c, o in orders if c == "CLP")
    foreign = [o for c, o in orders if c != "CLP"]
    rest = amount - pesos
    if rest < 0 or (not foreign and rest):
        raise CommandRefused(422, "amount_not_owed", f"los pedidos en pesos se pagan exactos (${pesos:,}); el monto no calza".replace(",", "."))
    shares = _by_weight(rest, foreign) if foreign else []  # peso orders only: nothing left to split
    if shares and min(shares) < 1:  # an order paid «directly» with $0 would be marked paid at no cost
        raise CommandRefused(422, "amount_not_owed", "el monto es muy chico para repartirlo entre los pedidos")
    split = iter(shares)
    return [o if c == "CLP" else next(split) for c, o in orders]


def _by_weight(amount: int, weights: list[int]) -> list[int]:
    total = sum(weights)
    parts = [amount * w // total for w in weights[:-1]]
    return [*parts, amount - sum(parts)]

