"""The finance facts a person types that had no home before `20261228100000_slice9_finance_facts.sql`: the bank balance, a Tesorería
agreement with its instalments, the two days of a cession (the client must pay the factor; the client did), and an assumed pay day of a
supplier order. Each command has its inverse (`remove-*`, or the same command with the old value), one append-only event, and refuses on a
stale version the way its siblings do. `FactCommands` is a mixin of `FinanceCommandRepository` (`repository.py`)."""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import (
    RECORD_BANK_BALANCE,
    RECORD_CESSION_CLIENT_PAYMENT,
    RECORD_TGR_AGREEMENT,
    RECORD_TGR_GIRO_TOTALS,
    RECORD_TGR_INSTALMENT_PAYMENT,
    REMOVE_BANK_BALANCE,
    REMOVE_CESSION_CLIENT_PAYMENT,
    REMOVE_TGR_AGREEMENT,
    REMOVE_TGR_INSTALMENT_PAYMENT,
    SET_ASSUMED_PAY_ON,
    SET_IMPORT_ESTIMATE,
    SET_CESSION_CLIENT_DUE,
)
from origenlab_api.v2.identity import OperatorIdentity


def _stale(kind: str, expected: int, found: int) -> CommandRefused:
    return CommandRefused(409, "stale_version", f"this {kind} changed since it was shown to you (you saw version {expected}, it is at {found}); re-read it")


def _day(d: Any) -> str | None:
    return d.isoformat() if d is not None else None


class FactCommands:
    # ── bank balance ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    def _record_bank_balance(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["read_on"])
        cur.execute("select pg_advisory_xact_lock(hashtextextended('bank_balance', 0))")
        cur.execute("select id::text from crm.bank_balance where read_on = %s and lower(account) = lower(%s) and removed_at is null", (fields["read_on"], fields["account"]))
        if (live := cur.fetchone()) is not None:
            raise CommandRefused(409, "bank_balance_exists", f"there is already a reading of «{fields['account']}» for that day ({live[0]}): remove it first", {"balance_id": live[0]})
        cur.execute("insert into crm.bank_balance (read_on, account, amount_clp, note, recorded_by_operator_id) values (%s, %s, %s, %s, %s) returning id::text",
                    (fields["read_on"], fields["account"], fields["amount_clp"], fields["balance_note"], operator.operator_id))
        balance_id = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="bank_balance", aggregate_id=balance_id, event_type="bank_balance.recorded",
                           payload={"read_on": fields["read_on"].isoformat(), "account": fields["account"], "amount_clp": fields["amount_clp"],
                                    "balance_note": fields["balance_note"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RECORD_BANK_BALANCE, "balance_id": balance_id, "event_type": "bank_balance.recorded"}

    def _remove_bank_balance(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select read_on, account, amount_clp, removed_at from crm.bank_balance where id = %s for update", (fields["balance_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "bank_balance_not_found", "no such bank balance")
        if row[3] is not None:
            raise CommandRefused(409, "bank_balance_removed", "this reading was already removed")
        cur.execute("update crm.bank_balance set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s where id = %s", (operator.operator_id, fields["note"], fields["balance_id"]))
        self._append_event(cur, aggregate_kind="bank_balance", aggregate_id=fields["balance_id"], event_type="bank_balance.removed",
                           payload={"before": {"read_on": _day(row[0]), "account": row[1], "amount_clp": int(row[2])}, "after": None, "reason": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_BANK_BALANCE, "balance_id": fields["balance_id"], "event_type": "bank_balance.removed"}

    # ── Tesorería agreements ─────────────────────────────────────────────────────────────────────────────────────────────────
    def _record_tgr_agreement(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["agreed_on"])
        cur.execute("select pg_advisory_xact_lock(hashtextextended('tgr_agreement', 0))")
        cur.execute("select id::text from crm.tgr_agreement where resolution = %s and removed_at is null", (fields["resolution"],))
        if (live := cur.fetchone()) is not None:
            raise CommandRefused(409, "tgr_agreement_exists", f"the agreement of resolution {fields['resolution']} is already recorded ({live[0]}): remove it first", {"agreement_id": live[0]})
        cur.execute("insert into crm.tgr_agreement (resolution, agreed_on, giro_folios, total_clp, has_condonacion, note, created_by_operator_id) "
                    "values (%s, %s, %s::bigint[], %s, %s, %s, %s) returning id::text",
                    (fields["resolution"], fields["agreed_on"], fields["giro_folios"], fields["total_clp"], fields["has_condonacion"], fields["agreement_note"], operator.operator_id))
        agreement_id = cur.fetchone()[0]
        ids = []
        for i in fields["instalments"]:
            cur.execute("insert into crm.tgr_agreement_instalment (agreement_id, number, due_on, amount_clp, created_by_operator_id) values (%s, %s, %s, %s, %s) returning id::text",
                        (agreement_id, i["number"], i["due_on"], i["amount_clp"], operator.operator_id))
            ids.append(cur.fetchone()[0])
        self._append_event(cur, aggregate_kind="tgr_agreement", aggregate_id=agreement_id, event_type="tgr_agreement.recorded",
                           payload={"resolution": fields["resolution"], "agreed_on": fields["agreed_on"].isoformat(), "giro_folios": fields["giro_folios"],
                                    "total_clp": fields["total_clp"], "has_condonacion": fields["has_condonacion"], "instalments": len(ids), "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": RECORD_TGR_AGREEMENT, "agreement_id": agreement_id, "instalment_ids": ids, "event_type": "tgr_agreement.recorded"}

    def _remove_tgr_agreement(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select resolution, total_clp, removed_at from crm.tgr_agreement where id = %s for update", (fields["agreement_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "tgr_agreement_not_found", "no such agreement")
        if row[2] is not None:
            raise CommandRefused(409, "tgr_agreement_removed", "this agreement was already removed")
        cur.execute("select count(*) from crm.tgr_agreement_instalment where agreement_id = %s and paid_on is not null", (fields["agreement_id"],))
        if (n := cur.fetchone()[0]):
            raise CommandRefused(409, "tgr_agreement_has_payments", f"{n} instalment(s) are marked paid: unmark them first", {"paid": int(n)})
        cur.execute("update crm.tgr_agreement set removed_at = now(), removed_by_operator_id = %s, remove_reason = %s where id = %s", (operator.operator_id, fields["note"], fields["agreement_id"]))
        self._append_event(cur, aggregate_kind="tgr_agreement", aggregate_id=fields["agreement_id"], event_type="tgr_agreement.removed",
                           payload={"before": {"resolution": row[0], "total_clp": int(row[1])}, "after": None, "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_TGR_AGREEMENT, "agreement_id": fields["agreement_id"], "event_type": "tgr_agreement.removed"}

    def _record_tgr_giro_totals(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["read_on"])
        cur.execute("select pg_advisory_xact_lock(hashtextextended('tax_giro', 0))")
        event_ids: list[str] = []
        for g in fields["giros"]:
            cur.execute("select id::text, tgr_total_clp, tgr_read_on from crm.tax_giro where folio = %s for update", (g["folio"],))
            row = cur.fetchone()
            if row is None:
                raise CommandRefused(404, "giro_not_found", f"no giro with folio {g['folio']} is stored: the SII read must bring it first", {"folio": g["folio"]})
            if row[2] is not None and fields["read_on"] < row[2]:
                raise CommandRefused(409, "tgr_read_older", f"a Tesorería read of {row[2].isoformat()} is already stored for giro {g['folio']}; this one is older", {"folio": g["folio"]})
            cur.execute("update crm.tax_giro set tgr_total_clp = %s, tgr_read_on = %s where id = %s", (g["total_clp"], fields["read_on"], row[0]))
            event_ids.append(self._append_event(cur, aggregate_kind="tax_giro", aggregate_id=row[0], event_type="tax_giro.tgr_total_read",
                                                payload={"folio": g["folio"], "before": None if row[1] is None else {"total_clp": int(row[1]), "read_on": _day(row[2])},
                                                         "after": {"total_clp": g["total_clp"], "read_on": fields["read_on"].isoformat()}, "note": fields["note"]},
                                                operator=operator, receipt_id=receipt_id))
        return {"command": RECORD_TGR_GIRO_TOTALS, "read_on": fields["read_on"].isoformat(), "folios": [g["folio"] for g in fields["giros"]], "event_ids": event_ids}

    def _lock_instalment(self, cur: Any, fields: dict[str, Any]) -> tuple[Any, ...]:
        cur.execute("select i.agreement_id::text, i.number, i.due_on, i.version, i.paid_on, i.paid_amount_clp, a.removed_at "
                    "from crm.tgr_agreement_instalment i join crm.tgr_agreement a on a.id = i.agreement_id where i.id = %s for update of i", (fields["instalment_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "tgr_instalment_not_found", "no such instalment")
        if row[6] is not None:
            raise CommandRefused(409, "tgr_agreement_removed", "the agreement of this instalment was removed")
        if int(row[3]) != fields["expected_version"]:
            raise _stale("instalment", fields["expected_version"], int(row[3]))
        return row

    def _record_tgr_instalment_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["paid_on"])
        row = self._lock_instalment(cur, fields)
        if row[4] is not None:
            raise CommandRefused(409, "instalment_already_paid", "this instalment is already marked paid: unmark it first")
        cur.execute("update crm.tgr_agreement_instalment set paid_on = %s, paid_amount_clp = %s, paid_recorded_by_operator_id = %s, paid_recorded_at = now(), version = version + 1 "
                    "where id = %s returning version", (fields["paid_on"], fields["paid_amount_clp"], operator.operator_id, fields["instalment_id"]))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="tgr_agreement", aggregate_id=row[0], event_type="tgr_agreement.instalment_paid",
                           payload={"instalment_id": fields["instalment_id"], "number": int(row[1]), "paid_on": fields["paid_on"].isoformat(),
                                    "amount_clp": fields["paid_amount_clp"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RECORD_TGR_INSTALMENT_PAYMENT, "instalment_id": fields["instalment_id"], "agreement_id": row[0], "version": int(version),
                "event_type": "tgr_agreement.instalment_paid"}

    def _remove_tgr_instalment_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        row = self._lock_instalment(cur, fields)
        if row[4] is None:
            raise CommandRefused(409, "instalment_not_paid", "this instalment is not marked paid")
        cur.execute("update crm.tgr_agreement_instalment set paid_on = null, paid_amount_clp = null, paid_recorded_by_operator_id = null, paid_recorded_at = null, "
                    "version = version + 1 where id = %s returning version", (fields["instalment_id"],))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="tgr_agreement", aggregate_id=row[0], event_type="tgr_agreement.instalment_unpaid",
                           payload={"instalment_id": fields["instalment_id"], "number": int(row[1]), "before": {"paid_on": _day(row[4]), "amount_clp": int(row[5])},
                                    "after": None, "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_TGR_INSTALMENT_PAYMENT, "instalment_id": fields["instalment_id"], "agreement_id": row[0], "version": int(version),
                "event_type": "tgr_agreement.instalment_unpaid"}

    # ── a cession's client due day and client payment ─────────────────────────────────────────────────────────────────────────
    def _lock_cession_facts(self, cur: Any, fields: dict[str, Any]) -> tuple[Any, ...]:
        cur.execute("select invoice_id::text, ceded_on, version, removed_at, client_due_on, client_paid_on from crm.invoice_cession where id = %s for update", (fields["cession_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "cession_not_found", "no such cession")
        if row[3] is not None:
            raise CommandRefused(409, "cession_removed", "this cession was undone")
        if int(row[2]) != fields["expected_version"]:
            raise _stale("cession", fields["expected_version"], int(row[2]))
        return row

    def _set_cession_client_due(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        row = self._lock_cession_facts(cur, fields)
        if fields["client_due_on"] is not None and fields["client_due_on"] < row[1]:
            raise CommandRefused(409, "due_before_cession", "the client cannot be due to pay the factor before the invoice was ceded")
        cur.execute("update crm.invoice_cession set client_due_on = %s, version = version + 1 where id = %s returning version", (fields["client_due_on"], fields["cession_id"]))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=fields["cession_id"], event_type="invoice_cession.client_due_set",
                           payload={"invoice_id": row[0], "field": "client_due_on", "before": _day(row[4]), "after": _day(fields["client_due_on"]), "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": SET_CESSION_CLIENT_DUE, "cession_id": fields["cession_id"], "version": int(version), "client_due_on": _day(fields["client_due_on"]),
                "event_type": "invoice_cession.client_due_set"}

    def _record_cession_client_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        self._not_in_future(cur, fields["paid_on"])
        row = self._lock_cession_facts(cur, fields)
        if row[5] is not None:
            raise CommandRefused(409, "client_already_paid", "the client is already marked as having paid the factor: undo that first")
        if fields["paid_on"] < row[1]:
            raise CommandRefused(409, "client_payment_before_cession", "the client cannot have paid the factor before the invoice was ceded")
        cur.execute("update crm.invoice_cession set client_paid_on = %s, client_paid_recorded_by_operator_id = %s, client_paid_recorded_at = now(), version = version + 1 "
                    "where id = %s returning version", (fields["paid_on"], operator.operator_id, fields["cession_id"]))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=fields["cession_id"], event_type="invoice_cession.client_paid",
                           payload={"invoice_id": row[0], "paid_on": fields["paid_on"].isoformat(), "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": RECORD_CESSION_CLIENT_PAYMENT, "cession_id": fields["cession_id"], "version": int(version), "event_type": "invoice_cession.client_paid"}

    def _remove_cession_client_payment(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        row = self._lock_cession_facts(cur, fields)
        if row[5] is None:
            raise CommandRefused(409, "client_not_paid", "the client is not marked as having paid the factor")
        cur.execute("update crm.invoice_cession set client_paid_on = null, client_paid_recorded_by_operator_id = null, client_paid_recorded_at = null, version = version + 1 "
                    "where id = %s returning version", (fields["cession_id"],))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="invoice_cession", aggregate_id=fields["cession_id"], event_type="invoice_cession.client_paid_undone",
                           payload={"invoice_id": row[0], "before": {"paid_on": _day(row[5])}, "after": None, "reason": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": REMOVE_CESSION_CLIENT_PAYMENT, "cession_id": fields["cession_id"], "version": int(version), "event_type": "invoice_cession.client_paid_undone"}

    # ── a supplier order's assumed pay day ────────────────────────────────────────────────────────────────────────────────────
    def _set_assumed_pay_on(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select version, removed_at, assumed_pay_on from crm.supplier_order where id = %s for update", (fields["order_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        if row[1] is not None:
            raise CommandRefused(409, "supplier_order_removed", "this supplier order was removed")
        if int(row[0]) != fields["expected_version"]:
            raise _stale("supplier order", fields["expected_version"], int(row[0]))
        cur.execute("update crm.supplier_order set assumed_pay_on = %s, version = version + 1, updated_at = now() where id = %s returning version", (fields["assumed_pay_on"], fields["order_id"]))
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="supplier_order", aggregate_id=fields["order_id"], event_type="supplier_order.updated",
                           payload={"field": "assumed_pay_on", "before": _day(row[2]), "after": _day(fields["assumed_pay_on"]), "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        return {"command": SET_ASSUMED_PAY_ON, "order_id": fields["order_id"], "version": int(version), "assumed_pay_on": _day(fields["assumed_pay_on"]),
                "event_type": "supplier_order.updated"}

    def _set_import_estimate(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        cur.execute("select version, removed_at, import_estimate_clp from crm.supplier_order where id = %s for update", (fields["order_id"],))
        row = cur.fetchone()
        if row is None:
            raise CommandRefused(404, "supplier_order_not_found", "no such supplier order")
        if row[1] is not None:
            raise CommandRefused(409, "supplier_order_removed", "this supplier order was removed")
        if int(row[0]) != fields["expected_version"]:
            raise _stale("supplier order", fields["expected_version"], int(row[0]))
        amount = fields["import_estimate_clp"]
        # An edit stamps now() and the editor; its inverse (`restore_*`) brings back the old stamp and author, so «the latest typed estimate of a
        # shipment» is never an undone one.
        cur.execute("update crm.supplier_order set import_estimate_clp = %(a)s::bigint, import_estimate_by_operator_id = case when %(a)s::bigint is null then null else coalesce(%(rby)s::uuid, %(op)s::uuid) end, "
                    "import_estimate_at = case when %(a)s::bigint is null then null else coalesce(least(%(rat)s::timestamptz, now()), now()) end, version = version + 1, updated_at = now() where id = %(id)s returning version",
                    {"a": amount, "op": operator.operator_id, "id": fields["order_id"], "rat": fields["restore_at"], "rby": fields["restore_by"]})
        version = cur.fetchone()[0]
        self._append_event(cur, aggregate_kind="supplier_order", aggregate_id=fields["order_id"], event_type="supplier_order.updated",
                           payload={"field": "import_estimate_clp", "before": row[2], "after": amount, "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": SET_IMPORT_ESTIMATE, "order_id": fields["order_id"], "version": int(version), "import_estimate_clp": amount, "event_type": "supplier_order.updated"}
