"""The transactional half of the «Pagos» commands (`commands.py`).

The same `CommandTransaction` as every other V2 command: one transaction, one receipt per
`(operator, Idempotency-Key)`, one `crm.domain_event` per change, and a refusal rolls back all
three. What it writes is `crm.invoice`, its payments (`crm.invoice_payment`) and its `invoice.*`
events — nothing else; a case is read (it must exist) and never written.

**A factura is paid in one payment or several.** «Pagada» records what is left, or a part of it (an
abono); `paid_on` is set only by the payment that leaves nothing to pay. Undoing removes the latest
payment (or the one named) and clears `paid_on`. What is left is the one balance of `balance.py`, so
a nota de débito imported after «Pagada» raises it again: the import clears that factura's
`paid_on` (an `invoice.unpaid` event) and the rest can be paid like any other.

**The import adds, never rewrites.** A document already on record (same type and folio) is left
exactly as it is — its case, its «Pagada» — so uploading the same month twice, or a month that
overlaps, is harmless. A new document gets its client organization from the RUT
(`crm.external_identifier`, scheme `rut`, followed through a merge), else from an earlier document
of the same RUT that has one, else from the name or the legal name: «LABORATORIO FICTICIO S.A.» is the
organization `laboratorioficticio.cl` once the legal form and the domain ending are dropped. Its case,
among that client's cases: the one quote whose neto is the document's neto (within a peso) — the
authored amount, or the one the quote reader read off the PDF — else the one won case that still has
that much left to invoice (a case invoiced in full is no candidate for the next factura), else the
client's only won case. A client nothing identifies gets the one won case, of any client, that has no
factura yet and was won for exactly the document's neto. Each is `case_link = 'machine'`; anything
less certain is left for a person.

A factura still without a case that no person has touched is tried again on every import, so a
case won (or a quote read) after the upload still finds it. One a person set — or cleared — is never
guessed over.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from origenlab_api.v2.command_core import CommandTransaction
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.won_amount import won_net_sql
from origenlab_api.v2.identity import OperatorIdentity
from origenlab_api.v2.invoices.balance import INVOICE_BALANCE_SQL
from origenlab_api.v2.invoices.commands import (
    IMPORT_INVOICES,
    MARK_INVOICE_PAID,
    MARK_INVOICE_UNPAID,
    SET_INVOICE_CASE,
)

_ORGANIZATION_BY_RUT = """
select coalesce(o.merged_into_organization_id, o.id)::text as organization_id
  from crm.external_identifier ei
  join crm.organization o on o.id = ei.organization_id
 where ei.scheme = 'rut' and ei.value_norm = %s
"""

# An earlier document of the same RUT already tied to a client (a person's «Asignar caso» sets it).
_ORGANIZATION_BY_EARLIER_INVOICE = """
select coalesce(o.merged_into_organization_id, o.id)::text as organization_id
  from crm.invoice i
  join crm.organization o on o.id = i.organization_id
 where i.client_rut = %s
 order by i.issued_on desc
 limit 1
"""

_ORGANIZATIONS = """
select id::text as organization_id, name, legal_name from crm.organization where merged_into_organization_id is null
"""

# Cases of the organizations with a live CLP revision whose neto is the document's (±1 peso): the
# Cotizador's own amount, or the neto the quote reader read off the PDF.
_CASES_BY_NET = """
select distinct q.opportunity_id::text as opportunity_id
  from crm.quote q
  join crm.quote_revision qr on qr.quote_id = q.id
  join crm.opportunity op on op.id = q.opportunity_id
  left join evidence.source_record qd
         on qd.dedupe_key = 'quote_document:' || lower(qr.pdf_sha256) and qd.kind = 'quote_document'
 where op.organization_id = any(%s::uuid[])
   and qr.status <> 'void'
   and abs(coalesce(
         case when qr.quote_currency = 'CLP' then qr.tax_base end,
         case when qd.payload ->> 'currency' = 'CLP'
                   and qd.payload ->> 'net_total' ~ '^[0-9]+(\\.[0-9]+)?$'
              then (qd.payload ->> 'net_total')::numeric end) - %s) <= 1
"""

# The organizations' won cases, and whether each still has the document's neto left to invoice: its won amount
# (`won_amount.py`) less its facturas. A case whose won amount is unknown always has room.
_WON_CASES = f"""
select o.id::text as opportunity_id,
       coalesce({won_net_sql()} - coalesce((
           -- each factura with the notes that correct it, as `balance.py` counts `billed`, in neto
           select sum(i.net_amount + i.exempt_amount + coalesce((
                      select sum(case n.doc_type when 56 then 1 else -1 end * (n.net_amount + n.exempt_amount))
                        from crm.invoice n
                       where n.doc_type in (56, 61) and n.reference_doc_type = i.doc_type and n.reference_folio = i.folio), 0))
             from crm.invoice i
            where i.opportunity_id = o.id and i.doc_type in (33, 34)), 0) >= %s - 1, true) as has_room
  from crm.opportunity o
  left join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
 where o.organization_id = any(%s::uuid[]) and o.stage = 'won'
"""

# Won cases of any client with no document yet, won for exactly this neto (within a peso).
_UNINVOICED_WON_BY_NET = f"""
select o.id::text as opportunity_id
  from crm.opportunity o
  join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
 where o.stage = 'won' and abs({won_net_sql()} - %s) <= 1
   and not exists (select 1 from crm.invoice i where i.opportunity_id = o.id)
"""

# A legal form or a filler word never tells two clients apart.
_NAME_NOISE = frozenset({"s", "a", "sa", "spa", "ltda", "limitada", "eirl", "cia", "y", "de", "del", "la", "el",
                         "los", "las"})


def name_key(name: str | None) -> str:
    """«LABORATORIO FICTICIO S.A.», «Laboratorio Ficticio SA» and `laboratorioficticio.cl` → `laboratorioficticio`; '' when too short to trust."""
    text = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower().strip()
    if re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", text):  # an organization known only by its domain
        text = text.split(".")[0]
    key = "".join(w for w in re.findall(r"[a-z0-9]+", text) if w not in _NAME_NOISE)
    return key if len(key) >= 4 else ""


class V2InvoiceCommandRepository(CommandTransaction):
    """`import_invoices`, `set_invoice_case`, `mark_invoice_paid`, `mark_invoice_unpaid`."""

    # ------------------------------------------------------------------ helpers

    def _organizations_for(self, cur: Any, rut: str, name: str, by_name: dict[str, list[str]]) -> list[str]:
        """The client: by RUT, else an earlier document of that RUT, else every organization of that name."""
        for sql in (_ORGANIZATION_BY_RUT, _ORGANIZATION_BY_EARLIER_INVOICE):
            cur.execute(sql, (rut,))
            row = self._row(cur)
            if row is not None:
                return [row["organization_id"]]
        return by_name.get(name_key(name), [])

    def _organizations_by_name(self, cur: Any) -> dict[str, list[str]]:
        cur.execute(_ORGANIZATIONS)
        by_name: dict[str, list[str]] = {}
        for organization_id, name, legal_name in cur.fetchall():
            for key in {name_key(name), name_key(legal_name)} - {""}:
                by_name.setdefault(key, []).append(organization_id)
        return by_name

    def _case_for(self, cur: Any, organization_ids: list[str], net: int) -> str | None:
        """The one case whose quote has the document's neto, else the one won case with that much left to
        invoice, else the client's only won case. No client: the one uninvoiced won case of exactly that neto."""
        if not organization_ids:
            cur.execute(_UNINVOICED_WON_BY_NET, (net,))
            rows = cur.fetchall()
            return rows[0][0] if len(rows) == 1 and net > 0 else None
        if net > 0:
            cur.execute(_CASES_BY_NET, (organization_ids, net))
            rows = cur.fetchall()
            if rows:
                return rows[0][0] if len(rows) == 1 else None
        cur.execute(_WON_CASES, (net, organization_ids))
        rows = cur.fetchall()
        with_room = [row for row in rows if row[1]]
        rows = with_room if len(with_room) == 1 else rows
        return rows[0][0] if len(rows) == 1 else None

    def _guess(self, cur: Any, doc: dict[str, Any], by_name: dict[str, list[str]]) -> tuple[str | None, str | None]:
        """(organization, case) for a document; a nota never gets a case of its own."""
        organization_ids = self._organizations_for(cur, doc["client_rut"], doc["client_name"], by_name)
        organization_id = organization_ids[0] if len(organization_ids) == 1 else None
        if doc["doc_type"] not in (33, 34):
            return organization_id, None
        opportunity_id = self._case_for(cur, organization_ids, doc["net_amount"] + doc["exempt_amount"])
        if opportunity_id is not None and organization_id is None:
            cur.execute("select organization_id::text from crm.opportunity where id = %s", (opportunity_id,))
            organization_id = cur.fetchone()[0]
        return organization_id, opportunity_id

    def _retry_guess(
        self, cur: Any, operator: OperatorIdentity, receipt_id: str, doc: dict[str, Any],
        by_name: dict[str, list[str]], note: str,
    ) -> str | None:
        """A factura on record with no case that no person touched: guess again; the event id when attached."""
        cur.execute(
            """
            select i.id::text as id, i.opportunity_id::text as opportunity_id, i.version
              from crm.invoice i
             where i.doc_type = %s and i.folio = %s and i.opportunity_id is null and i.doc_type in (33, 34)
               and not exists (select 1 from crm.domain_event e
                                where e.aggregate_kind = 'invoice' and e.aggregate_id = i.id
                                  and e.event_type = 'invoice.case_set')
               for update
            """,
            (doc["doc_type"], doc["folio"]),
        )
        invoice = self._row(cur)
        if invoice is None:
            return None
        organization_id, opportunity_id = self._guess(cur, doc, by_name)
        if opportunity_id is None:
            return None
        result = self._change(
            cur, operator, receipt_id, invoice,
            command=IMPORT_INVOICES, event_type="invoice.case_set",
            assignments={"organization_id": organization_id, "opportunity_id": opportunity_id, "case_link": "machine"},
            payload={"opportunity_id": opportunity_id, "previous_opportunity_id": None, "case_link": "machine",
                     "note": note},
        )
        return result["event_ids"][0]

    def _require_case(self, cur: Any, opportunity_id: str | None) -> None:
        if opportunity_id is None:
            return
        cur.execute("select 1 from crm.opportunity where id = %s for key share", (opportunity_id,))
        if cur.fetchone() is None:
            raise CommandRefused(404, "case_not_found", "no such commercial case")

    def _lock_invoice(self, cur: Any, fields: dict[str, Any]) -> dict[str, Any]:
        """The document, locked, at the version the operator saw."""
        cur.execute(
            """
            select id::text as id, doc_type, folio, opportunity_id::text as opportunity_id, case_link,
                   organization_id::text as organization_id, paid_on, version
              from crm.invoice
             where id = %s
               for update
            """,
            (fields["invoice_id"],),
        )
        invoice = self._row(cur)
        if invoice is None:
            raise CommandRefused(404, "invoice_not_found", "no such invoice")
        if int(invoice["version"]) != fields["invoice_version"]:
            raise CommandRefused(
                409,
                "invoice_version_conflict",
                f"this invoice changed since it was shown to you (you saw version "
                f"{fields['invoice_version']}, it is at {invoice['version']}); re-read it",
            )
        return invoice

    def _change(
        self,
        cur: Any,
        operator: OperatorIdentity,
        receipt_id: str,
        invoice: dict[str, Any],
        *,
        command: str,
        event_type: str,
        assignments: dict[str, Any],
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Apply `assignments` at the locked version, bump it, and write the event."""
        columns = ", ".join(f"{name} = %s" for name in assignments)
        cur.execute(
            f"update crm.invoice set {columns}, version = version + 1, updated_at = now() "  # noqa: S608 - names are literals
            "where id = %s and version = %s",
            (*assignments.values(), invoice["id"], int(invoice["version"])),
        )
        if cur.rowcount != 1:
            raise CommandRefused(409, "invoice_version_conflict", "this invoice changed while the command ran")
        event = self._append_event(
            cur,
            aggregate_kind="invoice",
            aggregate_id=invoice["id"],
            event_type=event_type,
            payload=payload,
            operator=operator,
            receipt_id=receipt_id,
        )
        return {
            "command": command,
            "invoice_id": invoice["id"],
            "invoice_version": int(invoice["version"]) + 1,
            "event_ids": [event],
        }

    # ------------------------------------------------------------------ commands

    def _import_invoices(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        imported = already = attached = without_organization = 0
        event_ids: list[str] = []
        by_name = self._organizations_by_name(cur)
        for doc in fields["documents"]:
            organization_id, opportunity_id = self._guess(cur, doc, by_name)
            cur.execute(
                """
                insert into crm.invoice
                    (doc_type, folio, issued_on, client_rut, client_name, exempt_amount, net_amount,
                     vat_amount, total_amount, reference_doc_type, reference_folio, organization_id,
                     opportunity_id, case_link)
                values (%(doc_type)s, %(folio)s, %(issued_on)s, %(client_rut)s, %(client_name)s,
                        %(exempt_amount)s, %(net_amount)s, %(vat_amount)s, %(total_amount)s,
                        %(reference_doc_type)s, %(reference_folio)s, %(organization_id)s,
                        %(opportunity_id)s, %(case_link)s)
                on conflict (doc_type, folio) do nothing
                returning id::text as id
                """,
                {**doc, "organization_id": organization_id, "opportunity_id": opportunity_id,
                 "case_link": "machine" if opportunity_id else None},
            )
            row = self._row(cur)
            if row is None:
                already += 1
                retried = self._retry_guess(cur, operator, receipt_id, doc, by_name, fields["note"])
                if retried is not None:
                    attached += 1
                    event_ids.append(retried)
                continue
            imported += 1
            attached += opportunity_id is not None
            without_organization += organization_id is None
            event_ids.append(self._append_event(
                cur,
                aggregate_kind="invoice",
                aggregate_id=row["id"],
                event_type="invoice.imported",
                payload={
                    "doc_type": doc["doc_type"],
                    "folio": doc["folio"],
                    "total_amount": doc["total_amount"],
                    "organization_id": organization_id,
                    "opportunity_id": opportunity_id,
                    "file_sha256": fields["sha256"],
                    "note": fields["note"],
                },
                operator=operator,
                receipt_id=receipt_id,
            ))
            reopened = self._reopen_after_debit_note(cur, operator, receipt_id, doc, fields["note"])
            if reopened is not None:
                event_ids.append(reopened)
        return {
            "command": IMPORT_INVOICES,
            "imported": imported,
            "already_on_record": already,
            "attached_to_case": attached,
            "without_organization": without_organization,
            "skipped_types": fields["skipped_types"],
            "event_ids": event_ids,
        }

    def _set_invoice_case(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        invoice = self._lock_invoice(cur, fields)
        self._require_case(cur, fields["opportunity_id"])
        opportunity_id = fields["opportunity_id"]
        assignments: dict[str, Any] = {"opportunity_id": opportunity_id,
                                       "case_link": "operator" if opportunity_id else None}
        if opportunity_id is not None and invoice["organization_id"] is None:
            # The case names the client: the next document of this RUT finds it.
            cur.execute("select organization_id::text from crm.opportunity where id = %s", (opportunity_id,))
            assignments["organization_id"] = cur.fetchone()[0]
        return self._change(
            cur, operator, receipt_id, invoice,
            command=SET_INVOICE_CASE, event_type="invoice.case_set",
            assignments=assignments,
            payload={"opportunity_id": opportunity_id, "previous_opportunity_id": invoice["opportunity_id"],
                     "note": fields["note"]},
        )

    def _owed(self, cur: Any, invoice: dict[str, Any]) -> tuple[int, int]:
        """(billed, paid) of a factura, as `balance.py` counts them."""
        cur.execute(
            f"with invoice_balance as ({INVOICE_BALANCE_SQL}) "  # noqa: S608 - a constant, no input
            "select billed, paid from invoice_balance where invoice_id = %s",
            (invoice["id"],),
        )
        billed, paid = cur.fetchone()
        return int(billed), int(paid)

    def _reopen_after_debit_note(
        self, cur: Any, operator: OperatorIdentity, receipt_id: str, doc: dict[str, Any], note: str
    ) -> str | None:
        """A nota de débito raised what a «Pagada» factura owes: it is not «Pagada» any more."""
        if doc["doc_type"] != 56 or doc.get("reference_folio") is None:
            return None
        cur.execute(
            """
            select id::text as id, doc_type, folio, opportunity_id::text as opportunity_id, case_link,
                   organization_id::text as organization_id, paid_on, version
              from crm.invoice
             where doc_type = %s and folio = %s and doc_type in (33, 34) and paid_on is not null
               for update
            """,
            (doc["reference_doc_type"], doc["reference_folio"]),
        )
        invoice = self._row(cur)
        if invoice is None:
            return None
        billed, paid = self._owed(cur, invoice)
        if billed <= paid:
            return None
        result = self._change(
            cur, operator, receipt_id, invoice,
            command=IMPORT_INVOICES, event_type="invoice.unpaid",
            assignments={"paid_on": None},
            payload={"payment_id": None, "amount": None, "previous_paid_on": invoice["paid_on"].isoformat(),
                     "debit_note_folio": doc["folio"], "billed": billed, "paid": paid, "note": note},
        )
        return result["event_ids"][0]

    def _mark_invoice_paid(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Record a payment — all that is left, or a part — and «Pagada» once nothing is left."""
        invoice = self._lock_invoice(cur, fields)
        if invoice["doc_type"] not in (33, 34):
            raise CommandRefused(409, "invoice_not_collectable", "only a factura is paid; a nota adjusts one")
        cur.execute("select 1 from crm.invoice_cession where invoice_id = %s and removed_at is null", (invoice["id"],))
        if cur.fetchone() is not None:
            raise CommandRefused(409, "invoice_ceded", "this invoice was ceded to a factoring company: the client pays the factor; record what the factor paid instead")
        # Not `paid_on`: a nota de débito after «Pagada» leaves something to pay. The balance decides.
        billed, paid = self._owed(cur, invoice)
        left = billed - paid
        if left <= 0:
            raise CommandRefused(409, "invoice_already_paid", "nothing is left to pay on this invoice")
        amount = fields.get("amount") or left
        if amount > left:
            raise CommandRefused(409, "payment_exceeds_balance", f"only {left} is left to pay on this invoice")
        cur.execute(
            "insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) "
            "values (%s, %s, %s, %s) returning id::text",
            (invoice["id"], fields["paid_on"], amount, operator.operator_id),
        )
        payment_id = cur.fetchone()[0]
        fully = amount == left
        result = self._change(
            cur, operator, receipt_id, invoice,
            command=MARK_INVOICE_PAID, event_type="invoice.paid",
            assignments={"paid_on": fields["paid_on"] if fully else None},
            payload={"paid_on": fields["paid_on"].isoformat(), "amount": amount, "payment_id": payment_id,
                     "fully_paid": fully, "note": fields["note"]},
        )
        return {**result, "payment_id": payment_id, "paid_amount": paid + amount, "left": left - amount}

    def _mark_invoice_unpaid(
        self, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
    ) -> dict[str, Any]:
        """Remove a payment recorded by mistake (the one named, else the latest); it is no longer «Pagada»."""
        invoice = self._lock_invoice(cur, fields)
        cur.execute(
            """
            select id::text, amount from crm.invoice_payment
             where invoice_id = %s and removed_at is null and (%s::uuid is null or id = %s::uuid)
             order by paid_on desc, created_at desc
             limit 1
               for update
            """,
            (invoice["id"], fields.get("payment_id"), fields.get("payment_id")),
        )
        payment = cur.fetchone()
        if payment is None and (fields.get("payment_id") is not None or invoice["paid_on"] is None):
            raise CommandRefused(409, "invoice_not_paid", "this invoice has no such payment")
        if payment is not None:
            cur.execute(
                "update crm.invoice_payment set removed_at = now(), removed_by_operator_id = %s where id = %s",
                (operator.operator_id, payment[0]),
            )
        return self._change(
            cur, operator, receipt_id, invoice,
            command=MARK_INVOICE_UNPAID, event_type="invoice.unpaid",
            assignments={"paid_on": None},
            payload={
                "payment_id": payment[0] if payment else None,
                "amount": int(payment[1]) if payment else None,
                "previous_paid_on": invoice["paid_on"].isoformat() if invoice["paid_on"] else None,
                "note": fields["note"],
            },
        )

    _HANDLERS = {
        IMPORT_INVOICES: _import_invoices,
        SET_INVOICE_CASE: _set_invoice_case,
        MARK_INVOICE_PAID: _mark_invoice_paid,
        MARK_INVOICE_UNPAID: _mark_invoice_unpaid,
    }
