"""CRM workspace reads — the data behind the operator dashboard's ``#/crm/*`` sections.

Read only. Every query runs in a ``read only`` transaction under the API's own role, exactly like
:class:`~origenlab_api.v2.cockpit_repository.CockpitRepository`. Nothing here writes the database,
Drive or Gmail, and nothing is inferred: a card shows what the CRM holds, and says where a field
comes from when it is not a CRM row.

Two sources are joined, and kept apart in every response:

* **the CRM** (``crm.*``, ``evidence.*``, ``outbound.*``) — the durable truth;
* **the Drive archive ledgers** (``archive_links.jsonl`` written by the owner-approved case
  archive runs) — where each quotation PDF's bytes are in Drive. The CRM does not hold these links
  yet (``crm.external_identifier`` is empty), so every Drive link carries ``source =
  "archive_ledger"`` and the ledger it came from. A document is matched to a CRM revision only by
  its exact SHA-256 (``crm.quote_revision.pdf_sha256``); nothing is matched by name or number.

"No data" and "not imported" are different answers and are never collapsed: :data:`ENTITY_NOTES`
records, per entity, whether a zero means the import has not been built/run or that the entity was
imported and is genuinely empty.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from email.utils import getaddresses
from typing import TYPE_CHECKING, Any

from origenlab_api.v2.audience_freeze import SEND_TIME_REFUSAL_LABEL
from origenlab_api.v2.campaign_blocks import campaign_hold, read_campaign_holds
from origenlab_api.v2.campaign_history import (
    RecipientQuery,
    immutability_enforced,
    read_all_totals,
    read_audit,
    read_recipients,
    read_replies,
    read_totals,
    replies_state,
)
from origenlab_api.v2.campaign_state import (  # noqa: F401 - re-exported from here
    _campaign_content_list_state,
    _compute_campaign_content_state,
)
from origenlab_api.v2.case_kind import SALE_CASES, TENDER_CASES, sale_cases
from origenlab_api.v2.case_won import quote_outcome
from origenlab_api.v2.commands import normalize_email
from origenlab_api.v2.drive_ledgers import (  # noqa: F401 - DriveLink, load_drive_ledgers: this module's API
    DRIVE_FILE_URL,
    DRIVE_FOLDER_URL,
    DriveLink,
    DriveLedgerError,
    load_drive_ledgers,
)
from origenlab_api.v2.mail_rules import (
    FREE_MAIL_DOMAINS,
    OWN_DOMAINS,
    WEB_FORM_REPLY_TO_SQL,
    is_automatic_mail,
    mail_direction,
    web_form_enquirer,
)
from origenlab_api.v2.marketing_analytics import read_analytics, read_people
from origenlab_api.v2.marketing_audience import (
    address_ref,
    addresses_in,
    read_marketing_audience_inputs,  # noqa: F401 - re-exported from here
)
from origenlab_api.v2.person_suggestions import safe_person_suggestions
from origenlab_api.v2.quote_documents import (  # noqa: F401 - IVA_RATE, quote_contents: this module's API
    IVA_RATE,
    QUOTE_DOCUMENT_COLUMNS,
    _money,
    _money_text,
    quote_document_join,
    quote_contents,
)
from origenlab_api.v2.unsubscribe_replies import REVIEW_SHA256_SQL
from origenlab_api.v2.web_quote_form import SUBJECT_PREFIX as WEB_FORM_SUBJECT_PREFIX
from origenlab_api.v2.tenders.reads import SANTIAGO, TENDERS_CLOSING_SQL, closing_rows, tomorrow_in_santiago


def _cross_thread_quote_code(title: str) -> str | None:
    """A single *printed* CN reference, not a fuzzy match or an invented quotation."""
    matches = {
        "CN" + match.group(1).zfill(5)
        for match in re.finditer(
            r"(?<![A-Za-z0-9])(?:CN)?(0?\d{4})[-–/](\d{2})(?!\d)",
            title, flags=re.IGNORECASE,
        )
    }
    return next(iter(matches)) if len(matches) == 1 else None


def _cross_thread_addresses(sender: str | None, recipients: str | None) -> set[str]:
    """Share a *specific external participant*, not the OrigenLab shared mailbox."""
    headers = [str(sender or ""), str(recipients or "").replace(";", ",")]
    return {
        address.strip().lower()
        for _, address in getaddresses(headers)
        if "@" in address and not address.strip().lower().endswith("@origenlab.cl")
    }


GMAIL_MESSAGE_URL = "https://mail.google.com/mail/u/0/#all/{}"

#: The one mailbox Phase 4a captures, and when its capture counts as late (OPERATIONS.md §8).
MAIL_SYNC_MAILBOX = "contacto@origenlab.cl"
MAIL_SYNC_LATE_MINUTES = 30

#: How many Gmail quote numbers `/v2/workspace/mail-quote-numbers` returns, newest first.
MAIL_QUOTE_NUMBERS_LIMIT = 500

# The CN tokens the Gmail capture (apps/worker capture.py) proposed from attachment file names,
# one row per distinct number: when it was first seen and in how many messages. A record an
# operator rejected does not count; any other review state does, because a number sent by email
# is used whether or not anyone has reviewed the message. `sent_at` is the message's Date header
# as ISO 8601 (the capture falls back to Gmail's internal date); anything else falls back to
# when the record was captured, so one odd header cannot fail the read. The shape regex says «a
# timestamp, not a bare day»; `pg_input_is_valid` guards the cast, since a value such as
# «2026-13-40T99:99» has the shape and its cast would abort the whole read.
MAIL_QUOTE_NUMBERS_SQL = rf"""
with seen as (
  select btrim(n.value) as quote_number,
         case when sr.payload->>'sent_at' ~ '^\d{{4}}-\d{{2}}-\d{{2}}T\d{{2}}:\d{{2}}'
                   and pg_input_is_valid(sr.payload->>'sent_at', 'timestamptz')
              then (sr.payload->>'sent_at')::timestamptz else sr.acquired_at end as seen_at,
         sr.id
    from evidence.source_record sr
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(sr.payload->'proposed_quote_numbers') = 'array'
           then sr.payload->'proposed_quote_numbers' else '[]'::jsonb end
    ) as n(value)
   where sr.kind = 'gmail_message' and sr.review_status <> 'rejected'
)
select quote_number, min(seen_at) as first_seen_at, count(distinct id)::int as messages
  from seen
 where quote_number <> ''
 group by quote_number
 order by first_seen_at desc, quote_number desc
 limit {MAIL_QUOTE_NUMBERS_LIMIT}
"""


def mail_sync_state(
    authorization_state: str | None, last_synced_at: datetime | None, minutes_since_sync: int | None
) -> dict[str, Any]:
    """`ok`, `late` (authorized, no completed run for 30 min), `stopped` (revoked, or paused after
    it ran), `not_started` (before go-live) or `not_configured` (no mailbox row)."""
    if authorization_state is None:
        state = "not_configured"
    elif authorization_state == "authorized":
        late = minutes_since_sync is None or minutes_since_sync > MAIL_SYNC_LATE_MINUTES
        state = "late" if late else "ok"
    elif authorization_state == "revoked" or last_synced_at is not None:
        state = "stopped"
    else:
        state = "not_started"
    return {
        "state": state,
        "authorization_state": authorization_state,
        "last_synced_at": last_synced_at.isoformat() if last_synced_at else None,
        "minutes_since_sync": minutes_since_sync,
        "late_after_minutes": MAIL_SYNC_LATE_MINUTES,
    }

# Per-entity provenance: what a count of zero (or a partial count) means. ``imported`` = a
# migration or command has written it and the count is the real state; ``partial`` = rows exist
# but a known part is missing; ``not_imported`` = no import has been built or run, so zero says
# nothing about the business; ``no_write_path`` = V2 has no command that creates it yet.
ENTITY_NOTES: dict[str, dict[str, str]] = {
    "opportunities": {
        "provenance": "imported",
        "note": "Casos históricos y nuevas oportunidades creadas por operadores o reglas de Gmail.",
    },
    "quotes": {"provenance": "imported", "note": "Cotizaciones históricas y nuevas registradas desde PDF enviados por Gmail."},
    "quote_revisions": {
        "provenance": "imported",
        "note": "Revisiones enviadas; cada una con el SHA-256 de su PDF y su correo de Gmail.",
    },
    "organizations": {
        "provenance": "partial",
        "note": "La mayoría son nombres propuestos por máquina desde un manifiesto de migración; "
        "sólo las confirmadas son decisión del operador.",
    },
    "contact_points": {
        "provenance": "partial",
        "note": "Direcciones de correo importadas sin vínculo a institución ni persona: el "
        "manifiesto de origen no trae ese emparejamiento.",
    },
    "persons": {
        "provenance": "partial",
        "note": "Personas creadas o vinculadas en V2. No equivale a migración completa de las personas V1.",
    },
    "affiliations": {
        "provenance": "partial",
        "note": "Afiliaciones registradas en V2; las relaciones históricas V1 aún no están completas.",
    },
    "tasks": {
        "provenance": "partial",
        "note": "Tareas del flujo operativo V2. Las tareas históricas V1 aún no se migraron.",
    },
    "activities": {
        "provenance": "no_write_path",
        "note": "V2 aún no registra actividades; las actividades V1 no se migraron.",
    },
    "messages": {
        "provenance": "partial",
        "note": "Mensajes capturados por el sincronizador Gmail V2. "
        "No implica que todo el historial del buzón haya sido importado.",
    },
    "products": {
        "provenance": "imported",
        "note": "Registros del catálogo cargados en V2; su presencia no confirma disponibilidad ni precios.",
    },
    "campaigns": {
        "provenance": "imported",
        "note": "Campañas históricas importadas como registro de envío (archivadas).",
    },
    "campaign_replies": {
        "provenance": "not_imported",
        "note": "Las respuestas a campañas no se han importado; cero no significa sin respuestas.",
    },
    "drive_links_in_crm": {
        "provenance": "imported",
        "note": "Archivos vinculados mediante evidence.source_record (drive_file) en Supabase. "
        "Incluye archivos históricos sin cotización importada; crm.external_identifier es una tabla legacy.",
    },
}

_COUNT_SQL: dict[str, str] = {
    # Sales cases only: a tender lives in «Licitaciones» (`case_kind.py`).
    "opportunities": f"select count(*) from crm.opportunity o where {SALE_CASES}",
    "quotes": f"select count(*) from crm.quote q join crm.opportunity o on o.id = q.opportunity_id where {SALE_CASES}",
    "quote_revisions": "select count(*) from crm.quote_revision qr join crm.quote q on q.id = qr.quote_id "
                       f"join crm.opportunity o on o.id = q.opportunity_id where {SALE_CASES}",
    "organizations": "select count(*) from crm.organization where merged_into_organization_id is null",
    "contact_points": "select count(*) from crm.contact_point",
    "persons": "select count(*) from crm.person",
    "affiliations": "select count(*) from crm.affiliation",
    "tasks": "select count(*) from crm.task t where not exists (select 1 from crm.opportunity o "
             f"where o.id = t.opportunity_id and {TENDER_CASES})",
    "activities": "select count(*) from crm.activity",
    "messages": "select count(*) from comms.message",
    "products": "select count(*) from catalog.product",
    "campaigns": "select count(*) from outbound.campaign",
    "campaign_replies": "select count(*) from outbound.campaign_reply",
    # Compatibility response key; its count now reflects the operational Drive evidence,
    # not the legacy crm.external_identifier table that is intentionally unused.
    "drive_links_in_crm": "select count(*) from evidence.source_record where kind = 'drive_file' "
                          "and payload ->> 'drive_file_id' is not null",
}

# Keys in insertion order, for positional mapping of the combined counts query row.
_COUNT_KEYS: list[str] = list(_COUNT_SQL)

# One SELECT that returns all 14 entity counts as a single row — 1 round trip instead of 14.
# Each column corresponds positionally to the same-position key in _COUNT_KEYS.
_OVERVIEW_COUNTS_SQL: str = "select " + ",\n       ".join(
    f"({sql})::bigint" for sql in _COUNT_SQL.values()
)

# SQL constants extracted from pipeline() so each is a named, testable unit.
# Sales cases only (`case_kind.py`): every card — Oportunidades, Tablero, Hoy and its follow-ups —
# is built from this list, so a tender never becomes one.
_SQL_PIPELINE_OPPS = f"""
    select op.id::text as opportunity_id, op.title, op.stage, op.version, op.origin,
           op.paused_until::text as paused_until, op.pause_reason,
           op.payment_terms, op.expected_delivery_on::text as expected_delivery_on,
           op.organization_id::text as organization_id, o.name as organization_name,
           o.confirmation as organization_confirmation, o.version as organization_version,
           op.created_at::text, op.updated_at::text, op.closed_at::text, op.close_reason,
           op.won_quote_id::text as won_quote_id, op.won_revision_no,
           -- «Ventas › Seguimiento»: the encargado (an operator) and the next channel, both or either null.
           op.follow_up_operator_id::text as follow_up_operator_id, fo.display_name as follow_up_operator_name,
           op.follow_up_channel as follow_up_channel,
           -- A case opened from a forwarded request (Solicitudes): who asked, as the worker read it.
           -- Its emails come from Labdelivery or our own mailbox, so «Asignar institución» suggests
           -- from these when no client email on the case does.
           fr.payload->>'original_email' as forwarded_email, fr.payload->>'company' as forwarded_company,
           -- When the client asked (Hoy's «Solicitud → cotización»): the origin email's `sent_at`
           -- when it is a valid timestamp, else when it was captured; never after the case opened
           -- (`least` ignores a null, so a case with no origin record keeps `created_at`). The
           -- check is `pg_input_is_valid`, not a shape regex: one `2026-13-40T99:99` passes a
           -- regex and its cast would abort the whole /pipeline read.
           least(op.created_at,
                 case when pg_input_is_valid(osr.payload->>'sent_at', 'timestamptz')
                      then (osr.payload->>'sent_at')::timestamptz else osr.acquired_at end)::text as requested_at
      from crm.opportunity op
      left join crm.organization o on o.id = op.organization_id
      left join platform.operator fo on fo.id = op.follow_up_operator_id
      left join evidence.source_record fr
        on fr.id = op.origin_source_record_id and fr.kind = 'forwarded_request'
      left join evidence.source_record osr on osr.id = op.origin_source_record_id
     where {sale_cases("op")}
     order by op.updated_at desc, op.id
"""
_SQL_PIPELINE_CASE_ORGS = """
    select oo.id::text as opportunity_organization_id,
           oo.opportunity_id::text, oo.organization_id::text, oo.role,
           o.name, oo.confirmation, o.version as organization_version
      from crm.opportunity_organization oo
      join crm.organization o on o.id = oo.organization_id
     where oo.valid_to is null
"""
# A tender's quotes stay out too: a printed number shared with a tender is not a sales conflict.
_SQL_PIPELINE_QUOTES = f"""
    select q.id::text as quote_id, q.opportunity_id::text, q.quote_number, q.number_origin
      from crm.quote q
      join crm.opportunity o on o.id = q.opportunity_id
     where {SALE_CASES}
"""
# `drive_record`: where the worker's Drive filing (apps/worker `drive_filing.py`) or the imported
# laptop ledger put this revision's PDF — an `evidence.source_record` of kind `drive_file`, keyed
# by the document's SHA-256.
#
# `doc_*`: what the quote PDF itself says, when it was read (`quote_documents`, shared with the
# Cotizador's list).
_SQL_PIPELINE_REVISIONS = f"""
    select qr.id::text as revision_id, qr.quote_id::text, qr.revision_no, qr.status,
           qr.origin, qr.sent_at::text, qr.pdf_sha256, qr.superseded_by_revision_no,
           qr.origin_source_record_id::text, d.payload as drive_record,
           -- A Cotizador revision has no origin email: the one it was sent in (rule R16) stands in
           -- for it, for the Gmail link and for whether the archiver can file its PDF.
           sm.provider_message_id as sent_gmail_message_id,
           sm.provider_thread_id as sent_gmail_thread_id, sm.subject as sent_subject,
           -- What the archiver needs to file it (drive_filing._CANDIDATES_SQL): the stored `.eml`
           -- and the message's capture record, which a bulk send or an unparsed message lacks.
           (sm.eml_storage_path is not null and exists (
               select 1 from evidence.source_record s
                where s.kind = 'gmail_message' and s.dedupe_key = 'gmail_message:' || sm.provider_message_id
           )) as sent_has_eml,
           -- The Cotizador's own amounts, written at approval: its PDF is never read.
           qr.quote_currency, qr.tax_base::text as authored_net, qr.tax_total::text as authored_tax,
           qr.grand_total::text as authored_gross,
           qr.approved_at::text as approved_at,
           -- An approved Cotizador revision whose PDF contacto@ already emailed (the newest such email):
           -- rule R16 should have recorded it sent; set means it did not (owner 2026-11-25, «atascado»).
           -- shortcut: scans the captured mail per approved revision (a handful); index it if that grows.
           case when qr.status = 'approved' and qr.origin = 'authored' and qr.superseded_by_revision_no is null then (
               select max(s.payload->>'sent_at')
                 from crm.quote q2
                 join evidence.source_record s on s.kind = 'gmail_message'
                where q2.id = qr.quote_id
                  and lower(coalesce(s.payload->>'sender', '')) like '%contacto@origenlab.cl%'
                  and (s.payload->>'sent_at')::timestamptz > qr.approved_at
                  and exists (select 1 from jsonb_array_elements(coalesce(s.payload->'documents', '[]'::jsonb)) doc
                               where doc->>'filename' ilike '%.pdf' and doc->>'filename' not ilike '%borrador%'
                                 and doc->>'filename' ~* ('CN0*' || ltrim(split_part(q2.quote_number, '-', 1), '0')
                                                          || '([^0-9]|$)'))
           ) end as emailed_unrecorded_at,
           {QUOTE_DOCUMENT_COLUMNS}
      from crm.quote_revision qr
      left join evidence.source_record d
             on d.dedupe_key = 'drive_file:' || qr.pdf_sha256 and d.kind = 'drive_file'
      left join comms.message sm on sm.id = qr.sent_message_id
      {quote_document_join("qr.pdf_sha256")}
"""
# Open follow-ups (`crm.task`, W11) with their owner's name; `due_at` and `created_at` as ISO text.
# `created_at` tells «Hoy» whether a task was scheduled after the client's last email.
_SQL_PIPELINE_TASKS = """
    select t.id::text as task_id, t.opportunity_id::text, t.title,
           to_char(t.due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as due_at,
           to_char(t.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
           t.version, o.display_name as owner_display_name
      from crm.task t
      join platform.operator o on o.id = t.owner_operator_id
     where t.status = 'open'
"""
# The newest active note on each case (`crm.note`, subject_kind = 'opportunity') with its author.
# «Hoy» reads `created_at`: a note written after the client's last email is the operator's answer
# («Atendido» on a won case, where a task is refused). `body` is cut to its first words: the card
# shows a hint, the drawer shows the note.
#: The live documents attached to cases (crm.opportunity_document, their purchase orders).
_SQL_PIPELINE_DOCUMENTS = """
select d.id::text as document_id, d.opportunity_id::text as opportunity_id,
       d.quote_revision_id::text as quote_revision_id, d.kind, d.document_number,
       d.original_filename, d.content_type, d.byte_size, d.source,
       d.attached_at::text as attached_at, o.display_name as attached_by
  from crm.opportunity_document d
  join platform.operator o on o.id = d.attached_by_operator_id
 where d.removed_at is null and d.kind <> 'supplier_order'  -- the case card lists the client's OC only
 order by d.attached_at desc, d.id
"""

_SQL_PIPELINE_NOTES = """
    select distinct on (n.subject_id)
           n.subject_id::text as opportunity_id,
           to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at,
           left(n.body, 160) as body,
           o.display_name as author_display_name
      from crm.note n
      join platform.operator o on o.id = n.author_operator_id
      join crm.opportunity op on op.id = n.subject_id
     where n.subject_kind = 'opportunity' and n.status = 'active'
       and (op.closed_at is null or op.stage = 'won')
     order by n.subject_id, n.created_at desc, n.id desc
"""
# Hoy's «Alcance»: the team's live calls (`crm.note`, note_kind 'llamada', on a person, an
# institution or a case) per Santiago day and outcome, the last 35 days. An edited call is a new
# row: only the newest revision counts, on the day of the root (when the call was first logged).
_SQL_PIPELINE_CALLS = """
    select to_char(coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) at time zone 'America/Santiago', 'YYYY-MM-DD') as day,
           n.call_outcome as outcome, count(*)::int as count
      from crm.note n
      left join crm.note r on r.id = n.root_note_id
     where n.note_kind = 'llamada' and n.status = 'active'
       and not exists (select 1 from crm.note n2 where n2.revision_of_note_id = n.id)
       and coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) >= now() - interval '35 days'
     group by 1, 2
     order by 1, 2
"""
# The newest live call on each case the client answered (contestó · reunión), or a WhatsApp sent: a follow-up touch
# on Hoy, like an email we sent. `at` is when the call was first logged (the root's time), so an
# edit does not move the clock. Live cases only (open, or won), like `_SQL_PIPELINE_NOTES`.
_SQL_PIPELINE_LAST_CALLS = """
    select distinct on (n.subject_id)
           n.subject_id::text as opportunity_id,
           to_char(coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at,
           n.call_outcome as outcome
      from crm.note n
      left join crm.note r on r.id = n.root_note_id
      join crm.opportunity op on op.id = n.subject_id
     where n.subject_kind = 'opportunity' and n.status = 'active'
       and (op.closed_at is null or op.stage = 'won')
       and n.note_kind = 'llamada' and n.call_outcome in ('contesto', 'reunion', 'whatsapp')
       and not exists (select 1 from crm.note n2 where n2.revision_of_note_id = n.id)
     order by n.subject_id, coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) desc, n.id desc
"""
# «Ventas › Seguimiento»: the person's phone on each case (the case contact's `crm.contact_point`,
# kind phone): a confirmed one first, then the newest. Keyed `person:<id>` or `email:<value_norm>`,
# so a case whose contact is only an address finds the person who owns it.
_SQL_PIPELINE_PHONES = """
    with best as (
        select distinct on (cp.person_id)
               cp.person_id, cp.value_display as phone, (cp.confirmation = 'confirmed') as confirmed
          from crm.contact_point cp
         where cp.kind = 'phone' and cp.status = 'active' and cp.person_id is not null
         order by cp.person_id, (cp.confirmation = 'confirmed') desc, cp.created_at desc, cp.id
    )
    select 'person:' || b.person_id::text as key, b.phone, b.confirmed from best b
    union all
    -- A contact known only by the address we wrote to: the person who owns that email point.
    select 'email:' || e.value_norm, b.phone, b.confirmed
      from best b
      join crm.contact_point e on e.person_id = b.person_id and e.kind = 'email' and e.status = 'active'
    union all
    -- The phone each writer's own signature states (the triage's `people:v1` reading, newest), keyed
    -- `signature:<address>`: «por confirmar» on the card when the CRM has no phone for them (owner
    -- 2026-11-25: 40 of 44 Seguimiento rows had none). Read only, nothing is saved; one statement
    -- with the saved phones (the pipeline's statement budget, test_v2_connection_pool).
    select * from (
        select distinct on (lower(a.value->>'sender_address'))
               'signature:' || lower(a.value->>'sender_address'), a.value->'signature'->>'phone', false
          from evidence.assertion a
         where a.kind = 'message_triage' and a.value_norm = 'people:v1'
           and position('@' in coalesce(a.value->>'sender_address', '')) > 0
           -- Checked before choosing the newest, so a bad value never hides an older good phone:
           -- 8 to 15 digits, and never a RUT («12.345.678-5») the model took for a phone.
           and length(regexp_replace(coalesce(a.value->'signature'->>'phone', ''), '[^0-9]', '', 'g')) between 8 and 15
           and a.value->'signature'->>'phone' !~ '^[[:space:]]*[0-9]{1,2}[.]?[0-9]{3}[.]?[0-9]{3}-[0-9kK][[:space:]]*$'
         order by lower(a.value->>'sender_address'), a.created_at desc
    ) signature_phones
"""
# Every live call (`crm.note`, note_kind 'llamada'), one row each: an edit is a new row, so only the
# newest revision counts, on the day of the root (when the call was first logged) and under the
# root's author. The three «Seguimiento» call reads below share it.
_LIVE_CALLS_CTE = """
    with live_calls as (
        select n.subject_kind, n.subject_id, n.id, n.call_outcome,
               coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) as logged_at,
               coalesce(r.author_operator_id, n.author_operator_id) as author_operator_id
          from crm.note n
          left join crm.note r on r.id = n.root_note_id
         where n.note_kind = 'llamada' and n.status = 'active'
           and not exists (select 1 from crm.note n2 where n2.revision_of_note_id = n.id)
    )
"""
# Calls per case: all of them, and those of today (`%(today)s`, the America/Santiago day).
_SQL_PIPELINE_CALL_COUNTS = _LIVE_CALLS_CTE + """
    select c.subject_id::text as opportunity_id, count(*)::int as total,
           (count(*) filter (where (c.logged_at at time zone 'America/Santiago')::date = %(today)s::date))::int as today
      from live_calls c
     where c.subject_kind = 'opportunity' and c.call_outcome <> 'whatsapp'  -- a WhatsApp is not a call
     group by c.subject_id
"""
# The newest call on each case, whatever its outcome (`_SQL_PIPELINE_LAST_CALLS` keeps only answered ones).
_SQL_PIPELINE_LAST_CALL_ANY = _LIVE_CALLS_CTE + """
    select distinct on (c.subject_id)
           c.subject_id::text as opportunity_id,
           to_char(c.logged_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at,
           c.call_outcome as outcome, o.display_name as author_display_name
      from live_calls c
      join platform.operator o on o.id = c.author_operator_id
     where c.subject_kind = 'opportunity'
     order by c.subject_id, c.logged_at desc, c.id desc
"""
# «Seguimiento»'s notes on the row: the three newest live notes and calls of each live case (open,
# or won), newest first, in one read (no per-case query). A call's time and author are its root's
# (when it happened, `occurred_at`), like the other call reads; an edited note shows its newest text.
_SQL_PIPELINE_RECENT_NOTES = """
    select opportunity_id, at, body, kind, outcome, author_display_name
      from (
        select n.subject_id::text as opportunity_id,
               to_char(coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at,
               left(n.body, 160) as body, n.note_kind as kind, n.call_outcome as outcome,
               o.display_name as author_display_name,
               row_number() over (
                 partition by n.subject_id
                 order by coalesce(r.occurred_at, r.created_at, n.occurred_at, n.created_at) desc, n.id desc
               ) as rn
          from crm.note n
          left join crm.note r on r.id = n.root_note_id
          join platform.operator o on o.id = coalesce(r.author_operator_id, n.author_operator_id)
          join crm.opportunity op on op.id = n.subject_id
         where n.subject_kind = 'opportunity' and n.status = 'active'
           and not exists (select 1 from crm.note n2 where n2.revision_of_note_id = n.id)
           and (op.closed_at is null or op.stage = 'won')
      ) recent
     where rn <= 3
     order by opportunity_id, rn
"""
# Today's calls per operator, on a person, an institution or a case (the sheet's KPI per person).
_SQL_PIPELINE_CALLS_BY_OPERATOR = _LIVE_CALLS_CTE + """
    select c.author_operator_id::text as operator_id, o.display_name as operator_name, count(*)::int as today
      from live_calls c
      join platform.operator o on o.id = c.author_operator_id
     where (c.logged_at at time zone 'America/Santiago')::date = %(today)s::date
       and c.call_outcome <> 'whatsapp'  -- the calls-a-day goal counts calls only
     group by c.author_operator_id, o.display_name
     order by 3 desc, 2, 1
"""
_SQL_PIPELINE_SOURCES = """
    select sr.id::text as source_record_id,
           sr.payload->>'gmail_message_id' as gmail_message_id,
           sr.payload->>'gmail_thread_id' as gmail_thread_id,
           sr.payload->>'recipients' as recipients,
           sr.payload->>'subject_raw' as subject_raw,
           sr.payload->'documents' as documents,
           exists (select 1 from comms.message m
                    where m.provider_message_id = sr.payload->>'gmail_message_id'
                      and m.eml_storage_path is not null) as has_eml
      from evidence.source_record sr
     where sr.id in (select origin_source_record_id from crm.quote_revision
                      where origin_source_record_id is not null)
"""
# Every captured or staged Gmail message on a thread tied to a case — the thread of an email
# linked to it (an evidence link a person or rule R1/R2 made) or of the email a quote revision
# was recorded from — with what «último contacto» needs: when, which way, the subject and the
# message id. Direction is decided in Python by `mail_rules.mail_direction`, the same rule the
# email → cases planner uses; `sent_at` stays text and is parsed there, so one malformed date
# drops one message instead of failing the read. A web-quote-form submission (`web_form_reply_to`)
# counts as received from its Reply-To.
_SQL_PIPELINE_CONTACT = """
    with no_reply_ids as materialized (
        -- Mail rule R18 read these emails as needing no answer, and nobody removed it («Quitar»).
        select r.response_body->>'evidence_id' as evidence_id
          from platform.command_receipt r
         where r.command_name = 'apply_mail_rule' and r.status = 'completed'
           and r.response_body->>'rule_id' = 'R18'
           and not exists (select 1 from platform.command_receipt u
                            where u.command_name = 'undo_mail_rule_action' and u.status = 'completed'
                              and u.response_body->>'undoes_receipt_id' = r.id::text)
    ),
    case_threads as (
        select oe.opportunity_id, sr.payload->>'gmail_thread_id' as thread_id
          from crm.opportunity_evidence oe
          join evidence.source_record sr on sr.id = oe.source_record_id
         where oe.unlinked_at is null and sr.kind = 'gmail_message'
           and sr.payload->>'gmail_thread_id' is not null
        union
        select q.opportunity_id, sr.payload->>'gmail_thread_id'
          from crm.quote_revision qr
          join crm.quote q on q.id = qr.quote_id
          join evidence.source_record sr on sr.id = qr.origin_source_record_id
         where sr.kind = 'gmail_message' and sr.payload->>'gmail_thread_id' is not null
    )
    select ct.opportunity_id::text as opportunity_id,
           sr.payload->>'sent_at' as sent_at,
           sr.payload->>'subject_raw' as subject,
           sr.payload->>'gmail_message_id' as gmail_message_id,
           sr.payload->>'sender' as sender,
           sr.payload->>'recipients' as recipients,
           sr.payload->>'direction_hint' as direction_hint,
           (select cm.direction from comms.message cm
             where cm.provider_message_id = sr.payload->>'gmail_message_id'
             order by cm.created_at limit 1) as comms_direction,
           """ + WEB_FORM_REPLY_TO_SQL + """ as web_form_reply_to,
           -- The institution the triage's model read in the email (its signature, its text):
           -- a suggestion for «Asignar institución», never a CRM fact.
           (select a.value->'reading'->>'requester_organization' from evidence.assertion a
             where a.source_record_id = sr.id and a.kind = 'message_triage' and a.value ? 'reading'
             order by a.created_at desc limit 1) as requester_read,
           -- The triage's class (bounce, auto_reply, …): mail no person wrote is not a touch.
           (select a.value->>'class' from evidence.assertion a
             where a.source_record_id = sr.id and a.kind = 'message_triage' and a.value_norm ~ '^triage:v[0-9]+$'
             order by substring(a.value_norm from 9)::int desc limit 1) as triage_class,
           sr.id::text in (select evidence_id from no_reply_ids) as no_reply
      from case_threads ct
      join evidence.source_record sr
        on sr.kind = 'gmail_message' and sr.payload->>'gmail_thread_id' = ct.thread_id
     where not sr.is_quarantined and sr.review_status <> 'rejected'
"""
# Domains of registered suppliers and manufacturers: mail to them is not mail to the client.
_SQL_SUPPLIER_DOMAINS = """
    select distinct d.domain_norm
      from crm.organization_domain d
      join crm.organization o on o.id = d.organization_id
     where d.removed_at is null
       and (o.kind in ('supplier', 'manufacturer')
            or exists (select 1 from crm.organization_relationship rel
                        where rel.organization_id = o.id and rel.role in ('supplier', 'manufacturer')
                          and (rel.valid_to is null or rel.valid_to > current_date)))
"""
# The Gmail threads of one case (`%(o)s`): any thread with an email linked to it, plus the threads
# its quote revisions came from — «Correos del caso» and the email reader read the same set.
_SQL_CASE_THREADS = """
                with threads as (
                    select sr.payload->>'gmail_thread_id' as thread_id
                      from crm.opportunity_evidence oe
                      join evidence.source_record sr on sr.id = oe.source_record_id
                     where oe.opportunity_id = %(o)s::uuid and oe.unlinked_at is null
                       and sr.kind = 'gmail_message' and sr.payload->>'gmail_thread_id' is not null
                    union
                    select sr.payload->>'gmail_thread_id'
                      from crm.quote_revision qr
                      join crm.quote q on q.id = qr.quote_id
                      join evidence.source_record sr on sr.id = qr.origin_source_record_id
                     where q.opportunity_id = %(o)s::uuid and sr.kind = 'gmail_message'
                       and sr.payload->>'gmail_thread_id' is not null
                )
"""
# The case's people. A participant created from an email address alone (contact_point only,
# `person_id` null) is shown as the CRM contact once a person claims that address: the person is
# resolved through the contact point (`coalesce(p.person_id, cp.person_id)`), so its name and phone
# follow (owner, 2026-10-22; phone-load fix 2026-11-19). Until then it is found by
# client_open_cases but not shown here.
# A participant R7/R21 added by its address alone has no person yet (`person_id` null): the card's
# contact is then that address, not «Sin contacto» (52 such on 45 open cases, replica 2026-11-23).
_SQL_PIPELINE_PARTICIPANTS = """
    select p.opportunity_id::text, pe.display_name as name, p.role, p.is_primary, pe.id::text as person_id,
           case when cp.kind = 'email' then cp.value_display end as address,
           -- Every address of the participant, so the case's newest writer finds their row.
           array(select lower(e.value_norm) from crm.contact_point e
                  where e.kind = 'email' and e.status = 'active'
                    and (e.id = p.contact_point_id or (pe.id is not null and e.person_id = pe.id))) as emails
      from crm.opportunity_participant p
      left join crm.contact_point cp on cp.id = p.contact_point_id
      left join crm.person pe on pe.id = coalesce(p.person_id, cp.person_id)
     where p.valid_to is null and (pe.id is not null or cp.kind = 'email')
     order by p.is_primary desc
"""

# Codes that stop a case from moving until an operator decides something. Everything else in a
# card's ``attention`` list is informational (``pending``), never a blocker.
BLOCKING_CODES = frozenset(
    {"shared_printed_number", "canonical_undetermined", "no_requesting_institution"}
)

#: Who clears each note (owner 2026-10-25: «there's no button to fix it»). ``person``: someone has
#: to act, and the dashboard offers the way; only these make a case «Pendiente». ``system``: the
#: worker clears it by itself. ``info``: nothing anyone can do from here — a fact about the record.
#: A PDF uploaded to Drive by hand is not seen (links are recorded by hash, by the archiver), so
#: «not in Drive» is a fact, not a task.
ATTENTION_OWNER: dict[str, str] = {
    "shared_printed_number": "person",
    "canonical_undetermined": "person",
    "no_requesting_institution": "person",
    "no_quote": "person",
    "document_not_in_drive": "info",
    "document_pending_drive": "system",
    "no_gmail_evidence": "info",
    "no_crm_contact": "info",
    "stuck_quote_emailed": "person",
    "stuck_quote_not_sent": "person",
    "stuck_stage_behind": "person",
    "stuck_reply_waiting": "person",
}

#: Stages after which a case waits on nothing (`crm.opportunity` terminal stages).
CLOSED_STAGES: frozenset[str] = frozenset({"won", "lost", "abandoned"})

ATTENTION_LABELS_ES: dict[str, str] = {
    "shared_printed_number": "El mismo número impreso aparece en otro caso",
    "canonical_undetermined": "Hay más de una revisión vigente: no se sabe cuál es la canónica",
    "no_requesting_institution": "Caso sin institución solicitante",
    "document_not_in_drive": "El PDF no está en Drive: no hay correo guardado del que archivarlo",
    "document_pending_drive": "PDF pendiente de archivar en Drive (lo archiva la próxima pasada)",
    "no_gmail_evidence": "Sin correo de Gmail vinculado a la última revisión",
    "no_quote": "Caso sin cotización registrada",
    "no_crm_contact": "Sin persona de contacto guardada en el CRM",
    # «Atascado» (owner 2026-11-25): what the rules should have done by now and did not.
    "stuck_quote_emailed": "Atascado: la cotización salió por correo pero no quedó como enviada",
    "stuck_quote_not_sent": "Atascado: cotización aprobada hace más de 2 días y nunca registrada como enviada",
    "stuck_stage_behind": "Atascado: tiene una cotización enviada y sigue en «Solicitada»",
    "stuck_reply_waiting": "Atascado: el cliente respondió hace más de 2 días y el caso sigue en «Enviada»",
}
#: The «Atascado» codes (`stuck_codes`), shown first in Hoy.
STUCK_CODES: frozenset[str] = frozenset(c for c in ATTENTION_OWNER if c.startswith("stuck_"))
#: How long a step may wait for its rule before the case reads «Atascado».
STUCK_AFTER = timedelta(days=2)


def live_drive_overview(
    revisions: set[str], live_drive_shas: set[str], ledgers: Mapping[str, DriveLink],
) -> dict[str, int | bool]:
    """Account for worker-filed PDFs as well as boot-time ledgers, by immutable SHA.

    The boot-time archive is not updated when the Drive worker uploads a new quotation.
    Counting only that archive makes the health panel incorrectly show new PDFs as absent
    until an API restart (and after a restart if no ledger was refreshed).
    """
    archived = set(ledgers) | live_drive_shas
    return {
        "configured": bool(archived),
        "documents": len(archived),
        "revisions_with_drive_file": len(revisions & archived),
        "revisions_total": len(revisions),
    }


def delivered(rev: Mapping[str, Any]) -> bool:
    """The revision reached the client: sent, or imported from the history of sent quotes. A
    Cotizador draft, one in review or approved but not yet sent has no email, no PDF filed and no
    reply to answer — it is the work in progress, never a quote that is missing something."""
    return rev.get("status") != "void" and (rev.get("status") == "sent" or rev.get("origin") == "historical_import")


def authored_contents(rev: Mapping[str, Any]) -> dict[str, Any] | None:
    """A Cotizador revision's amounts, from its own totals (written at approval) — the quote reader
    reads only PDFs that came in by email, so `quote_contents` never has one. The lines are in the
    Cotizador; None before approval."""
    if rev.get("origin") != "authored" or rev.get("authored_net") is None:
        return None
    currency = rev.get("quote_currency")
    net, tax, gross = (_money(rev.get(k)) for k in ("authored_net", "authored_tax", "authored_gross"))
    return {
        "currency": currency,
        "net_total": _money_text(net, currency),
        "net_source": "cotizador",
        "net_includes_optional": False,
        "tax_total": _money_text(tax, currency) if tax else None,
        "gross_total": _money_text(gross, currency) if tax else None,
        "lines": [],
    }


def case_money(revisions: Iterable[Mapping[str, Any]], won: tuple[str, int] | None = None) -> list[dict[str, Any]]:
    """The case's amount for the card, the board column and the panel header: the neto of the
    LAST SENT vigente revision (owner 2026-10-12), not a sum — a later quotation usually replaces
    an earlier one for the same request. A won case's is the revision it was won with (`won`:
    quote id and revision number), whichever was sent last (owner 2026-10-30: alternatives).
    One entry, or none for a case without a vigente revision.
    Its currency is "unread" (net_total "1") when that revision's PDF was never read; it also
    names the quotation and when it was sent, and how many vigente quotations the case has."""
    live = [r for r in revisions if r.get("is_active") and delivered(r)]
    winner = next((r for r in revisions if won and r.get("_quote_id") == won[0]
                   and r.get("revision_no") == won[1]), None)
    if not live and winner is None:
        return []
    last = winner or max(live, key=_sort_key_sent)
    c = last.get("contents")
    net = _money(c.get("net_total")) if c else None
    cur = c.get("currency") if c else None
    entry: dict[str, Any] = (
        {"currency": cur, "net_total": _money_text(net, cur) or "0"} if net is not None and cur
        else {"currency": "unread", "net_total": "1"}
    )
    entry.update(quote_number=last.get("quote_number"), revision_no=last.get("revision_no"),
                 sent_at=last.get("sent_at"), quote_count=len(live))
    return [entry]


def drive_links_from_records(revisions: Iterable[Mapping[str, Any]],
                             ledgers: Mapping[str, DriveLink]) -> dict[str, DriveLink]:
    """The ledgers' links plus every revision's `drive_file` record (`_SQL_PIPELINE_REVISIONS`).
    A ledger link wins for the same document: both name the file the archiver verified."""
    out = dict(ledgers)
    for r in revisions:
        rec = r.get("drive_record")
        if isinstance(rec, str):
            rec = json.loads(rec)
        sha = (r.get("pdf_sha256") or "").lower()
        if not rec or not sha or sha in out or not rec.get("drive_file_id"):
            continue
        file_id = str(rec["drive_file_id"])
        out[sha] = DriveLink(
            document_sha256=sha,
            file_id=file_id,
            file_url=rec.get("drive_web_view_link") or DRIVE_FILE_URL.format(file_id),
            folder_id=rec.get("drive_folder_id"),
            case_key=rec.get("case_key"),
            quote_number=rec.get("quote_number"),
            revision=rec.get("revision"),
            original_filename=rec.get("original_filename") or rec.get("file_name"),
            archive_status="archived_verified",
            ledger_crm_status=None,
            lifecycle=None,
            gmail_message_id=rec.get("gmail_message_id"),
            ledger="crm",
        )
    return out

# ────────────────────────────────────────────────────────── pure composition ──


#: The quote reader's refusal codes (apps/worker quote_reader.py); anything else is shown as «other».
QUOTE_READ_CODES = frozenset({"not_origenlab_quote", "too_many_disputed", "net_mismatch", "model_refused", "unreadable",
                              "no_text_layer", "request_failed", "write_failed", "hash_mismatch",
                              "attachment_not_in_eml", "footer_copied"})


def quote_reading_rows(rows: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The quote reader's refusals for Datos: which quotation, which revision, why (a code), when."""
    out = []
    for r in rows:
        norm = str(r.get("value_norm") or "")
        out.append({
            "quote_number": r.get("quote_number"),
            "revision_no": r.get("revision_no"),
            "sent_at": r.get("sent_at"),
            "code": r.get("code") if r.get("code") in QUOTE_READ_CODES else "other",
            "reader_version": ":".join(norm.split(":")[:2]) or None,
            "recorded_at": r.get("recorded_at"),
            "opportunity_id": r.get("opportunity_id"),
            "case_title": r.get("case_title"),
        })
    return out


def gmail_url(message_id: str | None) -> str | None:
    return GMAIL_MESSAGE_URL.format(message_id) if message_id else None


def _instant(value: Any) -> float:
    """An ISO timestamp as seconds since the epoch, for ordering across time zones; 0 if unreadable."""
    try:
        d = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return 0.0
    return d.timestamp() if d.tzinfo else d.replace(tzinfo=None).timestamp()


_REPLY_PREFIX_RE = re.compile(r"^\s*(?:(?:re|rv|fw|fwd|tr|aw|wg|sv)\s*:\s*)+", re.IGNORECASE)


_MONTHS_ES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")
#: Where a person's name, address or institution was learned (people first, Task 7).
LEARNED_BY_PERSON = "lo agregó una persona"
LEARNED_FROM_HEADER = "nombre en el correo"
LEARNED_BY_SYSTEM = "lo propuso el sistema"

#: The people rules' apply receipts (`people_rules_repository.APPLY_COMMAND`/`UNDO_COMMAND`), named
#: here so this read module does not import the write side.
_PEOPLE_APPLY = "apply_people_rule"
_PEOPLE_UNDO = "undo_people_rule"


def day_es(value: Any) -> str | None:
    """«21 oct»: the day an email was sent, in Santiago."""
    when = value if isinstance(value, datetime) else _aware(value)
    if when is None:
        return None
    from zoneinfo import ZoneInfo

    local = when.astimezone(ZoneInfo("America/Santiago"))
    return f"{local.day} {_MONTHS_ES[local.month - 1]}"


def learned_from(*, machine: bool, by_rules: bool, name_source: str | None, sent: Any) -> str:
    """The muted line beside a name, address or institution on the contact page."""
    if name_source == "operator":
        return LEARNED_BY_PERSON
    if name_source == "display_name":
        return LEARNED_FROM_HEADER
    if by_rules or name_source == "signature":
        day = day_es(sent)
        return f"firma del correo {day}" if day else "firma del correo"
    return LEARNED_BY_SYSTEM if machine else LEARNED_BY_PERSON


def person_provenance(cur: Any, person_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(other names, provenance) of one person: every live name, active address and open
    institution, where it was learned, whether the machine proposed it (`machine` — «Quitar» and
    «Confirmar» apply) and the people-rule receipt that made it (`receipt_id`, null when none or
    undone). `quitar_archives_person` says that receipt created the whole person (P3): its «Quitar»
    archives the contact, not just that row."""
    cur.execute(
        """
        select 'name' as kind, n.id::text as id, n.name_display as label, n.confirmation, n.source,
               n.origin_source_record_id::text as origin, n.created_at
          from crm.person_name n where n.person_id = %(p)s::uuid and n.removed_at is null
        union all
        select 'address', cp.id::text, cp.value_display, cp.confirmation, null,
               cp.origin_source_record_id::text, cp.created_at
          from crm.contact_point cp where cp.person_id = %(p)s::uuid and cp.status = 'active'
        union all
        select 'affiliation', a.id::text, o.name, a.confirmation, null,
               a.origin_source_record_id::text, a.created_at
          from crm.affiliation a join crm.organization o on o.id = a.organization_id
         where a.person_id = %(p)s::uuid and a.valid_to is null
         order by 1, 7, 2
        """,
        {"p": person_id},
    )
    facts = cur.fetchall()
    ids = [f[1] for f in facts]
    receipts: dict[str, str] = {}
    creates_person: set[str] = set()
    sent: dict[str, Any] = {}
    if ids:
        cur.execute(
            """
            select r.id::text, x.fact_id, r.response_body ->> 'rule_id'
              from platform.command_receipt r
             cross join lateral (values (r.response_body -> 'created' ->> 'person_name_id'),
                                        (r.response_body -> 'created' ->> 'contact_point_id'),
                                        (r.response_body -> 'created' ->> 'affiliation_id')) as x(fact_id)
             where r.command_name = %(apply)s and r.status = 'completed' and x.fact_id = any(%(ids)s)
               and not exists (select 1 from platform.command_receipt u
                                where u.command_name = %(undo)s and u.status = 'completed'
                                  and u.response_body ->> 'undoes_receipt_id' = r.id::text)
            """,
            {"apply": _PEOPLE_APPLY, "undo": _PEOPLE_UNDO, "ids": ids},
        )
        found = cur.fetchall()
        receipts = {fact_id: rid for rid, fact_id, _rule in found}
        creates_person = {fact_id for _rid, fact_id, rule in found if rule == "P3"}
        origins = sorted({f[5] for f in facts if f[5]})
        if origins:
            cur.execute("select id::text, coalesce(payload ->> 'sent_at', created_at::text) "
                        "from evidence.source_record where id = any(%s::uuid[])", (origins,))
            sent = dict(cur.fetchall())
    names: list[dict[str, Any]] = []
    provenance: list[dict[str, Any]] = []
    for kind, fact_id, label, confirmation, source, origin, _created in facts:
        machine = confirmation == "machine_proposed"
        provenance.append({
            "kind": kind, "id": fact_id, "label": label,
            "source_es": learned_from(machine=machine, by_rules=fact_id in receipts, name_source=source,
                                      sent=sent.get(origin) if origin else None),
            "machine": machine, "receipt_id": receipts.get(fact_id),
            "quitar_archives_person": fact_id in creates_person,
        })
        if kind == "name":
            names.append({"id": fact_id, "name": label, "source": source, "confirmation": confirmation,
                          "machine": machine})
    return names, provenance


def case_threads(rows: Iterable[Mapping[str, Any]], supplier_domains: Iterable[str] = ()) -> list[dict[str, Any]]:
    """A case's emails as Gmail cadenas (threads), newest activity first, for «Correos del caso».

    `rows` are the case's `gmail_message` evidence (`opportunity_threads`): thread id, message id,
    sent_at, subject, raw sender and recipients, direction and the documents the message carries.
    Each cadena is labelled by the outside party in it (who wrote to OrigenLab, or whom OrigenLab
    wrote to): «proveedor» when one of their domains is a registered supplier or manufacturer,
    «interno» when nobody outside OrigenLab takes part, else «cliente». A sender is shown by display
    name, else by domain: never the full address.
    """
    suppliers = {d.lower() for d in supplier_domains}
    by_thread: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        tid = r.get("thread_id")
        if not tid:
            continue
        enquirer = web_form_enquirer(r.get("sender"), r.get("web_form_reply_to"))
        if enquirer:
            # A web-quote-form submission: contacto@ mailed itself, the visitor is the Reply-To.
            name, addr, direction = "", enquirer, "inbound"
            domain = addr.rsplit("@", 1)[1].lower()
        else:
            pairs = [(n, a) for n, a in getaddresses([r.get("sender") or ""]) if a]
            name, addr = pairs[0] if pairs else ("", "")
            domain = addr.rsplit("@", 1)[1].lower() if "@" in addr else None
            direction = r.get("direction") or ("outbound" if domain in OWN_DOMAINS else "inbound")
        docs = r.get("documents")
        docs = json.loads(docs) if isinstance(docs, str) else (docs or [])
        if direction == "inbound":
            party = {domain} if domain and domain not in OWN_DOMAINS else set()
        else:
            party = {a.rsplit("@", 1)[1].lower() for _, a in getaddresses([(r.get("recipients") or "").replace(";", ",")])
                     if "@" in a} - set(OWN_DOMAINS)
        by_thread[tid].append({
            "_party": party,
            "message_id": r.get("message_id"),
            "sent_at": r.get("sent_at"),
            "direction": direction,
            "from": (name or "").strip() or (domain or None),
            "_domain": domain,
            "subject": r.get("subject"),
            "has_pdf": any(str(d.get("filename") or "").lower().endswith(".pdf") for d in docs if isinstance(d, dict)),
            "url": gmail_url(r.get("message_id")),
        })
    out: list[dict[str, Any]] = []
    for tid, msgs in by_thread.items():
        msgs.sort(key=lambda m: _instant(m.get("sent_at")))
        outside = set().union(*(m["_party"] for m in msgs))
        kind = "proveedor" if outside & suppliers else "interno" if not outside else "cliente"
        subject = next((m["subject"] for m in msgs if m.get("subject")), None)
        out.append({
            "thread_id": tid,
            "subject": _REPLY_PREFIX_RE.sub("", subject).strip() if subject else None,
            "kind": kind,
            "count": len(msgs),
            "last_at": msgs[-1].get("sent_at"),
            "url": msgs[-1].get("url"),
            "messages": [{k: v for k, v in m.items() if not k.startswith("_")} for m in reversed(msgs)],
        })
    out.sort(key=lambda t: _instant(t.get("last_at")), reverse=True)
    return out


def _first_address(recipients: str | None) -> tuple[str | None, int]:
    if not recipients:
        return None, 0
    # `getaddresses`, not a split on commas: «"Ruiz, Ana" <ana@…>» is one address, not two.
    pairs = [(name, addr) for name, addr in getaddresses([recipients.replace(";", ",")]) if addr]
    if not pairs:
        return None, 0
    name, addr = pairs[0]
    return (f"{name} <{addr}>" if name else addr), len(pairs)


def _aware(value: Any) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    return parsed if parsed.tzinfo is not None else None


def _only_to_us_or_suppliers(recipients: str | None, suppliers: set[str]) -> bool:
    """An email of ours whose every recipient is OrigenLab or a supplier: an internal forward or a
    price check, not a touch of the client. False when the recipients are unknown."""
    domains = {a.rsplit("@", 1)[1].strip().lower() for _, a in getaddresses([(recipients or "").replace(";", ",")])
               if "@" in a}
    return bool(domains) and domains <= set(OWN_DOMAINS) | suppliers


def last_contacts(rows: Iterable[Mapping[str, Any]], supplier_domains: Iterable[str] = ()) -> dict[str, dict[str, Any]]:
    """Per case, the newest email OrigenLab sent and the newest one it received on its threads.

    Pure, so it is tested without a database. A message without a usable `sent_at` is skipped;
    one message reached through two of the case's threads counts once. An email of ours sent only
    to OrigenLab or to suppliers (`supplier_domains`) is not a contact with the client: it is not
    the last outbound and not a follow-up in `sent_times` (audit 2026-11-23).
    """
    suppliers = {d.lower() for d in supplier_domains}
    out: dict[str, dict[str, Any]] = {}
    best: dict[tuple[str, str], datetime] = {}
    # The visitor of the case's newest web-form submission: still the case's contact when a later
    # email (their own reply, ours) is the newest one either way.
    enquirers: dict[str, tuple[datetime, str]] = {}
    # The newest institution the model read in a client's email, and the newest institutional
    # domain a client wrote from: «Asignar institución»'s suggestion (private, stripped like _enquirer).
    reads: dict[str, tuple[datetime, str]] = {}
    domains: dict[str, tuple[datetime, str]] = {}
    # Every email OrigenLab sent on the case, once each: the dashboard counts the follow-ups sent
    # since the quote (or the client's last email) to know the rhythm step, not just the last one.
    sent_times: dict[str, dict[str, datetime]] = defaultdict(dict)
    # The name each client address carries on the case's mail (its newest display name): the card
    # shows the person's name, not the bare address, for a contact the CRM knows only by address.
    names: dict[str, dict[str, tuple[datetime, str]]] = defaultdict(dict)
    for row in rows:
        at = _aware(row.get("sent_at"))
        if at is None:
            continue
        oid = row["opportunity_id"]
        enquirer = web_form_enquirer(row.get("sender"), row.get("web_form_reply_to"))
        if enquirer and (oid not in enquirers or enquirers[oid][0] < at):
            enquirers[oid] = (at, enquirer)
        direction = mail_direction(row.get("sender"), row.get("direction_hint"), row.get("comms_direction"),
                                   row.get("web_form_reply_to"))
        if direction == "inbound" and not enquirer and is_automatic_mail(row.get("sender"), row.get("triage_class")):
            continue  # a bounce or an out-of-office: nobody on the client's side wrote it
        if direction == "outbound" and _only_to_us_or_suppliers(row.get("recipients"), suppliers):
            continue  # an internal forward or a supplier price check on the case's thread
        if direction == "inbound" and not enquirer and _only_to_us_or_suppliers(row.get("sender"), suppliers):
            continue  # the supplier answering our price check, not the client
        if direction == "inbound":
            read = (row.get("requester_read") or "").strip()
            subject = " ".join((row.get("subject") or "").split())
            if not read and enquirer and subject.startswith(WEB_FORM_SUBJECT_PREFIX):
                # The form's required «Institución o empresa», which it writes into the subject.
                read = subject[len(WEB_FORM_SUBJECT_PREFIX):].strip()
            if read and (oid not in reads or reads[oid][0] < at):
                reads[oid] = (at, read[:200])
            writer = enquirer or next((addr for _, addr in getaddresses([row.get("sender") or ""]) if "@" in addr), None)
            domain = writer.rsplit("@", 1)[1].strip().lower() if writer else None
            if domain and domain not in FREE_MAIL_DOMAINS and domain not in OWN_DOMAINS \
                    and (oid not in domains or domains[oid][0] < at):
                domains[oid] = (at, domain)
        if direction == "outbound":
            sent_times[oid][row.get("gmail_message_id") or at.isoformat()] = at
        if not enquirer:
            for name, address in getaddresses([row.get("sender") or "", row.get("recipients") or ""]):
                address, name = address.strip().lower(), name.strip().strip('"')
                if name and "@" not in name and "@" in address and address.rsplit("@", 1)[1] not in OWN_DOMAINS \
                        and (address not in names[oid] or names[oid][address][0] < at):
                    names[oid][address] = (at, name)
        key = (row["opportunity_id"], direction)
        if key in best and best[key] >= at:
            continue
        best[key] = at
        out.setdefault(row["opportunity_id"], {"outbound": None, "inbound": None})[direction] = {
            "at": at.isoformat(),
            "subject": row.get("subject"),
            "url": gmail_url(row.get("gmail_message_id")),
        }
        if direction == "inbound" and row.get("no_reply"):
            out[row["opportunity_id"]][direction]["no_reply"] = True
        if direction == "outbound":
            # Whom we wrote to, as an opaque ref: Hoy joins two cases chased at the same person
            # without the address ever reaching the browser.
            client = [a for a in addresses_in(row.get("recipients"))
                      if a.rsplit("@", 1)[-1] not in set(OWN_DOMAINS) | suppliers]
            if client:
                out[row["opportunity_id"]][direction]["to_ref"] = address_ref(client[0])
        if enquirer:
            # A web-quote-form submission: the From's name is OrigenLab's own, never the client's.
            continue
        # Display-header evidence, not an accepted CRM person or institution. Never pass a
        # bare mailbox as a name: viewer responses must not acquire an unmasked address.
        sender_names = [name.strip() for name, _ in getaddresses([row.get("sender") or ""])
                        if name.strip() and "@" not in name]
        if len(sender_names) == 1:
            out[row["opportunity_id"]][direction]["sender_name"] = sender_names[0]
        if direction == "inbound":
            # Private to `compose_pipeline`: who wrote last is the case's contact (owner 2026-11-25).
            writer = next((a.strip().lower() for _, a in getaddresses([row.get("sender") or ""]) if "@" in a), None)
            if writer:
                out[row["opportunity_id"]][direction]["_writer"] = writer
    for oid, seen in names.items():
        for direction in ("inbound", "outbound"):
            if (out.get(oid) or {}).get(direction) is not None:
                out[oid][direction]["_names"] = {a: n for a, (_, n) in seen.items()}
    for oid, times in sent_times.items():
        outbound = out.get(oid, {}).get("outbound")
        if outbound is not None:
            # Oldest first, the newest 30: more than enough for a 4-step rhythm.
            outbound["sent_times"] = [t.isoformat() for t in sorted(times.values())][-30:]
    for oid, (_, enquirer) in enquirers.items():
        # Private to `compose_pipeline` (the card's contact); stripped from the card's last_contact.
        out[oid]["inbound"]["_enquirer"] = enquirer
    for oid in set(reads) | set(domains):
        inbound = out.get(oid, {}).get("inbound")
        if inbound is not None:
            inbound["_requester_read"] = reads[oid][1] if oid in reads else None
            inbound["_requester_domain"] = domains[oid][1] if oid in domains else None
    return out


def _sort_key_sent(rev: Mapping[str, Any]) -> tuple[str, int]:
    return (str(rev.get("sent_at") or ""), int(rev.get("revision_no") or 0))


def forwarded_requester(email: str | None, company: str | None) -> tuple[str | None, str | None]:
    """«Asignar institución»'s suggestion for a case opened from a forwarded request: the company
    the worker read and the customer's institutional domain (never free mail, never our own)."""
    name = (company or "").strip()[:200] or None
    address = (email or "").strip().lower()
    domain = address.rsplit("@", 1)[1] if "@" in address else None
    if domain in FREE_MAIL_DOMAINS or domain in OWN_DOMAINS:
        domain = None
    return name, domain


def stuck_codes(opp: Mapping[str, Any], revisions: list[Mapping[str, Any]],
                inbound: Mapping[str, Any] | None, now: datetime | None) -> list[str]:
    """«Atascado»: a step a rule should have taken and has not (owner 2026-11-25, three emailed quotes
    sat in «Solicitada» for days). Read from the card's own rows, on every load; nothing is written.
    No clock (`now` None), no codes."""
    if now is None:
        return []
    stage = opp.get("stage")
    paused = bool(opp.get("paused_until")) and str(opp["paused_until"]) > now.astimezone(SANTIAGO).date().isoformat()
    live = [r for r in revisions if not r.get("_superseded")]
    approved = [r for r in live if r.get("status") == "approved" and r.get("origin") == "authored"]
    sent = [t for r in live if r.get("status") == "sent" and (t := _aware(r.get("sent_at")))]
    out: list[str] = []
    if any(r.get("_emailed_at") for r in approved):
        out.append("stuck_quote_emailed")
    elif not paused and any((t := _aware(r.get("_approved_at"))) and now - t > STUCK_AFTER for r in approved):
        out.append("stuck_quote_not_sent")
    if sent and stage in ("lead", "qualifying", "qualified"):
        out.append("stuck_stage_behind")
    wrote = _aware((inbound or {}).get("at"))
    if (stage == "quoting" and not paused and sent and wrote and not (inbound or {}).get("no_reply")
            and wrote > max(sent) and now - wrote > STUCK_AFTER):
        out.append("stuck_reply_waiting")
    return out


def compose_pipeline(
    opportunities: list[Mapping[str, Any]],
    case_organizations: list[Mapping[str, Any]],
    quotes: list[Mapping[str, Any]],
    revisions: list[Mapping[str, Any]],
    sources: Mapping[str, Mapping[str, Any]],
    participants: list[Mapping[str, Any]],
    drive: Mapping[str, DriveLink],
    contacts: Mapping[str, Mapping[str, Any]] | None = None,
    tasks: list[Mapping[str, Any]] | None = None,
    notes: list[Mapping[str, Any]] | None = None,
    documents: list[Mapping[str, Any]] | None = None,
    last_calls: list[Mapping[str, Any]] | None = None,
    phones: Mapping[str, Mapping[str, Any]] | None = None,
    call_counts: Mapping[str, Mapping[str, Any]] | None = None,
    last_calls_any: list[Mapping[str, Any]] | None = None,
    recent_notes: list[Mapping[str, Any]] | None = None,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Build one card per opportunity. Pure: every input is a plain row, so this is unit-tested
    without a database. Never invents a value — an absent field stays ``None`` and is explained
    in ``attention``."""
    docs_by_opp: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in documents or []:
        docs_by_opp[row["opportunity_id"]].append({k: v for k, v in row.items() if k != "opportunity_id"})
    orgs_by_opp: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for row in case_organizations:
        orgs_by_opp[row["opportunity_id"]].append(row)
    people_by_opp: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for row in participants:
        people_by_opp[row["opportunity_id"]].append(row)
    revs_by_quote: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for row in revisions:
        revs_by_quote[row["quote_id"]].append(row)
    quotes_by_opp: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    opps_by_number: dict[str, set[str]] = defaultdict(set)
    for row in quotes:
        quotes_by_opp[row["opportunity_id"]].append(row)
        if row.get("number_origin") == "printed_historical":
            opps_by_number[row["quote_number"]].add(row["opportunity_id"])

    tasks_by_opp: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in sorted(tasks or [], key=lambda r: (str(r["due_at"]), r["task_id"])):
        tasks_by_opp[row["opportunity_id"]].append({
            "task_id": row["task_id"], "title": row["title"], "due_at": row["due_at"],
            "version": row["version"], "owner": row.get("owner_display_name"),
            "created_at": row.get("created_at"),
        })

    # The newest active note per case. `_SQL_PIPELINE_NOTES` already returns one row per case
    # (`distinct on`); the reduction here keeps the pure function honest for any caller.
    note_by_opp: dict[str, dict[str, Any]] = {}
    for row in notes or []:
        current = note_by_opp.get(row["opportunity_id"])
        if current is None or str(row["created_at"]) > str(current["created_at"]):
            note_by_opp[row["opportunity_id"]] = {
                "created_at": row["created_at"], "body": row["body"],
                "author": row.get("author_display_name"),
            }

    # The newest answered call per case (`_SQL_PIPELINE_LAST_CALLS`, one row per case already).
    call_by_opp: dict[str, dict[str, Any]] = {}
    for row in last_calls or []:
        current = call_by_opp.get(row["opportunity_id"])
        if current is None or str(row["at"]) > str(current["at"]):
            call_by_opp[row["opportunity_id"]] = {"at": row["at"], "outcome": row["outcome"]}

    # The newest call on each case, whatever its outcome (`_SQL_PIPELINE_LAST_CALL_ANY`).
    call_any_by_opp: dict[str, dict[str, Any]] = {}
    for row in last_calls_any or []:
        current = call_any_by_opp.get(row["opportunity_id"])
        if current is None or str(row["at"]) > str(current["at"]):
            call_any_by_opp[row["opportunity_id"]] = {
                "at": row["at"], "outcome": row["outcome"], "author_name": row.get("author_display_name")}

    # The three newest notes and calls per case (`_SQL_PIPELINE_RECENT_NOTES`), newest first.
    recent_by_opp: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in sorted(recent_notes or [], key=lambda r: str(r["at"]), reverse=True):
        kept = recent_by_opp[row["opportunity_id"]]
        if len(kept) < 3:
            kept.append({"at": row["at"], "body": row["body"], "kind": row.get("kind"),
                         "outcome": row.get("outcome"), "author": row.get("author_display_name")})

    cards: list[dict[str, Any]] = []
    for opp in opportunities:
        oid = opp["opportunity_id"]
        attention: list[str] = []
        quote_cards: list[dict[str, Any]] = []
        all_revs: list[dict[str, Any]] = []
        for q in sorted(quotes_by_opp.get(oid, []), key=lambda r: r["quote_number"]):
            revs = sorted(revs_by_quote.get(q["quote_id"], []), key=lambda r: r["revision_no"])
            # A Cotizador draft (or one in review) is not a second vigente revision: approving it
            # is what replaces the earlier one (`_supersede_current`).
            active = [r for r in revs if r["status"] not in ("void", "draft", "in_review")
                      and r.get("superseded_by_revision_no") is None]
            if len(active) > 1:
                attention.append("canonical_undetermined")
            if len(opps_by_number.get(q["quote_number"], ())) > 1:
                attention.append("shared_printed_number")
            rev_cards = []
            for r in revs:
                src = sources.get(r.get("origin_source_record_id") or "") or {}
                sha = (r.get("pdf_sha256") or "").lower() or None
                doc_name = None
                for d in src.get("documents") or []:
                    if sha and str(d.get("sha256", "")).lower() == sha:
                        doc_name = d.get("filename")
                link = drive.get(sha) if sha else None
                if doc_name is None and link is not None:
                    doc_name = link.original_filename
                rc = {
                    "revision_id": r["revision_id"],
                    "revision_no": r["revision_no"],
                    "status": r["status"],
                    "origin": r.get("origin"),
                    "sent_at": r.get("sent_at"),
                    "superseded_by_revision_no": r.get("superseded_by_revision_no"),
                    "is_active": r in active,
                    "document": {"sha256": sha, "filename": doc_name} if sha else None,
                    "gmail": (
                        {
                            "source_record_id": r.get("origin_source_record_id"),
                            "message_id": src.get("gmail_message_id"),
                            "thread_id": src.get("gmail_thread_id"),
                            "url": gmail_url(src.get("gmail_message_id")),
                            "subject": src.get("subject_raw"),
                        }
                        if src.get("gmail_message_id")
                        else {
                            "source_record_id": None,
                            "message_id": r["sent_gmail_message_id"],
                            "thread_id": r.get("sent_gmail_thread_id"),
                            "url": gmail_url(r["sent_gmail_message_id"]),
                            "subject": r.get("sent_subject"),
                        }
                        if r.get("sent_gmail_message_id")
                        else None
                    ),
                    "drive": link.as_dict() if link else None,
                    # The archiver files a PDF from the captured `.eml` it came in or was sent in;
                    # without one it never will. It skips void revisions and revisions with no PDF
                    # hash (drive_filing.py).
                    "drive_pending": (link is None and bool(src.get("has_eml") or r.get("sent_has_eml"))
                                      and r.get("status") != "void" and sha is not None),
                    "quote_number": q["quote_number"],
                    "_quote_id": q["quote_id"],
                    "contents": quote_contents(r) or authored_contents(r),
                    "_recipients": src.get("recipients"),
                    "_approved_at": r.get("approved_at"),
                    "_emailed_at": r.get("emailed_unrecorded_at"),
                    "_superseded": r.get("superseded_by_revision_no") is not None,
                }
                rev_cards.append(rc)
                all_revs.append(rc)
            quote_cards.append(
                {
                    "quote_id": q["quote_id"],
                    "quote_number": q["quote_number"],
                    "number_origin": q.get("number_origin"),
                    "outcome": quote_outcome(q["quote_id"], opp.get("won_quote_id")),
                    "revisions": [{k: v for k, v in rc.items() if not k.startswith("_")} for rc in rev_cards],
                }
            )

        latest = max(all_revs, key=_sort_key_sent) if all_revs else None
        # The next step follows the newest revision still alive: a voided one is no work to finish.
        live_latest = max((r for r in all_revs if r.get("status") != "void"), key=_sort_key_sent, default=None)
        requesting = [o for o in orgs_by_opp.get(oid, []) if o["role"] == "requesting_institution"]
        organization = None
        if opp.get("organization_id"):
            organization = {
                "organization_id": opp["organization_id"],
                "name": opp.get("organization_name"),
                "confirmation": opp.get("organization_confirmation"),
                # The compare-and-set token «Confirmar institución» sends back.
                "version": opp.get("organization_version"),
            }
        elif requesting:
            organization = {
                "organization_id": requesting[0]["organization_id"],
                "name": requesting[0]["name"],
                "confirmation": requesting[0].get("confirmation"),
                "version": requesting[0].get("organization_version"),
            }
        suggestion: dict[str, Any] | None = None
        if organization is None:
            attention.append("no_requesting_institution")
            inbound_seen = ((contacts or {}).get(oid) or {}).get("inbound") or {}
            read, domain = inbound_seen.get("_requester_read"), inbound_seen.get("_requester_domain")
            if not (read or domain):
                read, domain = forwarded_requester(opp.get("forwarded_email"), opp.get("forwarded_company"))
            if read or domain:
                suggestion = {"name": read, "domain": domain}
        if not quote_cards:
            attention.append("no_quote")

        on_case = people_by_opp.get(oid, [])
        people = [p for p in on_case if p.get("person_id")]
        by_address = [p["address"] for p in on_case if not p.get("person_id") and p.get("address")]
        inbound_seen = ((contacts or {}).get(oid) or {}).get("inbound") or {}
        seen_names = inbound_seen.get("_names") or (((contacts or {}).get(oid) or {}).get("outbound") or {}).get("_names") or {}
        # Who wrote last is the contact (owner 2026-11-25: the person writing, not the first one saved).
        writer = inbound_seen.get("_writer")
        writing = next((p for p in on_case if writer and writer in (p.get("emails") or ())), None) if writer else None
        contact: dict[str, Any] | None = None
        others = max(len({p.get("person_id") or p.get("address") for p in on_case}) - 1, 0)
        if writing is not None and writing.get("person_id"):
            contact = {"source": "crm_participant", "name": writing.get("name"), "address": None, "others": others,
                       "person_id": writing.get("person_id")}
        elif writer and writer != (inbound_seen.get("_enquirer") or "").lower():
            # `_writer` is only set by a direct email (a form submission never sets it), so a person
            # who wrote after an earlier web-form visitor is the contact; the visitor replying is not.
            contact = {"source": "gmail_recipient", "name": seen_names.get(writer), "address": writer,
                       "others": others if writing is not None else len(on_case), "address_ref": address_ref(writer)}
            if not people:  # a saved person on the case is still a CRM contact, whoever wrote last
                attention.append("no_crm_contact")
        elif people:
            contact = {"source": "crm_participant", "name": people[0].get("name"), "address": None, "others": len(people) - 1,
                       "person_id": people[0].get("person_id")}
        else:
            address, n = _first_address(latest.get("_recipients") if latest else None)
            enquirer = (((contacts or {}).get(oid) or {}).get("inbound") or {}).get("_enquirer")
            if not address and not enquirer and by_address:
                address, n = by_address[0], len(by_address)
            if not address and enquirer:
                # Nobody on the case and no quote sent yet, but it came from the web form: the
                # visitor who filled it in (its Reply-To) is the contact.
                contact = {"source": "web_form", "name": None, "address": enquirer, "others": 0,
                           "address_ref": address_ref(enquirer)}
            elif address:
                bare = addresses_in(address)
                contact = {
                    "source": "gmail_recipient", "name": seen_names.get(bare[0].lower()) if bare else None,
                    "address": address, "others": max(n - 1, 0),
                    # Joins this card to its equipment interests even when the address is masked.
                    "address_ref": address_ref(bare[0]) if bare else None,
                }
            attention.append("no_crm_contact")

        # «Ventas › Seguimiento»: the contact person's phone (confirmed first), when the CRM has one.
        phone = None
        if contact is not None:
            phone = (phones or {}).get("person:" + str(contact.get("person_id") or ""))
            if phone is None and contact.get("address"):
                bare = addresses_in(contact["address"])
                phone = (phones or {}).get("email:" + normalize_email(bare[0])) if bare else None
            if phone is None:
                # None saved: the one their own signature states, «por confirmar».
                person = contact.get("person_id")
                own = [e for p in on_case if person and p.get("person_id") == person for e in p.get("emails") or ()]
                own += [normalize_email(a) for a in addresses_in(contact.get("address") or "")]
                phone = next(((phones or {})["signature:" + e] for e in own if "signature:" + e in (phones or {})), None)
        if contact is not None:
            contact["phone"] = phone["phone"] if phone else None
            contact["phone_confirmed"] = bool(phone["confirmed"]) if phone else None

        drive_folder = None
        for rc in sorted(all_revs, key=_sort_key_sent, reverse=True):
            if rc["drive"] and rc["drive"]["folder_id"]:
                drive_folder = {
                    "source": "archive_ledger",
                    "folder_id": rc["drive"]["folder_id"],
                    "url": rc["drive"]["folder_url"],
                }
                break
        # Drive and Gmail are asked of the newest revision that reached the client: a Cotizador
        # draft (or one in review) has no email and nothing to file yet, and is not missing either.
        out = [rc for rc in all_revs if delivered(rc)]
        last_out = max(out, key=_sort_key_sent) if out else None
        if last_out is not None:
            if last_out["drive"] is None:
                attention.append("document_pending_drive" if last_out.get("drive_pending") else "document_not_in_drive")
            if last_out["gmail"] is None:
                attention.append("no_gmail_evidence")

        attention += stuck_codes(opp, all_revs, ((contacts or {}).get(oid) or {}).get("inbound"), now)
        seen: set[str] = set()
        ordered = [c for c in attention if not (c in seen or seen.add(c))]
        # A closed case keeps its notes but never blocks (owner decision 2026-10-09): nothing
        # waits on it, and a blocker nobody needs to clear hides the ones that matter.
        closed = bool(opp.get("closed_at")) or opp.get("stage") in CLOSED_STAGES
        # Owner 2026-10-12: nor does it carry notes — a closed case is «al día», nothing to fix.
        if closed:
            ordered = []
        blocked = [] if closed else [c for c in ordered if c in BLOCKING_CODES]
        cards.append(
            {
                "opportunity_id": oid,
                "title": opp["title"],
                "stage": opp["stage"],
                # The version a case command compares against («Cambiar etapa», «Marcar ganada»).
                "version": opp.get("version"),
                "created_at": opp.get("created_at"),
                # When the client asked (the origin email), else when the case was opened.
                "requested_at": opp.get("requested_at") or opp.get("created_at"),
                "updated_at": opp.get("updated_at"),
                "closed_at": opp.get("closed_at"),
                "close_reason": opp.get("close_reason"),
                # The channel the case came from (`case_origin.py`); null = nobody classified it.
                "origin": opp.get("origin"),
                # «En pausa hasta…» (2026-11-13): the Santiago day the pause comes back and why, both
                # or neither. The Tablero's «En pausa», Hoy's «Vuelve de pausa» and «Mover a…» read them.
                "paused_until": opp.get("paused_until"),
                "pause_reason": opp.get("pause_reason"),
                # «Condición de pago» and the estimated delivery day (2026-12-04): the finance calendar's inputs.
                "payment_terms": opp.get("payment_terms"),
                "expected_delivery_on": opp.get("expected_delivery_on"),
                "organization": organization,
                # Confirmation of this institution's ROLE on this case, not its
                # general CRM organization-record confirmation.
                "requesting_institution_confirmation": (
                    requesting[0].get("confirmation") if requesting else None
                ),
                # Machines may suggest "mentioned", not a requesting institution.
                # The exact row ID permits a separate, human-reviewed role decision.
                # What the model read in the client's email and the domain they wrote from: a
                # suggestion «Asignar institución» opens with, never an institution by itself.
                "requester_suggestion": suggestion,
                "pending_institution_mentions": [
                    {
                        "opportunity_organization_id": o["opportunity_organization_id"],
                        "organization_id": o["organization_id"],
                        "name": o["name"],
                    }
                    for o in orgs_by_opp.get(oid, [])
                    if o["role"] == "mentioned"
                    and o["confirmation"] == "machine_proposed"
                    and o.get("opportunity_organization_id")
                ],
                "other_organizations": [
                    {"organization_id": o["organization_id"], "name": o["name"], "role": o["role"]}
                    for o in orgs_by_opp.get(oid, [])
                    if o["role"] != "requesting_institution"
                ],
                "contact": contact,
                "quotes": quote_cards,
                "quote_numbers": [q["quote_number"] for q in quote_cards],
                "revision_count": len(all_revs),
                "money": case_money(all_revs, (opp["won_quote_id"], opp["won_revision_no"])
                                    if opp.get("won_quote_id") else None),
                # The documents a person attached to the case (its purchase order), newest first.
                "documents": docs_by_opp.get(oid, []),
                "latest_revision": (
                    {k: v for k, v in latest.items() if not k.startswith("_")} if latest else None
                ),
                "drive_folder": drive_folder,
                # «Último contacto»: the newest email each way on the case's Gmail threads
                # (`last_contacts`); null for a case with no captured thread.
                "last_contact": {
                    way: ({k: v for k, v in seen.items() if not k.startswith("_")} if seen else None)
                    for way, seen in ((contacts or {}).get(oid) or {"outbound": None, "inbound": None}).items()
                },
                "attention": [
                    {"code": c, "label": ATTENTION_LABELS_ES[c], "blocking": c in blocked,
                     "owner": ATTENTION_OWNER[c]}
                    for c in ordered
                ],
                # «Pendiente» only when a person has something to do (`ATTENTION_OWNER`).
                "status": "blocked" if blocked else (
                    "pending" if any(ATTENTION_OWNER[c] == "person" for c in ordered) else "ok"),
                # Open `crm.task` rows (W11), earliest due first. A case whose earliest open task
                # is due after today is «En pausa hasta…» on the dashboard.
                "open_tasks": tasks_by_opp.get(oid, []),
                # The newest active note on the case (`crm.note`), or null: «Hoy» counts one
                # written after the client's last email as answered.
                "last_note": note_by_opp.get(oid),
                # The newest call the client answered (contestó · reunión), or null: a follow-up
                # touch on «Hoy», like an email we sent.
                "last_call": call_by_opp.get(oid),
                # «Ventas › Seguimiento»: who follows the case and by which channel (nulls when unset), how
                # many calls it has had (all, and today in Santiago), and the newest call of any outcome.
                "follow_up": {
                    "operator_id": opp.get("follow_up_operator_id"),
                    "operator_name": opp.get("follow_up_operator_name"),
                    "channel": opp.get("follow_up_channel"),
                },
                "call_counts": {
                    "total": int((call_counts or {}).get(oid, {}).get("total", 0)),
                    "today": int((call_counts or {}).get(oid, {}).get("today", 0)),
                },
                "last_call_any": call_any_by_opp.get(oid),
                "recent_notes": recent_by_opp.get(oid, []),
                "next_action": task_next_action(tasks_by_opp.get(oid, []))
                or suggest_next_action(opp, blocked, live_latest, last_contact=(contacts or {}).get(oid)),
            }
        )
    return cards


_FOLLOW_UP_TITLE = re.compile(r"^\s*seguimiento\b", re.IGNORECASE)


def task_next_action(open_tasks: list[Mapping[str, Any]]) -> dict[str, Any] | None:
    """The case's próximo contacto, when it has an open task: the earliest «Seguimiento …» reminder,
    else the earliest other task (the dashboard's `nextContact`, one rule on every screen). A stored
    next action beats a suggestion. `open_tasks` arrive sorted by due date."""
    if not open_tasks:
        return None
    follow_ups = [t for t in open_tasks if _FOLLOW_UP_TITLE.match(str(t["title"] or ""))]
    first = (follow_ups or open_tasks)[0]
    return {"text": first["title"], "source": "task", "due_at": first["due_at"]}


def suggest_next_action(
    opp: Mapping[str, Any], blocked: list[str], latest: Mapping[str, Any] | None, *,
    last_contact: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """A deterministic suggestion, labelled as such — ``crm.task`` holds no stored next action.

    For a quoted case it names the last touch, on the dashboard's one clock (`lastTouch` in
    `caseDisplay.ts`): the client's newest email after the quote means «Responder …»; OrigenLab's
    newest email after the quote means «(último contacto …)»; else «(enviada …)». A note is never a
    touch: it is a reminder to oneself, not a contact with the client.
    """
    if "no_requesting_institution" in blocked:
        text = "Confirmar la institución solicitante"
    elif "shared_printed_number" in blocked:
        text = "Decidir a qué caso pertenece el número impreso compartido"
    elif "canonical_undetermined" in blocked:
        text = "Anular o reemplazar la revisión duplicada"
    elif opp.get("closed_at"):
        text = "Caso cerrado — sin acción"
    elif latest is None:
        text = "Registrar la cotización del caso"
    elif not delivered(latest):
        # The newest revision is still in the Cotizador: finishing it is the next step, not a reply.
        verb = "Enviar" if latest.get("status") == "approved" else "Terminar y enviar"
        text = f"{verb} la cotización {latest['quote_number']}"
    elif opp.get("stage") in ("quoting", "negotiating"):
        touch, by = _last_touch(latest.get("sent_at"), last_contact)
        if by == "client":
            text = f"Responder al correo del {_short_date(touch)} sobre {latest['quote_number']}"
        else:
            when = _short_date(touch)
            label = "último contacto" if by == "us" else "enviada"
            text = f"Hacer seguimiento de {latest['quote_number']}" + (f" ({label} {when})" if when else "")
    else:
        text = "Revisar el caso"
    return {"text": text, "source": "suggested", "due_at": None}


def _last_touch(sent_at: Any, last_contact: Mapping[str, Any] | None) -> tuple[Any, str]:
    """The last touch after the quote and whose it is: ``client``, ``us`` or ``quote``. Only email
    counts — a note is a reminder to oneself, not a contact — and only after the quote went out."""
    def ts(value: Any) -> datetime | None:
        if not value:
            return None
        try:
            return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            return None

    sent = ts(sent_at)
    after = lambda t: t is not None and (sent is None or t > sent + timedelta(minutes=1))  # noqa: E731
    inbound = (last_contact or {}).get("inbound") or {}
    outbound = (last_contact or {}).get("outbound") or {}
    client = ts(inbound.get("at"))
    mail = ts(outbound.get("at"))
    client = client if after(client) else None
    mail = mail if after(mail) else None
    if client and (mail is None or client >= mail):
        return inbound.get("at"), "client"
    if mail:
        return outbound.get("at"), "us"
    return sent_at, "quote"


def _short_date(value: Any) -> str | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).strftime("%d-%m-%Y")
    except ValueError:
        return None


_TYPED_QUOTE_NUMBER = re.compile(r"^(\d+)(.*)-(\d{2,4})$")


def quote_number_order(number: str | None) -> tuple[int, int, str]:
    """Sort key for a quote number as people typed it: (year, five-digit correlative, rest).

    The correlative is meant to be five digits ("01246-26"), but folders also say "1013-26"
    (leading zero dropped) and "012392-26" (a revision digit glued on). Padding to five and
    reading only the first five puts each where its correlative says. Anything else sorts last.
    """
    m = _TYPED_QUOTE_NUMBER.match((number or "").strip())
    if not m:
        return (-1, -1, number or "")
    digits, suffix, year = m.groups()
    correlative, rest = digits.zfill(5)[:5], digits.zfill(5)[5:]
    return (int(year), int(correlative), rest + suffix)


_DRIVE_ARCHIVE_CRM_KEYS = ("revision_no", "quote_number", "opportunity_id", "opportunity_title", "organization_name")


def drive_archive_from(
    rows: Iterable[Mapping[str, Any]], ledgers: Mapping[str, DriveLink], *, configured: bool
) -> dict[str, Any]:
    """Pure: `rows` are the CRM revisions with a PDF hash, each with its `drive_file` record when
    the cron filed it (`drive_record`, may be a JSON string). The archive is the ledgers plus
    those records (`drive_links_from_records`); a revision counts as «sin PDF en Drive» only when
    neither names its hash."""
    rows = list(rows)
    drive = drive_links_from_records(rows, ledgers)
    crm = {
        (r.get("sha") or r.get("pdf_sha256") or "").lower(): {k: r.get(k) for k in _DRIVE_ARCHIVE_CRM_KEYS}
        for r in rows if r.get("sha") or r.get("pdf_sha256")
    }
    out = compose_drive_archive(drive, crm)
    # As `pipeline()` does: the cron's records make the archive real even before any boot ledger
    # is mounted, so the page must not say «registros no cargados» while listing folders.
    out["configured"] = configured or bool(drive)
    out["crm_revisions_without_drive_file"] = sorted(
        ({"sha256": s, **v} for s, v in crm.items() if s not in drive),
        key=lambda r: r["quote_number"] or "",
    )
    return out


def compose_drive_archive(
    drive: Mapping[str, DriveLink], crm_revisions: Mapping[str, Mapping[str, Any]]
) -> dict[str, Any]:
    """Group the archive ledgers by case folder and say, per document, whether the CRM holds it."""
    folders: dict[str, dict[str, Any]] = {}
    for link in drive.values():
        key = link.folder_id or f"nofolder:{link.case_key}"
        folder = folders.setdefault(
            key,
            {
                "folder_id": link.folder_id,
                "folder_url": DRIVE_FOLDER_URL.format(link.folder_id) if link.folder_id else None,
                "case_key": link.case_key,
                "documents": [],
            },
        )
        crm = crm_revisions.get(link.document_sha256)
        folder["documents"].append(
            {
                **link.as_dict(),
                "gmail_url": gmail_url(link.gmail_message_id),
                "in_crm": crm is not None,
                "crm": dict(crm) if crm else None,
                "ledger_crm_status": link.ledger_crm_status,
            }
        )
    out = []
    for f in folders.values():
        f["documents"].sort(key=lambda d: (d.get("quote_number") or "", d.get("revision") or 0))
        f["quote_numbers"] = sorted({d["quote_number"] for d in f["documents"] if d.get("quote_number")})
        f["in_crm"] = sum(1 for d in f["documents"] if d["in_crm"])
        f["organization_name"] = next(
            (d["crm"]["organization_name"] for d in f["documents"] if d["crm"] and d["crm"].get("organization_name")),
            None,
        )
        out.append(f)
    out.sort(key=lambda f: quote_number_order((f["quote_numbers"][:1] or [None])[0]), reverse=True)
    docs = [d for f in out for d in f["documents"]]
    return {
        "source": "archive_ledger",
        "ledgers": sorted({d["ledger"] for d in docs}),
        "folders": out,
        "totals": {
            "folders": len(out),
            "documents": len(docs),
            "in_crm": sum(1 for d in docs if d["in_crm"]),
            "not_in_crm": sum(1 for d in docs if not d["in_crm"]),
        },
    }


# ─────────────────────────────────────────────────────────────── repository ──


if TYPE_CHECKING:
    from origenlab_api.v2.marketing_audience import AudienceInputs


class CrmWorkspaceRepository:
    """Read queries for ``/v2/workspace/*``. Same ``(connect, dsn)`` wiring as the cockpit."""

    def __init__(
        self,
        connect: Any,
        dsn: str,
        drive: Mapping[str, DriveLink] | None = None,
        statement_timeout_ms: int = 30_000,
    ) -> None:
        self._connect = connect
        self._dsn = dsn
        self._drive: Mapping[str, DriveLink] = drive or {}
        self._statement_timeout_ms = statement_timeout_ms
        from origenlab_api.v2.operations import FactsCache
        from origenlab_api.v2.infrastructure import RenderCache

        self._facts_cache = FactsCache(30)
        self._render_cache = RenderCache()

    @property
    def drive_configured(self) -> bool:
        return bool(self._drive)

    @contextmanager
    def _read(self):  # type: ignore[no-untyped-def]
        with self._connect(self._dsn, autocommit=False) as conn:
            with conn.cursor() as cur:
                # Pipeline both setup statements so they consume 1 RTT instead of 2.
                with conn.pipeline():
                    cur.execute("set transaction read only")
                    cur.execute(f"set local statement_timeout = {int(self._statement_timeout_ms)}")
                try:
                    yield cur
                finally:
                    conn.rollback()

    @staticmethod
    def _rows(cur: Any) -> list[dict[str, Any]]:
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]

    # -- overview

    def overview(self) -> dict[str, Any]:
        with self._read() as cur:
            # 14 entity counts in one round trip (scalar subqueries → single row).
            cur.execute(_OVERVIEW_COUNTS_SQL)
            _row = cur.fetchone()
            counts: dict[str, int] = {key: int(_row[i]) for i, key in enumerate(_COUNT_KEYS)}
            cur.execute(
                "select confirmation, count(*) from crm.organization "
                "where merged_into_organization_id is null group by 1"
            )
            org_confirmation = {r[0]: int(r[1]) for r in cur.fetchall()}
            cur.execute(f"select o.stage, count(*) from crm.opportunity o where {SALE_CASES} group by 1")
            by_stage = {r[0]: int(r[1]) for r in cur.fetchall()}
            cur.execute(
                "select count(*) filter (where organization_id is not null), "
                "count(*) filter (where person_id is not null) from crm.contact_point"
            )
            linked_org, linked_person = cur.fetchone()
            cur.execute(
                "select kind, resolution, count(*) from evidence.assertion group by 1, 2 order by 1, 2"
            )
            assertions = [{"kind": r[0], "resolution": r[1], "count": int(r[2])} for r in cur.fetchall()]
            # One round-trip, preserving overview's 8-statement budget. The worker
            # files PDFs asynchronously into evidence.source_record after API startup.
            cur.execute(
                "select 'revision' as source, pdf_sha256 as sha "
                "from crm.quote_revision where pdf_sha256 is not null "
                "union all "
                "select 'drive', payload ->> 'document_sha256' "
                "from evidence.source_record where kind = 'drive_file' "
                "and payload ->> 'drive_file_id' is not null"
            )
            sha_rows = cur.fetchall()
            rev_shas = {str(sha).lower() for source, sha in sha_rows if source == 'revision' and sha}
            live_drive_shas = {str(sha).lower() for source, sha in sha_rows if source == 'drive' and sha}
        entities = [
            {"key": k, "count": counts[k], **ENTITY_NOTES[k]} for k in _COUNT_SQL
        ]
        return {
            "entities": entities,
            "opportunities_by_stage": by_stage,
            "organizations_by_confirmation": org_confirmation,
            "contact_points_linked": {"organization": int(linked_org), "person": int(linked_person)},
            "assertions": assertions,
            "drive_archive": live_drive_overview(rev_shas, live_drive_shas, self._drive),
        }

    # -- pipeline

    def pipeline(self, now: datetime | None = None) -> dict[str, Any]:
        # «Today» is the America/Santiago day of this one instant, for every call count in the read.
        today = (now or datetime.now(UTC)).astimezone(SANTIAGO).date()
        with self._connect(self._dsn, autocommit=False) as conn:
            # Setup: 2 statements in 1 RTT.
            setup = conn.cursor()
            with conn.pipeline():
                setup.execute("set transaction read only")
                setup.execute(f"set local statement_timeout = {int(self._statement_timeout_ms)}")

            # 19 data queries in 1 RTT via psycopg pipeline mode.
            cur_opps = conn.cursor()
            cur_case_orgs = conn.cursor()
            cur_quotes = conn.cursor()
            cur_revisions = conn.cursor()
            cur_sources = conn.cursor()
            cur_participants = conn.cursor()
            cur_contact = conn.cursor()
            cur_tasks = conn.cursor()
            cur_notes = conn.cursor()
            cur_documents = conn.cursor()
            cur_tenders = conn.cursor()
            cur_calls = conn.cursor()
            cur_last_calls = conn.cursor()
            cur_phones = conn.cursor()
            cur_call_counts = conn.cursor()
            cur_last_call_any = conn.cursor()
            cur_calls_by_operator = conn.cursor()
            cur_recent_notes = conn.cursor()
            cur_suppliers = conn.cursor()
            with conn.pipeline():
                cur_opps.execute(_SQL_PIPELINE_OPPS)
                cur_case_orgs.execute(_SQL_PIPELINE_CASE_ORGS)
                cur_quotes.execute(_SQL_PIPELINE_QUOTES)
                cur_revisions.execute(_SQL_PIPELINE_REVISIONS)
                cur_sources.execute(_SQL_PIPELINE_SOURCES)
                cur_participants.execute(_SQL_PIPELINE_PARTICIPANTS)
                cur_contact.execute(_SQL_PIPELINE_CONTACT)
                cur_tasks.execute(_SQL_PIPELINE_TASKS)
                cur_notes.execute(_SQL_PIPELINE_NOTES)
                cur_documents.execute(_SQL_PIPELINE_DOCUMENTS)
                # Hoy's one tender signal (spec §6.10): the tenders that close tomorrow.
                cur_tenders.execute(TENDERS_CLOSING_SQL, {"tomorrow": tomorrow_in_santiago(datetime.now(UTC))})
                # Hoy's «Alcance» and the follow-up touch a call makes.
                cur_calls.execute(_SQL_PIPELINE_CALLS)
                cur_last_calls.execute(_SQL_PIPELINE_LAST_CALLS)
                cur_phones.execute(_SQL_PIPELINE_PHONES)
                cur_call_counts.execute(_SQL_PIPELINE_CALL_COUNTS, {"today": today})
                cur_last_call_any.execute(_SQL_PIPELINE_LAST_CALL_ANY)
                cur_calls_by_operator.execute(_SQL_PIPELINE_CALLS_BY_OPERATOR, {"today": today})
                cur_recent_notes.execute(_SQL_PIPELINE_RECENT_NOTES)
                cur_suppliers.execute(_SQL_SUPPLIER_DOMAINS)

            # Fetch after pipeline: all results are ready.
            opps = self._rows(cur_opps)
            case_orgs = self._rows(cur_case_orgs)
            quotes = self._rows(cur_quotes)
            revisions = self._rows(cur_revisions)
            sources: dict[str, Any] = {}
            for row in self._rows(cur_sources):
                docs = row.get("documents")
                if isinstance(docs, str):
                    docs = json.loads(docs)
                row["documents"] = [
                    {"sha256": d.get("sha256"), "filename": d.get("filename")} for d in (docs or [])
                ]
                sources[row["source_record_id"]] = row
            participants = self._rows(cur_participants)
            contacts = last_contacts(self._rows(cur_contact), [r["domain_norm"] for r in self._rows(cur_suppliers)])
            tasks = self._rows(cur_tasks)
            notes = self._rows(cur_notes)
            documents = self._rows(cur_documents)
            tenders_closing = closing_rows(self._rows(cur_tenders))
            calls = [{"day": r["day"], "outcome": r["outcome"], "count": int(r["count"])}
                     for r in self._rows(cur_calls)]
            last_calls = self._rows(cur_last_calls)
            phones = {r["key"]: r for r in self._rows(cur_phones)}
            call_counts = {r["opportunity_id"]: r for r in self._rows(cur_call_counts)}
            last_calls_any = self._rows(cur_last_call_any)
            calls_by_operator = self._rows(cur_calls_by_operator)
            recent_notes = self._rows(cur_recent_notes)
            conn.rollback()
        drive = drive_links_from_records(revisions, self._drive)
        cards = compose_pipeline(
            opps, case_orgs, quotes, revisions, sources, participants, drive, contacts, tasks, notes,
            documents=documents, last_calls=last_calls, phones=phones, call_counts=call_counts,
            last_calls_any=last_calls_any, recent_notes=recent_notes, now=now or datetime.now(UTC),
        )
        return {
            "items": cards,
            "total": len(cards),
            "drive_configured": self.drive_configured or bool(drive),
            "tenders_closing": tenders_closing,
            # The team's calls per Santiago day and outcome, the last 35 days (Hoy's «Alcance»).
            "calls": calls,
            # Today's calls per operator (Santiago day), for the sheet's per-person goal.
            "calls_by_operator": calls_by_operator,
        }

    # -- providers

    def providers(self) -> dict[str, Any]:
        with self._read() as cur:
            cur.execute(
                """
                select o.id::text as organization_id, o.name, o.confirmation, oo.role,
                       count(distinct oo.opportunity_id) as cases
                  from crm.opportunity_organization oo
                  join crm.organization o on o.id = oo.organization_id
                 where oo.role in ('supplier', 'manufacturer') and oo.valid_to is null
                 group by 1, 2, 3, 4
                 order by 5 desc, 2
                """
            )
            on_cases = self._rows(cur)
            # Individual assertion rows (not grouped) so each can carry assertion_id + review.
            # Multiple assertions with the same domain are shown as siblings; supplier_directory
            # groups them by brand match.
            cur.execute(
                """
                select a.id::text as assertion_id,
                       a.value_norm as domain,
                       a.value->>'trade_name' as trade_name,
                       a.resolution,
                       a.resolved_at::text as decided_at,
                       a.ambiguity_note as note
                  from evidence.assertion a
                 where a.kind = 'supplier_candidate'
                 order by a.value->>'trade_name' nulls last, a.value_norm
                """
            )
            candidates = self._rows(cur)
            # Product-line links: one row per (line_id, organization).
            cur.execute(
                """
                select pl.line_id, o.id::text as organization_id, o.name,
                       pl.id::text as link_id,
                       pl.valid_from::text, pl.note
                  from crm.organization_product_line pl
                  join crm.organization o on o.id = pl.organization_id
                 where pl.valid_to is null
                 order by pl.line_id, o.name
                """
            )
            line_orgs_rows = self._rows(cur)
        for r in on_cases:
            r["cases"] = int(r["cases"])
        # Build lines[] keyed by the six taxonomy brand-ids.
        lines_by_id: dict[str, list[dict[str, Any]]] = {lid: [] for lid in _LINE_NAMES}
        for r in line_orgs_rows:
            lid = r["line_id"]
            if lid in lines_by_id:
                lines_by_id[lid].append({
                    "organization_id": r["organization_id"],
                    "name": r["name"],
                    "link_id": r["link_id"],
                    "valid_from": r["valid_from"],
                    "note": r.get("note"),
                })
        lines = [
            {"line_id": lid, "name": _LINE_NAMES[lid], "organizations": orgs}
            for lid, orgs in lines_by_id.items()
        ]
        # Enrich each candidate with review sub-object.
        for c in candidates:
            c["review"] = {
                "state": c.pop("resolution"),
                "decided_at": c.pop("decided_at"),
                "note": c.pop("note"),
            }
        return {"on_cases": on_cases, "candidates": candidates, "lines": lines}

    # -- marketing

    def marketing(self) -> dict[str, Any]:
        with self._read() as cur:
            cur.execute(
                """
                select c.id::text as campaign_id, c.name, c.status, c.subject, c.preheader,
                       c.body_html is not null as has_html, c.version,
                       c.approved_at::text, c.created_at::text, c.updated_at::text,
                       (select min(s.accepted_at)::text from outbound.send_attempt s where s.campaign_id = c.id) as first_sent_at,
                       (select max(s.accepted_at)::text from outbound.send_attempt s where s.campaign_id = c.id) as last_sent_at,
                       c.planned_for_date::text as planned_for_date,
                       to_char(c.planned_for_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as planned_for_at,
                       c.planning_version,
                       c.audience_frozen_at::text, c.content_frozen_at::text, c.content_sha256,
                       c.audience_criteria,
                       case when c.origin_source_record_id is not null then 'imported_v1' else 'native_v2' end as origin,
                       case when sr.dedupe_key like 'migration_manifest:v1-sent-campaign:%'
                            then substr(sr.dedupe_key, length('migration_manifest:v1-sent-campaign:') + 1) end
                         as v1_campaign_key,
                       m.address_norm as sender_address, m.display_name as sender_name
                  from outbound.campaign c
                  left join comms.mailbox m on m.id = c.mailbox_id
                  left join evidence.source_record sr on sr.id = c.origin_source_record_id
                 order by c.created_at desc
                """
            )
            campaigns = self._rows(cur)
            # The real send batches: accepted attempts grouped by the day (America/Santiago) they
            # were accepted on. Never one invented date for a campaign that went out over days.
            cur.execute(
                """
                select campaign_id::text,
                       (accepted_at at time zone 'America/Santiago')::date::text as day,
                       count(*),
                       to_char(min(accepted_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                       to_char(max(accepted_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                  from outbound.send_attempt
                 where campaign_id is not null and accepted_at is not null
                 group by 1, 2 order by 1, 2
                """
            )
            batches: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for cid, day, n, first, last in cur.fetchall():
                batches[cid].append({"day": day, "accepted": int(n), "first_accepted_at": first, "last_accepted_at": last})
            cur.execute(
                """
                select campaign_id::text, count(*) from outbound.send_attempt
                 where campaign_id is not null and accepted_at is null group by 1
                """
            )
            undated = {r[0]: int(r[1]) for r in cur.fetchall()}
            cur.execute(
                "select campaign_id::text, state, count(*) from outbound.campaign_recipient group by 1, 2"
            )
            recip: dict[str, dict[str, int]] = defaultdict(dict)
            for cid, state, n in cur.fetchall():
                recip[cid][state] = int(n)
            cur.execute(
                """
                select campaign_id::text, submission_state, delivery_state, count(*)
                  from outbound.send_attempt where campaign_id is not null group by 1, 2, 3
                """
            )
            attempts: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for cid, sub, dele, n in cur.fetchall():
                attempts[cid].append({"submission_state": sub, "delivery_state": dele, "count": int(n)})
            cur.execute("select campaign_id::text, count(*) from outbound.campaign_reply group by 1")
            replies = {r[0]: int(r[1]) for r in cur.fetchall()}
            cur.execute(_BAJA_LINEAGE_BY_CAMPAIGN_SQL)
            baja_lineage = {r[0]: int(r[1]) for r in cur.fetchall()}
            # The card totals: the same predicates the recipient list filters by.
            totals = read_all_totals(cur)
            cur.execute("select kind, scope, count(*) from outbound.contact_control group by 1, 2 order by 1, 2")
            controls = [{"kind": r[0], "scope": r[1], "count": int(r[2])} for r in cur.fetchall()]
            holds = read_campaign_holds(cur)
            cur.execute("select current_database()")
            database = cur.fetchone()[0]
            # Campaign-content presence: override has_html and provide html_state for lists
            all_cids = [c["campaign_id"] for c in campaigns]
            content_state = _campaign_content_list_state(cur, all_cids)
        for c in campaigns:
            c["hold"] = campaign_hold(holds, c["campaign_id"])
            c["recipients_by_state"] = recip.get(c["campaign_id"], {})
            c["send_attempts"] = attempts.get(c["campaign_id"], [])
            c["send_batches"] = batches.get(c["campaign_id"], [])
            c["attempts_without_date"] = undated.get(c["campaign_id"], 0)
            t = totals.get(c["campaign_id"])
            c["totals"] = t["totals"] if t else None
            c["attempt_totals"] = t["attempts"] if t else None
            c["replies"] = replies_state(replies.get(c["campaign_id"], 0), baja_lineage.get(c["campaign_id"], 0))
            c["subject_state"] = _subject_state(c)
            # Override has_html when campaign_content has a sent_html row.
            ccs = content_state.get(c["campaign_id"])
            if ccs is not None:
                has_from_content, state_from_content = ccs
                if has_from_content:
                    c["has_html"] = True
                c["html_state"] = state_from_content
            else:
                # Derive html_state from the campaign row alone (same logic as campaign_archive
                # but without body_html available in the list query — approximate).
                origin = c.get("origin", "")
                status = c.get("status", "")
                if origin == "imported_v1" and status == "archived":
                    # An imported campaign never carries its own HTML: nothing recovered yet.
                    c["html_state"] = "not_recovered"
                elif c.get("content_frozen_at") is None or not c.get("has_html"):
                    c["html_state"] = "not_frozen" if status == "draft" else "not_archived"
                else:
                    c["html_state"] = "archived_verified"
        return {
            "campaigns": campaigns,
            "holds": {k: v for k, v in holds.items() if k != "by_campaign"},
            "contact_controls": controls,
            "storage": {"table": "outbound.campaign", "database": database},
        }

    def campaign(self, campaign_id: str) -> dict[str, Any] | None:
        """One campaign's content, exactly as stored. `body_html` is null when never imported."""
        with self._read() as cur:
            cur.execute(
                """
                select c.id::text as campaign_id, c.name, c.status, c.subject, c.preheader,
                       c.body_html, c.body_text is not null as has_text, c.version,
                       c.max_sends, c.recontact_interval_days,
                       c.created_at::text, c.updated_at::text,
                       c.content_sha256, c.audience_sha256, c.audience_policy_version,
                       c.audience_frozen_at::text, c.audience_criteria,
                       o.display_name as created_by, current_database() as database
                  from outbound.campaign c
                  left join platform.operator o on o.id = c.created_by_operator_id
                 where c.id = %s
                """,
                (campaign_id,),
            )
            rows = self._rows(cur)
            if not rows:
                return None
            rows[0]["hold"] = campaign_hold(read_campaign_holds(cur), campaign_id)
        return rows[0]

    def campaign_archive(self, campaign_id: str) -> dict[str, Any] | None:
        """What was sent (or frozen to be sent), exactly as stored — never the editable draft.

        The HTML is returned only when it is frozen (`content_frozen_at` set, so the database
        refuses any later edit) and its stored fingerprint recomputes; otherwise `html` is null
        and `html_state` says why. Nothing is reconstructed.
        """
        from origenlab_api.v2.audience_freeze import content_sha256

        with self._read() as cur:
            cur.execute(
                """
                select c.id::text as campaign_id, c.name, c.status, c.subject, c.preheader,
                       c.body_text, c.body_html, c.version, c.content_sha256,
                       c.content_frozen_at::text, c.audience_frozen_at::text, c.audience_sha256,
                       c.audience_policy_version, c.created_at::text,
                       case when c.origin_source_record_id is not null then 'imported_v1' else 'native_v2' end as origin,
                       m.address_norm as sender_address, m.display_name as sender_name,
                       current_database() as database,
                       sr.payload->>'v1_campaign_id' as v1_campaign_id
                  from outbound.campaign c
                  left join comms.mailbox m on m.id = c.mailbox_id
                  left join evidence.source_record sr on sr.id = c.origin_source_record_id
                 where c.id = %s
                """,
                (campaign_id,),
            )
            rows = self._rows(cur)
            if not rows:
                return None
            cur.execute(
                "select state, count(*) from outbound.campaign_recipient where campaign_id = %s group by 1",
                (campaign_id,),
            )
            recipients = {r[0]: int(r[1]) for r in cur.fetchall()}
            cur.execute(
                """
                select submission_state, delivery_state, count(*) from outbound.send_attempt
                 where campaign_id = %s group by 1, 2 order by 1, 2
                """,
                (campaign_id,),
            )
            attempts = [{"submission_state": a, "delivery_state": b, "count": int(n)} for a, b, n in cur.fetchall()]
            cur.execute(
                """
                select (accepted_at at time zone 'America/Santiago')::date::text, count(*),
                       to_char(min(accepted_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                       to_char(max(accepted_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                  from outbound.send_attempt where campaign_id = %s and accepted_at is not null
                 group by 1 order by 1
                """,
                (campaign_id,),
            )
            batches = [{"day": d, "accepted": int(n), "first_accepted_at": a, "last_accepted_at": b}
                       for d, n, a, b in cur.fetchall()]
            history = read_totals(cur, campaign_id)
            enforced = immutability_enforced(cur)
            cur.execute("select count(*) from outbound.campaign_reply where campaign_id = %s", (campaign_id,))
            reply_count = int(cur.fetchone()[0])
            cur.execute(_BAJA_LINEAGE_BY_CAMPAIGN_SQL.replace("group by", "and s.campaign_id = %s group by"), (campaign_id,))
            lineage_rows = cur.fetchall()
            c = rows[0]
            body_text = c.pop("body_text")
            body_html = c.pop("body_html")
            contents: list[dict] = []
            recovery: dict | None = None
            html: str | None = None
            if body_html is not None and c["content_frozen_at"] is not None:
                if c["content_sha256"] != content_sha256(c["subject"] or "", c["preheader"], body_text or "", body_html):
                    html_state, html = "fingerprint_mismatch", None
                else:
                    html_state, html = "archived_verified", body_html
            elif body_html is not None:
                # A draft with HTML but no frozen fingerprint: nothing is archived yet.
                html_state = "not_frozen" if c["status"] == "draft" else "not_archived"
            else:
                # No body_html on the campaign row (every imported campaign, whose content_frozen_at
                # is null too) — the recovered content in outbound.campaign_content decides.
                html_state, html, contents, recovery = _compute_campaign_content_state(cur, campaign_id, c)
                # Fallback subject / preheader from variant-1 content row when campaign has none
                if not c.get("subject") and contents:
                    v1 = next((cc for cc in contents if cc.get("variant_no") == 1), None)
                    if v1 and v1.get("subject"):
                        c["subject"] = v1["subject"]
                        c["subject_state_override"] = "recovered"
                    if v1 and v1.get("preheader"):
                        c["preheader"] = v1["preheader"]
                        c["preheader_state_override"] = "recovered"
        subject_state = c.pop("subject_state_override", None) or _subject_state(c)
        preheader_state = c.pop("preheader_state_override", None) or (
            "recorded" if c.get("preheader") else ("not_imported" if c.get("origin") == "imported_v1" else "not_set")
        )
        return {
            **c,
            "html": html,
            "html_state": html_state,
            "contents": contents,
            "recovery": recovery,
            "recipients_by_state": recipients,
            "send_attempts": attempts,
            "send_batches": batches,
            "totals": history["totals"],
            "attempt_totals": history["attempts"],
            "replies": replies_state(reply_count, int(lineage_rows[0][1]) if lineage_rows else 0),
            "subject_state": subject_state,
            "preheader_state": preheader_state,
            "immutable": c["status"] == "archived",
            "immutable_enforced_by_database": enforced,
            "metrics": {"opens": None, "clicks": None, "note": "Aperturas y clics no se registran en el CRM."},
            "storage": {"table": "outbound.campaign", "database": c.pop("database")},
        }

    # -- campaign history (detail tabs)

    def campaign_recipients(self, campaign_id: str, query: RecipientQuery, role: str | None) -> dict[str, Any] | None:
        """One page of a campaign's recorded recipients under one total's predicate."""
        with self._read() as cur:
            cur.execute("select name, status from outbound.campaign where id = %s", (campaign_id,))
            found = cur.fetchone()
            if found is None:
                return None
            body = read_recipients(cur, campaign_id, query, role)
            body["totals"] = read_totals(cur, campaign_id)["totals"]
            inputs = read_marketing_audience_inputs(cur) if body["rows"] else None
            address_by_id: dict[str, str] = {}
            if inputs is not None:
                # The rows carry the address as shown (masked for a viewer); interests are keyed
                # by the stored address, never by what the caller is allowed to see.
                cur.execute(
                    "select id::text, address_norm from outbound.campaign_recipient"
                    " where campaign_id = %s and id = any(%s::uuid[])",
                    (campaign_id, [r["recipient_id"] for r in body["rows"]]),
                )
                address_by_id = {rid: addr for rid, addr in cur.fetchall()}
            cur.execute("select current_database()")
            database = cur.fetchone()[0]
        body["interests_available"] = inputs is not None
        if inputs is not None:
            _attach_interests(body["rows"], address_by_id, inputs)
        return {
            "campaign_id": campaign_id, "name": found[0], "status": found[1], **body,
            "storage": {"table": "outbound.campaign_recipient", "database": database},
        }

    def campaign_replies(self, campaign_id: str, role: str | None) -> dict[str, Any] | None:
        with self._read() as cur:
            cur.execute("select name, status from outbound.campaign where id = %s", (campaign_id,))
            found = cur.fetchone()
            if found is None:
                return None
            body = read_replies(cur, campaign_id, role)
            cur.execute("select current_database()")
            database = cur.fetchone()[0]
        return {"campaign_id": campaign_id, "name": found[0], "status": found[1], **body,
                "storage": {"table": "outbound.campaign_reply", "database": database}}

    def campaign_audit(self, campaign_id: str) -> dict[str, Any] | None:
        with self._read() as cur:
            return read_audit(cur, campaign_id)

    # -- audience freeze (reads)

    def freeze_preview(self, campaign_id: str, criteria: Any, *, recontact_review: bool = False) -> dict[str, Any] | None:
        """What `freeze-campaign-audience` would write now, from one read-only snapshot."""
        from origenlab_api.v2.audience_freeze import plan_freeze
        from origenlab_api.v2.equipment_taxonomy import load_taxonomy

        with self._read() as cur:
            cur.execute(
                """
                select id::text as id, status, version, name, subject, preheader, body_html, max_sends
                  from outbound.campaign where id = %s
                """,
                (campaign_id,),
            )
            rows = self._rows(cur)
            if not rows:
                return None
            cur.execute("select outbound.campaign_hold_refusals(%s)", (campaign_id,))
            rows[0]["hold_refusals"] = list(cur.fetchone()[0])
            inputs = read_marketing_audience_inputs(cur)
        return plan_freeze(load_taxonomy(), inputs, rows[0], criteria, recontact_review=recontact_review)

    def marketing_analytics(self) -> dict[str, Any]:
        """Reach, blocks, responses, quote requests, cases and CRM coverage (marketing_analytics)."""
        with self._read() as cur:
            return read_analytics(cur)

    def marketing_people(self, **query: Any) -> dict[str, Any]:
        """The people behind one analytics figure — the rows that figure counts."""
        with self._read() as cur:
            return read_people(cur, **query)

    def campaign_blocks(self) -> dict[str, Any]:
        """Every active campaign safety block, the latest lifted ones, and each target's version."""
        with self._read() as cur:
            holds = read_campaign_holds(cur)
            cur.execute("select current_database()")
            database = cur.fetchone()[0]
        return {**holds, "storage": {"table": "outbound.campaign_block", "database": database}}

    def frozen_recipients(self, campaign_id: str) -> dict[str, Any] | None:
        """A frozen campaign's recipient snapshot, exactly as stored."""
        with self._read() as cur:
            cur.execute(
                """
                select id::text as campaign_id, name, status, version, audience_frozen_at::text,
                       audience_policy_version, content_sha256, audience_sha256, audience_criteria
                  from outbound.campaign where id = %s
                """,
                (campaign_id,),
            )
            campaigns = self._rows(cur)
            if not campaigns:
                return None
            cur.execute(
                """
                select r.id::text as recipient_id, r.address_norm as address,
                       r.contact_point_id::text, r.person_id::text, r.organization_id::text,
                       org.name as organization_name, pe.display_name,
                       r.frozen_at::text, r.frozen_inclusion as inclusion, r.frozen_reasons, r.frozen_notes,
                       r.relevance, r.interest_evidence, r.evidence_observed_at::text,
                       r.identity_review, r.recontact_review, r.recontact_override_at::text,
                       r.campaign_version, r.content_sha256, r.policy_version,
                       r.state as lifecycle_state,
                       outbound.marketing_contact_refusals(r.id) as send_time_refusals
                  from outbound.campaign_recipient r
                  left join crm.organization org on org.id = r.organization_id
                  left join crm.person pe on pe.id = r.person_id
                 where r.campaign_id = %s and r.frozen_at is not null
                 order by r.frozen_inclusion desc, r.address_norm
                """,
                (campaign_id,),
            )
            recipients = self._rows(cur)
            cur.execute("select current_database()")
            database = cur.fetchone()[0]
        for r in recipients:
            r["send_time_refusals"] = [
                {"code": c, "label": SEND_TIME_REFUSAL_LABEL.get(c, c)} for c in (r["send_time_refusals"] or [])
            ]
            # Frozen as included, refused now: the snapshot predates a «BAJA» or another control.
            r["suppressed_since_freeze"] = r["inclusion"] == "included" and bool(r["send_time_refusals"])
        return {
            **campaigns[0],
            "recipients": recipients,
            "suppressed_since_freeze": sum(1 for r in recipients if r["suppressed_since_freeze"]),
            "unsubscribed_since_freeze": sum(
                1 for r in recipients
                if r["suppressed_since_freeze"] and any(x["code"] == "unsubscribe" for x in r["send_time_refusals"])
            ),
            "storage": {"table": "outbound.campaign_recipient", "database": database},
        }

    # -- W10 suppressions

    def suppressions(self, limit: int = 200) -> dict[str, Any]:
        """Marketing unsubscribes and what they refuse today. Read-only; never a message body.

        An unsubscribe is an address block whose reason is `unsubscribe`, or any block a «BAJA»
        was linked to. Frozen recipients are counted against the live send-time contract
        (`outbound.marketing_contact_refusals`), so a snapshot that predates a «BAJA» shows up
        here as refused.
        """
        with self._read() as cur:
            cur.execute(
                """
                with unsub as (
                  select c.id, c.value_norm, c.purpose, c.reason, c.source, c.created_at
                    from outbound.contact_control c
                   where c.scope = 'address' and c.kind = 'block'
                     and (c.reason = 'unsubscribe' or exists (
                           select 1 from evidence.assertion a
                            where a.kind = 'unsubscribe_request' and a.resolved_kind = 'contact_control'
                              and a.resolved_id = c.id))
                )
                select u.id::text as contact_control_id, u.value_norm as address, u.purpose, u.reason, u.source,
                       u.created_at::text as recorded_at,
                       (select count(*) from evidence.assertion a
                         where a.kind = 'unsubscribe_request' and a.resolved_id = u.id)::int as baja_messages,
                       (select max((a.value->>'observed_at')::timestamptz)::text from evidence.assertion a
                         where a.kind = 'unsubscribe_request' and a.resolved_id = u.id) as last_observed_at
                  from unsub u
                 order by u.created_at desc, u.value_norm
                """
            )
            entries = self._rows(cur)
            cur.execute(
                """
                select c.id::text as campaign_id, c.name, c.status,
                       count(*) filter (where 'unsubscribe' = any(outbound.marketing_contact_refusals(r.id)))::int
                         as unsubscribed_since_freeze,
                       count(*) filter (where 'unsubscribe_pending_review' = any(outbound.marketing_contact_refusals(r.id)))::int
                         as pending_review_since_freeze,
                       count(*) filter (where cardinality(outbound.marketing_contact_refusals(r.id)) > 0)::int
                         as refused_since_freeze,
                       count(*)::int as included_at_freeze
                  from outbound.campaign_recipient r
                  join outbound.campaign c on c.id = r.campaign_id
                 where r.frozen_at is not null and r.frozen_inclusion = 'included'
                 group by c.id, c.name, c.status
                 order by c.name
                """
            )
            frozen = self._rows(cur)
            # «BAJA» replies held for review: unresolved requests. Each holds its exact address
            # out of every audience, freeze and send until an operator confirms it (or an admin
            # dismisses it, quoting its review_sha256).
            cur.execute(
                f"""
                select a.id::text as assertion_id, a.value_norm as address,
                       a.value->>'review_reason' as review_reason,
                       a.value->>'grammar_version' as grammar_version,
                       a.value->>'policy_version' as policy_version,
                       (a.value->>'observed_at')::timestamptz::text as observed_at,
                       a.created_at::text as recorded_at,
                       {REVIEW_SHA256_SQL} as review_sha256
                  from evidence.assertion a
                  join evidence.source_record s on s.id = a.source_record_id
                 where a.kind = 'unsubscribe_request' and a.resolution = 'unresolved'
                 order by a.created_at desc, a.value_norm
                """  # noqa: S608 - REVIEW_SHA256_SQL is a constant
            )
            pending = self._rows(cur)
            # What the mail triage read as an unsubscribe but the reply grammar refuses (a
            # «REMOVER» subject, a «BAJA» first line with more text): proposals for a person. One
            # per captured inbound email, from an address that no marketing block and no
            # unsubscribe request (other than a dismissed one) already covers. Never the body.
            cur.execute(
                """
                select a.id::text as assertion_id, snd.address_norm as address, m.subject,
                       m.internal_date::text as observed_at, a.created_at::text as recorded_at,
                       a.value_norm as triage_version,
                       coalesce((select array_agg(x) from jsonb_array_elements_text(a.value -> 'reasons') x), '{}')
                         as reasons,
                       m.provider_message_id as gmail_message_id
                  from evidence.assertion a
                  join evidence.source_record sr on sr.id = a.source_record_id and sr.kind = 'gmail_message'
                  join comms.message m on 'gmail_message:' || m.provider_message_id = sr.dedupe_key
                  join lateral (select p.address_norm from comms.message_participant p
                                 where p.message_id = m.id and p.role = 'from' limit 1) snd on true
                 where a.kind = 'message_triage' and a.value ->> 'class' = 'unsubscribe'
                   and a.value_norm ~ '^triage:v[0-9]+$'
                   -- the newest triage version of this message (OPERATIONS §8.11)
                   and not exists (select 1 from evidence.assertion n
                                    where n.source_record_id = a.source_record_id
                                      and n.kind = 'message_triage' and n.value_norm ~ '^triage:v[0-9]+$'
                                      and substring(n.value_norm from 'v([0-9]+)$')::int
                                          > substring(a.value_norm from 'v([0-9]+)$')::int)
                   and m.direction = 'inbound'
                   and not exists (select 1 from outbound.contact_control c
                                    where c.scope = 'address' and c.value_norm = snd.address_norm
                                      and c.kind = 'block' and c.purpose = 'marketing')
                   and not exists (select 1 from evidence.assertion u
                                    where u.kind = 'unsubscribe_request' and u.value_norm = snd.address_norm
                                      and u.resolution <> 'rejected')
                 order by m.internal_date desc, a.id
                 limit %s
                """,
                (limit,),
            )
            readings = self._rows(cur)
            cur.execute(
                """
                select kind, purpose, count(*)::int from outbound.contact_control
                 where kind = 'block' group by 1, 2 order by 1, 2
                """
            )
            blocks = [{"kind": k, "purpose": p, "count": n} for k, p, n in cur.fetchall()]
            cur.execute("select current_database()")
            database = cur.fetchone()[0]
        return {
            "summary": {
                "unsubscribed_addresses": len(entries),
                "baja_messages": sum(e["baja_messages"] for e in entries),
                "last_recorded_at": entries[0]["recorded_at"] if entries else None,
                "pending_reviews": len(pending),
                "triage_readings": len(readings),
            },
            "pending_reviews": pending[:limit],
            "triage_readings": readings,
            "entries": entries[:limit],
            "truncated": len(entries) > limit,
            "frozen_campaigns": frozen,
            "blocks_by_purpose": blocks,
            "storage": {"table": "outbound.contact_control", "database": database},
        }

    # -- marketing audience

    def marketing_audience_inputs(self) -> "AudienceInputs":
        """Everything `marketing_audience.compose` reads, in one read-only transaction."""
        with self._read() as cur:
            return read_marketing_audience_inputs(cur)

    # -- drive archive

    def drive_archive(self) -> dict[str, Any]:
        """«Archivo Drive»: the September ledgers **and** every `drive_file` record the Drive cron
        has written since (`drive-file`, STATUS §2.7.71), the same union the case cards read.
        Before this the page read the boot ledgers alone, so each quote the cron filed counted as
        «Revisión CRM sin PDF en Drive» although its card already linked the PDF."""
        with self._read() as cur:
            cur.execute(
                """
                select lower(qr.pdf_sha256) as sha, qr.pdf_sha256, qr.revision_no, q.quote_number,
                       op.id::text as opportunity_id, op.title as opportunity_title,
                       o.name as organization_name, d.payload as drive_record
                  from crm.quote_revision qr
                  join crm.quote q on q.id = qr.quote_id
                  join crm.opportunity op on op.id = q.opportunity_id
                  left join crm.organization o on o.id = op.organization_id
                  left join evidence.source_record d
                         on d.dedupe_key = 'drive_file:' || qr.pdf_sha256 and d.kind = 'drive_file'
                 where qr.pdf_sha256 is not null
                """
            )
            rows = self._rows(cur)
        return drive_archive_from(rows, self._drive, configured=self.drive_configured)

    # -- CRM authoring reads

    def person_authoring(self, person_id: str, guesses: Any = None) -> dict[str, Any] | None:
        """Full authoring view of one person: contact points, affiliations, notes, references, and
        (people first) the other names, where each name, address and institution was learned
        (`provenance`) and the «¿Es …?» guesses about them — `guesses(person_id)` is the people
        rules' `guesses_for_person`, absent where they are not mounted."""
        with self._read() as cur:
            cur.execute(
                """
                select p.id::text, p.display_name, p.given_name, p.family_name, p.title,
                       p.status, p.archived_at::text, p.archive_reason, p.confirmation,
                       p.version, p.created_at::text, p.updated_at::text,
                       p.merged_into_person_id::text
                  from crm.person p where p.id = %s::uuid
                """,
                (person_id,),
            )
            row = cur.fetchone()
            if row is None:
                return None
            person = dict(zip([d[0] for d in cur.description], row, strict=True))

            cur.execute(
                """
                select cp.id::text, cp.kind, cp.value_display, cp.value_norm, cp.usage,
                       cp.status, cp.version, cp.note, cp.deactivated_at::text, cp.created_at::text
                  from crm.contact_point cp
                 where cp.person_id = %s::uuid
                 order by cp.created_at, cp.id
                """,
                (person_id,),
            )
            contact_points = self._rows(cur)

            cur.execute(
                """
                select a.id::text, a.organization_id::text, o.name as organization_name,
                       a.role_title, a.unit_label, a.valid_from::text, a.valid_to::text,
                       a.confirmation, a.note
                  from crm.affiliation a
                  left join crm.organization o on o.id = a.organization_id
                 where a.person_id = %s::uuid
                 order by a.valid_from nulls last, a.created_at
                """,
                (person_id,),
            )
            affiliations = self._rows(cur)

            cur.execute(
                """
                select n.id::text, n.root_note_id::text, n.revision_no, n.body,
                       n.author_operator_id::text, op.display_name as author_name,
                       n.created_at::text, n.status, n.archived_at::text, n.archive_reason,
                       n.version, n.note_kind, n.call_outcome, n.call_next_step, n.occurred_at::text,
                       not exists (
                         select 1 from crm.note n2 where n2.revision_of_note_id = n.id
                       ) as is_latest
                  from crm.note n
                  left join platform.operator op on op.id = n.author_operator_id
                 where n.subject_kind = 'person' and n.subject_id = %s::uuid
                 order by coalesce(n.root_note_id, n.id), n.revision_no
                """,
                (person_id,),
            )
            notes = self._rows(cur)

            # References — things that mention this person
            cur.execute(
                """
                select
                  (select count(*)::int from outbound.campaign_recipient
                    where person_id = %s::uuid) as campaign_recipients,
                  (select count(*)::int from crm.opportunity_participant
                    where person_id = %s::uuid and valid_to is null) as opportunity_participants,
                  (select count(*)::int from crm.quote q
                    join crm.opportunity op on op.id = q.opportunity_id
                    join crm.opportunity_participant pp
                         on pp.opportunity_id = op.id and pp.person_id = %s::uuid) as quotes,
                  (select count(*)::int from evidence.assertion a
                    where a.resolved_kind = 'contact_point'
                      and a.resolved_id in (
                          select id from crm.contact_point where person_id = %s::uuid
                      )) as evidence_assertions,
                  (select count(*)::int from crm.note
                    where subject_kind = 'person' and subject_id = %s::uuid) as notes
                """,
                (person_id, person_id, person_id, person_id, person_id),
            )
            ref_row = cur.fetchone()
            other_names, provenance = person_provenance(cur, person_id)
            refs = {
                "campaign_recipients": ref_row[0],
                "opportunity_participants": ref_row[1],
                "quotes": ref_row[2],
                "evidence_assertions": ref_row[3],
                "notes": ref_row[4],
            }

        # Removal reasons (physical removal never allowed; archive is offered instead)
        reasons: list[str] = []
        if refs["campaign_recipients"]:
            n = refs["campaign_recipients"]
            reasons.append(f"Es destinatario en {n} campaña{'s' if n != 1 else ''}")
        if refs["opportunity_participants"]:
            n = refs["opportunity_participants"]
            reasons.append(f"Participa en {n} caso{'s' if n != 1 else ''} comercial{'es' if n != 1 else ''}")
        if refs["quotes"]:
            n = refs["quotes"]
            reasons.append(f"Hay {n} cotización{'es' if n != 1 else ''} relacionada{'s' if n != 1 else ''}")
        if refs["evidence_assertions"]:
            n = refs["evidence_assertions"]
            reasons.append(f"Hay {n} elemento{'s' if n != 1 else ''} de evidencia")
        if not reasons:
            reasons = ["Sin referencias; puede archivarse"]

        return {
            "person": person,
            "contact_points": contact_points,
            "affiliations": affiliations,
            "notes": notes,
            "references": refs,
            "removal": {"allowed": False, "reasons": reasons},
            "other_names": other_names,
            "provenance": provenance,
            "guesses": list(guesses(person_id)) if guesses is not None else [],
            "authoring": None,  # injected by the route from request.app.state
        }

    def organization_authoring(self, org_id: str) -> dict[str, Any] | None:
        """Full authoring view of one organization: identifiers, domains, product lines, people."""
        with self._read() as cur:
            cur.execute(
                """
                select o.id::text, o.name, o.legal_name, o.kind, o.status,
                       o.archived_at::text, o.archive_reason, o.confirmation,
                       o.version, o.merged_into_organization_id::text, o.created_at::text,
                       o.confirmed_by_operator_id::text as confirmed_by_operator_id,
                       cop.display_name as confirmed_by_name,
                       (select max(e.recorded_at)::text from crm.domain_event e
                         where e.aggregate_kind = 'organization' and e.aggregate_id = o.id
                           and e.event_type = 'organization.confirmed') as confirmed_at,
                       -- Rule R15 confirmed it (the newest confirmation is the worker's), not a person.
                       coalesce((select e.actor_kind = 'worker' from crm.domain_event e
                                  where e.aggregate_kind = 'organization' and e.aggregate_id = o.id
                                    and e.event_type = 'organization.confirmed'
                                  order by e.seq desc limit 1), false) as confirmed_by_system
                  from crm.organization o
                  left join platform.operator cop on cop.id = o.confirmed_by_operator_id
                 where o.id = %s::uuid
                """,
                (org_id,),
            )
            row = cur.fetchone()
            if row is None:
                return None
            org = dict(zip([d[0] for d in cur.description], row, strict=True))

            cur.execute(
                """
                select ei.id::text, ei.scheme, ei.value_norm,
                       ei.removed_at::text, ei.remove_reason
                  from crm.external_identifier ei
                 where ei.organization_id = %s::uuid
                 order by ei.scheme, ei.value_norm
                """,
                (org_id,),
            )
            identifiers = self._rows(cur)

            cur.execute(
                """
                select od.id::text, od.domain_norm, od.scope,
                       od.removed_at::text, od.remove_reason
                  from crm.organization_domain od
                 where od.organization_id = %s::uuid
                 order by od.scope, od.domain_norm
                """,
                (org_id,),
            )
            domains = self._rows(cur)

            cur.execute(
                """
                select or2.id::text, or2.role, or2.valid_from::text, or2.valid_to::text,
                       or2.note
                  from crm.organization_relationship or2
                 where or2.organization_id = %s::uuid
                 order by or2.valid_from, or2.role
                """,
                (org_id,),
            )
            classifications = self._rows(cur)

            cur.execute(
                """
                select pl.id::text, pl.line_id, pl.valid_from::text, pl.valid_to::text,
                       pl.note
                  from crm.organization_product_line pl
                 where pl.organization_id = %s::uuid
                 order by pl.line_id, pl.valid_from
                """,
                (org_id,),
            )
            pl_rows = self._rows(cur)
            product_lines = [
                {**r, "line_name": _LINE_NAMES.get(r["line_id"], r["line_id"])}
                for r in pl_rows
            ]

            cur.execute(
                """
                select cp.id::text, cp.kind, cp.value_display, cp.value_norm, cp.usage,
                       cp.status, cp.version, cp.note, cp.deactivated_at::text, cp.created_at::text
                  from crm.contact_point cp
                 where cp.organization_id = %s::uuid
                 order by cp.created_at, cp.id
                """,
                (org_id,),
            )
            contact_points = self._rows(cur)

            cur.execute(
                """
                select a.person_id::text, pe.display_name, a.role_title,
                       a.valid_from::text, a.valid_to::text, a.id::text as affiliation_id,
                       -- «Cuenta»: the buying roles this person holds on the institution's cases
                       array(select distinct op.role from crm.opportunity_participant op
                               join crm.opportunity o on o.id = op.opportunity_id
                              where op.person_id = a.person_id and op.valid_to is null
                                and o.organization_id = a.organization_id
                              order by op.role) as buyer_roles
                  from crm.affiliation a
                  join crm.person pe on pe.id = a.person_id
                 where a.organization_id = %s::uuid
                 order by a.valid_from nulls last, pe.display_name
                """,
                (org_id,),
            )
            people = self._rows(cur)

            cur.execute(
                """
                select n.id::text, n.root_note_id::text, n.revision_no, n.body,
                       n.author_operator_id::text, op.display_name as author_name,
                       n.created_at::text, n.status, n.archived_at::text, n.archive_reason,
                       n.version, n.note_kind, n.call_outcome, n.call_next_step, n.occurred_at::text,
                       n.call_next_at::text, n.call_reason, n.qualification,
                       not exists (
                         select 1 from crm.note n2 where n2.revision_of_note_id = n.id
                       ) as is_latest
                  from crm.note n
                  left join platform.operator op on op.id = n.author_operator_id
                 where n.subject_kind = 'organization' and n.subject_id = %s::uuid
                 order by coalesce(n.root_note_id, n.id), n.revision_no
                """,
                (org_id,),
            )
            notes = self._rows(cur)

            cur.execute(
                """
                select
                  (select count(*)::int from outbound.campaign_recipient cr
                    join crm.contact_point cp2 on cp2.id = cr.contact_point_id
                   where cp2.organization_id = %s::uuid
                      or (cp2.person_id in (
                            select person_id from crm.affiliation where organization_id = %s::uuid
                          ))) as campaign_recipients,
                  (select count(distinct op.opportunity_id)::int
                     from crm.opportunity_organization op
                    where op.organization_id = %s::uuid) as opportunities,
                  (select count(distinct q.id)::int
                     from crm.quote q
                     join crm.opportunity opp on opp.id = q.opportunity_id
                    where opp.organization_id = %s::uuid
                       or opp.id in (
                             select opportunity_id from crm.opportunity_organization
                              where organization_id = %s::uuid
                          )) as quotes,
                  (select count(*)::int from crm.affiliation
                    where organization_id = %s::uuid) as affiliations,
                  (select count(*)::int from evidence.assertion
                    where resolved_kind = 'organization' and resolved_id = %s::uuid) as evidence_assertions,
                  (select count(*)::int from catalog.product
                    where manufacturer_organization_id = %s::uuid) as catalog_products
                """,
                (org_id, org_id, org_id, org_id, org_id, org_id, org_id, org_id),
            )
            ref_row = cur.fetchone()
            refs = {
                "campaign_recipients": ref_row[0],
                "opportunities": ref_row[1],
                "quotes": ref_row[2],
                "affiliations": ref_row[3],
                "evidence_assertions": ref_row[4],
                "catalog_products": ref_row[5],
            }
            person_suggestions = [s for s in safe_person_suggestions(cur) if s["organization_id"] == org_id]

        reasons: list[str] = []
        if refs["opportunities"]:
            n = refs["opportunities"]
            reasons.append(f"Participa en {n} caso{'s' if n != 1 else ''} comercial{'es' if n != 1 else ''}")
        if refs["affiliations"]:
            n = refs["affiliations"]
            reasons.append(f"Tiene {n} afiliación{'es' if n != 1 else ''} de personas")
        if refs["campaign_recipients"]:
            n = refs["campaign_recipients"]
            reasons.append(f"Sus contactos son destinatarios en {n} campaña{'s' if n != 1 else ''}")
        if refs["catalog_products"]:
            n = refs["catalog_products"]
            reasons.append(f"Fabrica {n} producto{'s' if n != 1 else ''} del catálogo")
        if refs["evidence_assertions"]:
            n = refs["evidence_assertions"]
            reasons.append(f"Hay {n} elemento{'s' if n != 1 else ''} de evidencia")
        if not reasons:
            reasons = ["Sin referencias; puede archivarse"]

        return {
            "organization": org,
            "identifiers": identifiers,
            "domains": domains,
            "classifications": classifications,
            "product_lines": product_lines,
            "contact_points": contact_points,
            "people": people,
            "notes": notes,
            "references": refs,
            "removal": {"allowed": False, "reasons": reasons},
            "person_suggestions": person_suggestions,
            "authoring": None,  # injected by the route from request.app.state
        }

    def opportunity_notes(self, opportunity_id: str) -> dict[str, Any] | None:
        """The notes on one case («Registrar seguimiento»), in the person/organization note shape.

        `None` when the case does not exist, so the route answers 404 rather than an empty list
        that would look like a case nobody has written about.
        """
        with self._read() as cur:
            cur.execute("select 1 from crm.opportunity where id = %s::uuid", (opportunity_id,))
            if cur.fetchone() is None:
                return None
            cur.execute(
                """
                select n.id::text, n.root_note_id::text, n.revision_no, n.body,
                       n.author_operator_id::text, op.display_name as author_name,
                       n.created_at::text, n.status, n.archived_at::text, n.archive_reason,
                       n.version, n.note_kind, n.call_outcome, n.call_next_step, n.occurred_at::text,
                       not exists (
                         select 1 from crm.note n2 where n2.revision_of_note_id = n.id
                       ) as is_latest
                  from crm.note n
                  left join platform.operator op on op.id = n.author_operator_id
                 where n.subject_kind = 'opportunity' and n.subject_id = %s::uuid
                 order by coalesce(n.root_note_id, n.id), n.revision_no
                """,
                (opportunity_id,),
            )
            notes = self._rows(cur)
        return {"opportunity_id": opportunity_id, "notes": notes}

    def opportunity_memory(self, opportunity_id: str) -> dict[str, Any] | None:
        """The latest machine memory for one case, plus institution and person memories if any.

        Returns `None` when the case does not exist (route answers 404).
        Returns an object with ``case_memory``, ``institution_memory`` and ``person_memory``
        keys; any key is ``null`` when no memory has been written yet (switch off or no emails
        processed yet).
        """
        with self._read() as cur:
            cur.execute("select 1 from crm.opportunity where id = %s::uuid", (opportunity_id,))
            if cur.fetchone() is None:
                return None
            # Case memory.
            cur.execute(
                """
                select sm.memory, sm.version, sm.model, sm.created_at::text, sm.source_record_id::text
                  from evidence.subject_memory sm
                 where sm.subject_kind = 'opportunity' and sm.subject_id = %s::uuid
                 order by sm.version desc
                 limit 1
                """,
                (opportunity_id,),
            )
            row = cur.fetchone()
            case_memory = (
                {**dict(row[0]), "version": row[1], "model": row[2],
                 "written_at": row[3], "source_record_id": row[4]}
                if row else None
            )
            # Institution memory — from the primary linked org.
            cur.execute(
                """
                select sm.memory, sm.version, sm.model, sm.created_at::text, oo.organization_id::text
                  from crm.opportunity_organization oo
                  join evidence.subject_memory sm
                    on sm.subject_kind = 'organization' and sm.subject_id = oo.organization_id
                 where oo.opportunity_id = %s::uuid
                 order by oo.created_at, sm.version desc
                 limit 1
                """,
                (opportunity_id,),
            )
            row = cur.fetchone()
            institution_memory = (
                {**dict(row[0]), "version": row[1], "model": row[2],
                 "written_at": row[3], "organization_id": row[4]}
                if row else None
            )
        return {
            "opportunity_id": opportunity_id,
            "case_memory": case_memory,
            "institution_memory": institution_memory,
        }

    def opportunity_threads(self, opportunity_id: str, person_guesses: Any = None) -> dict[str, Any] | None:
        """Every captured email on the Gmail threads of one case, grouped by thread (`case_threads`).

        The threads are the ones `_SQL_PIPELINE_CONTACT` reads: any thread with an email linked to
        the case, plus the threads its quote revisions came from. `None` when the case does not exist.
        Each message carries `person_guesses`, the «¿Es …?» guesses about its sender:
        `person_guesses(message_ids)` is the people rules' `guesses_for_case` (empty without them).
        """
        with self._read() as cur:
            cur.execute("select 1 from crm.opportunity where id = %s::uuid", (opportunity_id,))
            if cur.fetchone() is None:
                return None
            cur.execute(
                _SQL_CASE_THREADS + """
                select distinct on (sr.payload->>'gmail_message_id')
                       sr.payload->>'gmail_thread_id' as thread_id,
                       sr.payload->>'gmail_message_id' as message_id,
                       sr.payload->>'sent_at' as sent_at,
                       sr.payload->>'subject_raw' as subject,
                       sr.payload->>'sender' as sender,
                       sr.payload->>'recipients' as recipients,
                       (select cm.direction from comms.message cm
                         where cm.provider_message_id = sr.payload->>'gmail_message_id'
                         order by cm.created_at limit 1) as direction,
                       """ + WEB_FORM_REPLY_TO_SQL + """ as web_form_reply_to,
                       case when jsonb_typeof(sr.payload->'documents') = 'array'
                            then sr.payload->'documents' else '[]'::jsonb end as documents
                  from threads t
                  join evidence.source_record sr
                    on sr.kind = 'gmail_message' and sr.payload->>'gmail_thread_id' = t.thread_id
                 where not sr.is_quarantined and sr.review_status <> 'rejected'
                 order by sr.payload->>'gmail_message_id', sr.created_at
                """,
                {"o": opportunity_id},
            )
            rows = self._rows(cur)
            cur.execute(_SQL_SUPPLIER_DOMAINS)
            suppliers = [r[0] for r in cur.fetchall()]
        threads = case_threads(rows, suppliers)
        messages = [m for t in threads for m in t["messages"]]
        found = person_guesses([m["message_id"] for m in messages if m.get("message_id")]) \
            if person_guesses is not None and messages else {}
        for m in messages:
            m["person_guesses"] = list(found.get(m.get("message_id"), []))
        return {"opportunity_id": opportunity_id, "threads": threads}

    def lookup(self, q: str) -> dict[str, Any]:
        """«¿Ya lo tenemos?»: where a correo, name or domain already is (`system_lookup.lookup`)."""
        from origenlab_api.v2.system_lookup import lookup

        with self._read() as cur:
            return lookup(cur, q)

    def opportunity_message_source(self, opportunity_id: str, message_id: str) -> dict[str, Any] | None:
        """Where one email of the case is stored (`comms.message.eml_storage_path`, null when only a
        staged record exists), for the reader (`case_mail.read_message`). `None` when the message
        is not on one of the case's threads — the reader opens nothing outside the case."""
        with self._read() as cur:
            cur.execute(
                _SQL_CASE_THREADS + """
                select (select cm.eml_storage_path from comms.message cm
                         where cm.provider_message_id = sr.payload->>'gmail_message_id'
                           and cm.eml_storage_path is not null
                         order by cm.created_at limit 1) as eml_storage_path,
                       sr.payload->>'gmail_message_id' as message_id
                  from threads t
                  join evidence.source_record sr
                    on sr.kind = 'gmail_message' and sr.payload->>'gmail_thread_id' = t.thread_id
                 where sr.payload->>'gmail_message_id' = %(m)s
                   and not sr.is_quarantined and sr.review_status <> 'rejected'
                 limit 1
                """,
                {"o": opportunity_id, "m": message_id},
            )
            rows = self._rows(cur)
            return rows[0] if rows else None

    def quote_readings(self, limit: int = 100) -> dict[str, Any]:
        """The quote PDFs the reader refused, newest first, one row per PDF — its newest refusal, of
        whichever reader version and week (`quote_reading_rows`)."""
        with self._read() as cur:
            cur.execute(
                """
                select value_norm, code, recorded_at, quote_number, revision_no, sent_at, opportunity_id, case_title
                  from (select distinct on (lower(r.pdf_sha256))
                               a.value_norm, a.value ->> 'code' as code, a.created_at,
                               to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as recorded_at,
                               q.quote_number, r.revision_no, r.sent_at::text as sent_at,
                               o.id::text as opportunity_id, o.title as case_title
                          from evidence.assertion a
                          join crm.quote_revision r on r.id::text = a.value ->> 'revision_id'
                          join crm.quote q on q.id = r.quote_id
                          join crm.opportunity o on o.id = q.opportunity_id
                         where a.kind = 'quote_read' and o.kind = 'sale'  -- case_kind.SALE_CASES
                           and not exists (select 1 from evidence.source_record d where d.kind = 'quote_document'
                                            and d.dedupe_key = 'quote_document:' || lower(r.pdf_sha256))
                         order by lower(r.pdf_sha256), a.created_at desc, a.id desc) newest
                 order by created_at desc
                 limit %s
                """,
                (max(1, min(int(limit), 500)),),
            )
            rows = self._rows(cur)
        return {"items": quote_reading_rows(rows)}

    def opportunity_mail_documents(self, opportunity_id: str) -> dict[str, Any] | None:
        """The Gmail messages linked to one case and the documents each carries.

        What «Registrar cotización» / «Nueva revisión» pick from: a quote already sent is recorded
        from a message already linked to the case, and names one document that message carries.
        Each document says whether it is already a quote revision (anywhere — one document is
        one revision), so the drawer can show it as recorded instead of offering it again.
        `cn_tokens` are the capture's quote-number readings of the file name, a hint the operator
        confirms, never a number recorded on its own. `None` when the case does not exist.
        """
        with self._read() as cur:
            cur.execute("select 1 from crm.opportunity where id = %s::uuid", (opportunity_id,))
            if cur.fetchone() is None:
                return None
            cur.execute(
                """
                select distinct on (s.id)
                       s.id::text as source_record_id, s.payload->>'subject_raw' as subject,
                       s.payload->>'sent_at' as sent_at,
                       case when jsonb_typeof(s.payload->'documents') = 'array'
                            then s.payload->'documents' else '[]'::jsonb end as documents
                  from crm.opportunity_evidence e
                  join evidence.source_record s on s.id = e.source_record_id
                 where e.opportunity_id = %s::uuid and e.unlinked_at is null
                   and s.kind = 'gmail_message' and not s.is_quarantined
                 order by s.id
                """,
                (opportunity_id,),
            )
            rows = self._rows(cur)
            shas = sorted({
                str(d.get("sha256")).lower()
                for r in rows for d in (r["documents"] or [])
                if isinstance(d, dict) and d.get("sha256")
            })
            recorded: dict[str, dict[str, Any]] = {}
            if shas:
                cur.execute(
                    """
                    select r.pdf_sha256, q.quote_number, r.revision_no,
                           q.opportunity_id::text as opportunity_id
                      from crm.quote_revision r join crm.quote q on q.id = r.quote_id
                     where r.pdf_sha256 = any(%s)
                    """,
                    (shas,),
                )
                recorded = {r["pdf_sha256"]: r for r in self._rows(cur)}
        messages = []
        for r in sorted(rows, key=lambda m: str(m["sent_at"] or ""), reverse=True):
            documents = []
            for d in r["documents"] or []:
                if not isinstance(d, dict) or not d.get("sha256"):
                    continue
                sha = str(d["sha256"]).lower()
                hit = recorded.get(sha)
                documents.append({
                    "sha256": sha,
                    "filename": d.get("filename"),
                    "cn_tokens": list(d.get("cn_tokens") or []),
                    "recorded": (
                        {"quote_number": hit["quote_number"], "revision_no": hit["revision_no"],
                         "on_this_case": hit["opportunity_id"] == opportunity_id}
                        if hit else None
                    ),
                })
            messages.append({
                "source_record_id": r["source_record_id"],
                "subject": r["subject"],
                "sent_at": r["sent_at"],
                "documents": documents,
            })
        return {"opportunity_id": opportunity_id, "messages": messages}

    def opportunity_quote_candidates(self, opportunity_id: str) -> dict[str, Any] | None:
        """Read-only cross-thread proposals. Never link evidence or create a quotation here.

        Require a unique printed number in the existing case, an earlier captured *sent*
        Gmail PDF with the same exact CN token, and a shared external participant in the
        linked case evidence. A reused quote number or shared OrigenLab mailbox alone
        cannot establish identity; the operator still opens both messages and decides.
        """
        with self._read() as cur:
            cur.execute(
                """select title from crm.opportunity where id = %s::uuid""",
                (opportunity_id,),
            )
            row = cur.fetchone()
            if row is None:
                return None
            title = str(row[0])
            token = _cross_thread_quote_code(title)
            if token is None:
                return {"opportunity_id": opportunity_id, "candidates": []}
            cur.execute(
                """select sr.id::text as source_record_id,
                          sr.payload->>'sender' as sender,
                          sr.payload->>'recipients' as recipients,
                          sr.payload->>'sent_at' as sent_at
                     from crm.opportunity_evidence oe
                     join evidence.source_record sr on sr.id = oe.source_record_id
                    where oe.opportunity_id = %s::uuid and oe.unlinked_at is null
                      and sr.kind = 'gmail_message' and not sr.is_quarantined
                      and sr.review_status <> 'rejected'""",
                (opportunity_id,),
            )
            case_rows = self._rows(cur)
            participants: set[str] = set()
            already_linked: set[str] = set()
            earliest = None
            for case_row in case_rows:
                already_linked.add(case_row["source_record_id"])
                participants.update(_cross_thread_addresses(
                    case_row["sender"], case_row["recipients"],
                ))
                try:
                    at = datetime.fromisoformat(str(case_row["sent_at"]))
                    if at.tzinfo is not None and (earliest is None or at < earliest):
                        earliest = at
                except (TypeError, ValueError):
                    pass
            if not participants or earliest is None:
                return {"opportunity_id": opportunity_id, "candidates": []}
            cur.execute(
                """select sr.id::text as source_record_id,
                          sr.payload->>'gmail_message_id' as gmail_message_id,
                          sr.payload->>'gmail_thread_id' as gmail_thread_id,
                          sr.payload->>'sender' as sender,
                          sr.payload->>'recipients' as recipients,
                          sr.payload->>'subject_raw' as subject,
                          sr.payload->>'sent_at' as sent_at,
                          doc.value as document,
                          exists (
                              select 1 from crm.quote_revision qr
                               where lower(qr.pdf_sha256) = lower(doc.value->>'sha256')
                          ) as recorded
                     from evidence.source_record sr
                     cross join lateral jsonb_array_elements(
                         case when jsonb_typeof(sr.payload->'documents') = 'array'
                              then sr.payload->'documents' else '[]'::jsonb end
                     ) as doc(value)
                    where sr.kind = 'gmail_message' and not sr.is_quarantined
                      and sr.review_status <> 'rejected'
                      and (doc.value->'cn_tokens') ? %s
                    order by sr.payload->>'sent_at' desc
                    limit 50""",
                (token,),
            )
            possible = self._rows(cur)
            # A quotation thread may already have its own commercial case. Never
            # let a follow-up case claim that existing case's PDF merely because
            # they share a number and contact; show the original case for review.
            threads = sorted({
                str(item["gmail_thread_id"])
                for item in possible if item["gmail_thread_id"]
            })
            existing_cases: dict[str, list[dict[str, str]]] = defaultdict(list)
            if threads:
                cur.execute(
                    """select distinct sr.payload->>'gmail_thread_id' as thread_id,
                              o.id::text as opportunity_id, o.title
                         from crm.opportunity_evidence oe
                         join crm.opportunity o on o.id = oe.opportunity_id
                         join evidence.source_record sr on sr.id = oe.source_record_id
                        where oe.unlinked_at is null and sr.kind = 'gmail_message'
                          and not sr.is_quarantined
                          and sr.payload->>'gmail_thread_id' = any(%s)
                        order by thread_id, opportunity_id""",
                    (threads,),
                )
                for row in self._rows(cur):
                    existing_cases[str(row["thread_id"])].append({
                        "opportunity_id": str(row["opportunity_id"]),
                        "title": str(row["title"]),
                    })
        candidates: list[dict[str, Any]] = []
        for candidate in possible:
            if candidate["source_record_id"] in already_linked:
                continue
            # The quote was SENT from the captured OrigenLab mailbox, not received
            # from a customer or merely mentioned in an unrelated incoming message.
            sender = str(candidate["sender"] or "")
            if "contacto@origenlab.cl" not in {
                addr.lower() for _, addr in getaddresses([sender])
            }:
                continue
            shared = participants & _cross_thread_addresses(
                candidate["sender"], candidate["recipients"],
            )
            if not shared:
                continue
            try:
                at = datetime.fromisoformat(str(candidate["sent_at"]))
                if at.tzinfo is None or at >= earliest:
                    continue
            except (TypeError, ValueError):
                continue
            doc = candidate["document"]
            sha = str(doc.get("sha256") or "").lower() if isinstance(doc, dict) else ""
            filename = str(doc.get("filename") or "") if isinstance(doc, dict) else ""
            if (not re.fullmatch(r"[0-9a-f]{64}", sha)
                    or not filename.lower().endswith(".pdf")
                    or doc.get("bytes_hash_verified") is not True):
                continue
            gmail_id = str(candidate["gmail_message_id"] or "")
            if not re.fullmatch(r"[0-9a-f]+", gmail_id):
                continue
            candidates.append({
                "source_record_id": candidate["source_record_id"],
                "subject": candidate["subject"],
                "sent_at": candidate["sent_at"],
                "quote_token": token,
                "filename": filename,
                "document_sha256": sha,
                "gmail_url": f"https://mail.google.com/mail/?authuser=contacto%40origenlab.cl#all/{gmail_id}",
                "reason": "Número de cotización exacto y destinatario externo compartido",
                "recorded_elsewhere": bool(candidate["recorded"]),
                "other_cases_on_quote_thread": [
                    case for case in existing_cases.get(str(candidate["gmail_thread_id"]), [])
                    if case["opportunity_id"] != opportunity_id
                ],
            })
        return {"opportunity_id": opportunity_id, "candidates": candidates[:10]}

    def opportunity_purchase_order_candidates(self, opportunity_id: str) -> dict[str, Any] | None:
        """Suggest a standalone Gmail PO, never assert a quote match or close a case.

        The PDF's quoted reference and line items are NOT available in Gmail's captured
        metadata. We can suggest it from its verified file, a shared external recipient
        with a sent quotation, and chronological order. Only a reviewing operator can
        compare the actual PDF, link the evidence and record the won decision.
        """
        with self._read() as cur:
            cur.execute(
                """select id::text as id from crm.opportunity where id = %s::uuid""",
                (opportunity_id,),
            )
            if cur.fetchone() is None:
                return None
            cur.execute(
                """select qr.sent_at, sr.payload->>'sender' as sender,
                          sr.payload->>'recipients' as recipients
                     from crm.quote q join crm.quote_revision qr on qr.quote_id=q.id
                     join evidence.source_record sr on sr.id=qr.origin_source_record_id
                    where q.opportunity_id=%s::uuid and qr.status='sent'
                      and qr.sent_at is not null and sr.kind='gmail_message'
                      and qr.superseded_by_revision_no is null""",
                (opportunity_id,),
            )
            rows = self._rows(cur)
            participants: set[str] = set()
            sent_dates = []
            for r in rows:
                participants.update(_cross_thread_addresses(r["sender"], r["recipients"]))
                if r["sent_at"]:
                    sent_dates.append(r["sent_at"])
            if not participants or not sent_dates:
                return {"opportunity_id": opportunity_id, "candidates": []}
            first_sent = min(sent_dates)
            cur.execute(
                """select sr.id::text as source_record_id,
                          sr.payload->>'gmail_message_id' as gmail_id,
                          sr.payload->>'gmail_thread_id' as thread_id,
                          sr.payload->>'sender' as sender,
                          sr.payload->>'recipients' as recipients,
                          sr.payload->>'subject_raw' as subject,
                          sr.payload->>'sent_at' as sent_at,
                          doc.value as document,
                          exists (
                            select 1 from crm.opportunity_evidence oe
                             where oe.source_record_id=sr.id and oe.unlinked_at is null
                          ) as already_linked
                     from evidence.source_record sr
                     cross join lateral jsonb_array_elements(
                       case when jsonb_typeof(sr.payload->'documents')='array'
                            then sr.payload->'documents' else '[]'::jsonb end
                     ) doc(value)
                    where sr.kind='gmail_message' and not sr.is_quarantined
                      and sr.review_status <> 'rejected'
                      and sr.created_at >= %s::timestamptz
                      and (
                        doc.value->>'filename' ~* '^(o[.]?c|orden de compra)[ _#n°º0-9-]*[. ]*pdf$'
                      )
                    order by sr.created_at desc
                    limit 200""",
                (first_sent,),
            )
            possible = self._rows(cur)
        import re as _re
        oc_re = _re.compile(r"(?:o[.]?c|orden\s+de\s+compra)\s*(?:n[°º]?\s*)?(\d{5,})", _re.I)
        candidates = []
        for row in possible:
            if row["already_linked"]:
                continue  # Never steal PO evidence already associated with another case.
            sender_addresses = {
                addr.lower() for _, addr in getaddresses([str(row["sender"] or "")])
            }
            if not sender_addresses or "contacto@origenlab.cl" in sender_addresses:
                continue
            shared = participants & _cross_thread_addresses(row["sender"], row["recipients"])
            if not shared:
                continue
            doc = row["document"]
            if not isinstance(doc, dict) or doc.get("bytes_hash_verified") is not True:
                continue
            filename = str(doc.get("filename") or "")
            sha = str(doc.get("sha256") or "").lower()
            if not _re.fullmatch(r"[0-9a-f]{64}", sha):
                continue
            mail_id = str(row["gmail_id"] or "")
            if not _re.fullmatch(r"[0-9a-f]+", mail_id):
                continue
            found = oc_re.search(filename) or oc_re.search(str(row["subject"] or ""))
            candidates.append({
                "source_record_id": row["source_record_id"],
                "gmail_url": f"https://mail.google.com/mail/?authuser=contacto%40origenlab.cl#all/{mail_id}",
                "subject": row["subject"],
                "sent_at": row["sent_at"],
                "filename": filename,
                "document_sha256": sha,
                "purchase_order_number": found.group(1) if found else None,
                "reason": "PDF de OC verificado y participante externo compartido con la cotización",
            })
        return {"opportunity_id": opportunity_id, "candidates": candidates[:10]}

    def person_suggestions(self) -> dict[str, Any]:
        """People the quote emails name and the CRM does not hold yet (`person_suggestions.py`)."""
        with self._read() as cur:
            items = safe_person_suggestions(cur)
        return {"items": items, "total": len(items)}

    def history(self, limit: int = 100) -> dict[str, Any]:
        """«Historial»: the decisions of the last 60 days in plain Spanish (`history.py`)."""
        from origenlab_api.v2.history import read_history

        with self._read() as cur:
            return read_history(cur, limit)

    def operations(self) -> dict[str, Any]:
        """«Operaciones» (spec 2026-10-13): the database cards, the rule actions and the counts."""
        from origenlab_api.v2.operations import build_operations, read_operation_facts

        def load() -> dict[str, Any]:
            with self._read() as cur:
                facts = read_operation_facts(cur)
                cur.execute("select now()")
                now = cur.fetchone()[0]
            return build_operations(facts, now.isoformat())

        return self._facts_cache.get(load)

    def infrastructure(self, render_api_key: str | None = None) -> dict[str, Any]:
        """«Costos e infraestructura»: Supabase usage from SQL + Render via API (cached 10 min)."""
        from origenlab_api.v2.infrastructure import RenderClient, read_infrastructure

        client = RenderClient(render_api_key) if render_api_key else None
        with self._read() as cur:
            return read_infrastructure(cur, client, self._render_cache)

    def mail_sync(self) -> dict[str, Any]:
        """Whether the Gmail capture is running. Its age is measured by the database clock, never
        an address, a subject or a message."""
        with self._read() as cur:
            cur.execute(
                """
                select authorization_state, last_synced_at,
                       floor(extract(epoch from now() - last_synced_at) / 60)::int
                  from comms.mailbox where address_norm = %s
                """,
                (MAIL_SYNC_MAILBOX,),
            )
            row = cur.fetchone()
        return mail_sync_state(*(row or (None, None, None)))

    def mail_quote_numbers(self) -> dict[str, Any]:
        """Quote numbers the captured Gmail already shows: number, first sighting, message count.
        No address, subject or institution, so every role reads the same body."""
        with self._read() as cur:
            cur.execute(MAIL_QUOTE_NUMBERS_SQL)
            rows = cur.fetchall()
        return {
            "items": [
                {"quote_number": str(n), "first_seen_at": seen.isoformat(), "messages": int(count)}
                for n, seen, count in rows
            ]
        }

    # -- review queue: what the CRM itself cannot show

    def review(self) -> dict[str, Any]:
        # Collect only the sha256 values we actually need to check (the ones present in the
        # Drive ledgers), then look them up with a targeted any(%s) instead of fetching every
        # revision's hash unconditionally. Empty ledger → no query needed.
        drive_shas = [link.document_sha256 for link in self._drive.values() if link.document_sha256]
        with self._read() as cur:
            if drive_shas:
                cur.execute(
                    "select pdf_sha256 from crm.quote_revision where pdf_sha256 = any(%s)",
                    (drive_shas,),
                )
                in_crm = {str(r[0]).lower() for r in cur.fetchall()}
            else:
                in_crm: set[str] = set()
            cur.execute(
                """
                select a.kind, a.resolution, count(*) from evidence.assertion a
                 where a.resolution in ('unresolved', 'ambiguous') group by 1, 2 order by 3 desc
                """
            )
            assertions = [{"kind": r[0], "resolution": r[1], "count": int(r[2])} for r in cur.fetchall()]
            cur.execute(
                """
                select a.id::text as assertion_id, a.value_norm, a.ambiguity_note,
                       a.source_record_id::text
                  from evidence.assertion a
                 where a.kind = 'organization_name' and a.resolution = 'ambiguous'
                 order by a.value_norm
                """
            )
            ambiguous_orgs = self._rows(cur)
        not_imported = [
            {
                **link.as_dict(),
                "ledger_crm_status": link.ledger_crm_status,
                "gmail_url": gmail_url(link.gmail_message_id),
            }
            for link in self._drive.values()
            if link.document_sha256 not in in_crm
        ]
        not_imported.sort(key=lambda d: (d.get("ledger_crm_status") or "", d.get("quote_number") or ""))
        return {
            "archived_not_in_crm": not_imported,
            "open_assertions": assertions,
            "ambiguous_organizations": ambiguous_orgs,
            "drive_configured": self.drive_configured,
        }


#: «BAJA» requests per campaign whose In-Reply-To proved a message that campaign sent.
_BAJA_LINEAGE_BY_CAMPAIGN_SQL = """
select s.campaign_id::text, count(*)
  from evidence.assertion a
  join comms.message m on m.id = case when a.value ? 'lineage_message_id' then (a.value->>'lineage_message_id')::uuid end
  join outbound.send_attempt s on s.id = m.send_attempt_id
 where a.kind = 'unsubscribe_request' and s.campaign_id is not null
 group by 1
"""


def _subject_state(c: Mapping[str, Any]) -> str:
    """`recorded`, or why there is no subject: V1 history never imported it, or a draft has none yet."""
    if c.get("subject"):
        return "recorded"
    return "not_imported" if c.get("origin") == "imported_v1" else "not_set"


#: Brand-id → human-readable name for ``crm.organization_product_line.line_id``.
#: Mirrors the six entries in ``equipment_taxonomy.json`` brands array; pinned here so the
#: product-line read does not load the full taxonomy just to name a line.
_LINE_NAMES: dict[str, str] = {
    "hielscher":       "Hielscher Ultrasonics",
    "ortoalresa":      "Ortoalresa",
    "ika":             "IKA",
    "adam-equipment":  "Adam Equipment",
    "loeser":          "Löser Messtechnik",
    "serva":           "SERVA Electrophoresis",
}



def _attach_interests(
    rows: list[dict[str, Any]], address_by_id: dict[str, str], inputs: "AudienceInputs"
) -> None:
    """The recorded equipment-interest evidence of each recipient on the page, by exact stored address.

    The same derivation as the Marketing audience (`compose`); a recipient with none gets an empty
    list, which the dashboard shows as «Sin interés registrado», never as a low interest.
    """
    from origenlab_api.v2.equipment_taxonomy import load_taxonomy
    from origenlab_api.v2.marketing_audience import compose

    composed = compose(load_taxonomy(), inputs)
    by_address: dict[str, list[dict[str, Any]]] = {}
    for p in composed.get("persons", []):
        by_address.setdefault(p["address"], []).extend(p.get("interests") or [])
    for r in rows:
        r["interests"] = by_address.get(address_by_id.get(r["recipient_id"], ""), [])


