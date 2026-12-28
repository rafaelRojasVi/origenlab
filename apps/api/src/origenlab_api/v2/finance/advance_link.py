"""«Ligar el anticipo a la factura»: the advance a client paid with the OC and a payment of its factura are ONE money, recorded once.

`venta.cobrado` adds an advance to the payments of the facturas (different money adds). When the advance IS a payment of a factura (the factura was
issued afterwards and the person would otherwise type the same money again), `link_advance_to_invoice` records it as that factura's first payment,
dated the day the advance ARRIVED (not today: an advance received before the accounts started stays before them) and clears the standalone advance,
in one transaction; `unlink_advance_from_invoice` is the exact inverse. The collected total of the sale is the same before and after.
`FinanceCommandRepository` mixes `AdvanceLinkCommands` in, as it does `FactCommands`."""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.commands import LINK_ADVANCE_TO_INVOICE, UNLINK_ADVANCE_FROM_INVOICE
from origenlab_api.v2.identity import OperatorIdentity
from origenlab_api.v2.invoices.balance import INVOICE_BALANCE_SQL


def _stale(kind: str, expected: int, found: int) -> CommandRefused:
    return CommandRefused(409, "stale_version", f"this {kind} changed since it was shown to you (you saw version {expected}, it is at {found}); re-read it")


class AdvanceLinkCommands:
    def _lock_sale_and_invoice(self, cur: Any, fields: dict[str, Any]) -> tuple[Any, ...]:
        """The won sale and its collectable factura (not ceded: the client pays the factor there), both at the version the person saw."""
        cur.execute("select stage, version, advance_received_on, advance_received_clp from crm.opportunity where id = %s for update", (fields["opportunity_id"],))
        case = cur.fetchone()
        if case is None:
            raise CommandRefused(404, "case_not_found", "no such sale")
        if case[0] != "won":
            raise CommandRefused(409, "case_not_won", f"the case is at '{case[0]}': only a won case has an advance")
        if int(case[1]) != fields["opportunity_version"]:
            raise _stale("sale", fields["opportunity_version"], int(case[1]))
        cur.execute("select doc_type, folio, opportunity_id::text, paid_on, version from crm.invoice where id = %s for update", (fields["invoice_id"],))
        inv = cur.fetchone()
        if inv is None:
            raise CommandRefused(404, "invoice_not_found", "no such invoice")
        if int(inv[4]) != fields["invoice_version"]:
            raise _stale("invoice", fields["invoice_version"], int(inv[4]))
        if inv[0] not in (33, 34):
            raise CommandRefused(409, "invoice_not_collectable", "only a factura is paid; a nota adjusts one")
        if inv[2] != fields["opportunity_id"]:
            raise CommandRefused(409, "invoice_of_another_sale", "this factura belongs to another sale: link the advance to a factura of the same sale")
        cur.execute("select 1 from crm.invoice_cession where invoice_id = %s and removed_at is null", (fields["invoice_id"],))
        if cur.fetchone() is not None:
            raise CommandRefused(409, "invoice_ceded", "this factura was ceded to a factoring company: the client pays the factor, so an advance cannot become a payment of it; check how much the factor was told")
        return case, inv

    def _link_advance_to_invoice(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        case, inv = self._lock_sale_and_invoice(cur, fields)
        on, amount = case[2], case[3]
        if on is None or not amount:
            raise CommandRefused(409, "no_advance", "this sale has no advance recorded")
        cur.execute(f"with invoice_balance as ({INVOICE_BALANCE_SQL}) select billed, paid from invoice_balance where invoice_id = %s", (fields["invoice_id"],))  # noqa: S608 - a constant
        billed, paid = (int(x) for x in cur.fetchone())
        if int(amount) > billed - paid:
            raise CommandRefused(409, "advance_exceeds_balance", f"only {billed - paid} is left to collect on this factura, less than the advance ({int(amount)}); if it is already recorded there, remove the advance instead",
                                 {"left": billed - paid, "advance": int(amount)})
        cur.execute("insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, %s, %s, %s) returning id::text",
                    (fields["invoice_id"], on, int(amount), operator.operator_id))
        payment_id = cur.fetchone()[0]
        fully = int(amount) == billed - paid
        cur.execute("update crm.invoice set paid_on = case when %s then %s else paid_on end, version = version + 1, updated_at = now() where id = %s returning version",
                    (fully, on, fields["invoice_id"]))
        invoice_version = int(cur.fetchone()[0])
        self._append_event(cur, aggregate_kind="invoice", aggregate_id=fields["invoice_id"], event_type="invoice.paid",
                           payload={"paid_on": on.isoformat(), "amount": int(amount), "payment_id": payment_id, "fully_paid": fully, "linked_advance_of": fields["opportunity_id"], "note": fields["note"]},
                           operator=operator, receipt_id=receipt_id)
        cur.execute("update crm.opportunity set advance_received_on = null, advance_received_clp = null, version = version + 1, updated_at = now() where id = %s returning version", (fields["opportunity_id"],))
        case_version = int(cur.fetchone()[0])
        self._append_event(cur, aggregate_kind="opportunity", aggregate_id=fields["opportunity_id"], event_type="opportunity.advance_received_set",
                           payload={"advance_received_on": None, "advance_received_clp": None, "previous_advance_received_on": on.isoformat(), "previous_advance_received_clp": int(amount),
                                    "linked_to_invoice": fields["invoice_id"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": LINK_ADVANCE_TO_INVOICE, "payment_id": payment_id, "invoice_id": fields["invoice_id"], "invoice_version": invoice_version,
                "opportunity_id": fields["opportunity_id"], "opportunity_version": case_version, "paid_on": on.isoformat(), "amount": int(amount), "folio": int(inv[1])}

    def _unlink_advance_from_invoice(self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str) -> dict[str, Any]:
        case, inv = self._lock_sale_and_invoice(cur, fields)
        if case[2] is not None or case[3]:
            raise CommandRefused(409, "case_has_advance", "this sale already has an advance recorded: remove it first")
        cur.execute("select paid_on, amount from crm.invoice_payment where id = %s and invoice_id = %s and removed_at is null for update", (fields["payment_id"], fields["invoice_id"]))
        pay = cur.fetchone()
        if pay is None:
            raise CommandRefused(409, "invoice_not_paid", "this invoice has no such payment")
        cur.execute("update crm.invoice_payment set removed_at = now(), removed_by_operator_id = %s where id = %s", (operator.operator_id, fields["payment_id"]))
        cur.execute("update crm.invoice set paid_on = null, version = version + 1, updated_at = now() where id = %s returning version", (fields["invoice_id"],))
        invoice_version = int(cur.fetchone()[0])
        self._append_event(cur, aggregate_kind="invoice", aggregate_id=fields["invoice_id"], event_type="invoice.unpaid",
                           payload={"payment_id": fields["payment_id"], "amount": int(pay[1]), "previous_paid_on": inv[3].isoformat() if inv[3] else None,
                                    "unlinked_advance_of": fields["opportunity_id"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        cur.execute("update crm.opportunity set advance_received_on = %s, advance_received_clp = %s, version = version + 1, updated_at = now() where id = %s returning version",
                    (pay[0], int(pay[1]), fields["opportunity_id"]))
        case_version = int(cur.fetchone()[0])
        self._append_event(cur, aggregate_kind="opportunity", aggregate_id=fields["opportunity_id"], event_type="opportunity.advance_received_set",
                           payload={"advance_received_on": pay[0].isoformat(), "advance_received_clp": int(pay[1]), "previous_advance_received_on": None,
                                    "previous_advance_received_clp": None, "unlinked_from_invoice": fields["invoice_id"], "note": fields["note"]}, operator=operator, receipt_id=receipt_id)
        return {"command": UNLINK_ADVANCE_FROM_INVOICE, "invoice_id": fields["invoice_id"], "invoice_version": invoice_version,
                "opportunity_id": fields["opportunity_id"], "opportunity_version": case_version, "paid_on": pay[0].isoformat(), "amount": int(pay[1])}
