# OrigenLab V2 — state machines and operator workflows

**Purpose.** What actually happens, step by step, and what each step is
allowed to change.

**This document owns:** every state vocabulary and transition table; the
twelve operator workflows; the purpose-scoped send predicate and its three
enforcement points; the dispatch linearization limit; the quotation
arithmetic, party snapshot and supersession rules.

**It does not own:** entity definitions ([`DOMAIN.md`](DOMAIN.md)), authority
and retention ([`DATA.md`](DATA.md)), infrastructure
([`ARCHITECTURE.md`](ARCHITECTURE.md)), runbooks
([`OPERATIONS.md`](OPERATIONS.md)).

Everything here is **[V2 DECISION]** and **[PLANNED]**. No command described
below exists yet.

## 0. Conventions

Every workflow step is described as **actor · command · preconditions · state
change · durable evidence · failure behaviour**. Three rules apply everywhere:

1. **Every state change is a command.** Commands are `POST` routes on FastAPI,
   carry a trusted operator identity and an idempotency key, and take an
   expected version where concurrent edits are possible.
2. **Every state change writes exactly one `crm.domain_event`** in the same
   transaction. No event, no transition.
3. **Failure is refusal, not repair.** A command that cannot satisfy its
   preconditions returns the specific rule that failed and changes nothing.

## 1. State vocabularies

### 1.1 Opportunity stage

`lead → qualifying → qualified → quoting → negotiating → {won, lost}`, plus
`abandoned`.

| From | Allowed to |
|---|---|
| `lead` | `qualifying`, `abandoned`, `lost` |
| `qualifying` | `qualified`, `lead`, `abandoned`, `lost` |
| `qualified` | `quoting`, `qualifying`, `abandoned`, `lost` |
| `quoting` | `negotiating`, `qualified`, `abandoned`, `lost` |
| `negotiating` | `won`, `lost`, `quoting`, `abandoned` |
| `lost`, `abandoned` | `lead`, `qualifying`, `qualified`, `quoting`, `negotiating` — reopening |
| `won` | nothing — terminal (an admin may undo a person's win, below) |

`won ⇔ (won_quote_id, won_revision_no)` set. `won`/`lost`/`abandoned` ⇔
`closed_at` set. Only the API role may update `stage`.

**Reopening (owner decision 2026-10-10, STATUS.md §2.7.90).** A `lost` or
`abandoned` case goes back to an open stage as **the same case**, with its
quotes, links and history: an ordinary `advance_case_stage`, recorded as an
`opportunity.staged` event marked `reopened`, which clears `closed_at` and
`close_reason`. Everything else holds — the requesting-institution rule from
`qualified` on, one move per command, a note. `won` stays terminal (taking back
a machine's win is the correction below). A case an undo of the email rules
discarded (`close_reason = discarded_by_correction`) was never a case and is
never reopened: its email opens a new one. Until this date reopening meant a
new case referencing the old one (`crm.opportunity.reopened_from_opportunity_id`,
kept, no longer written); in practice it lost the quotes and made a wrong close
expensive to undo, so the rule was simplified.

**Undoing a win (2026-12-03).** An admin may take a `won` case back to the stage its win came from
(`undo_case_win`, «Deshacer ganada»), with a reason, whoever recorded the win, unless a factura exists
(`crm.invoice` row on the case, 409 `case_has_invoice`). One declared exception in the stage guard
(`origenlab.case_win_undo`, `20261203100000_slice9_undo_case_win.sql`); recorded as
`opportunity.stage_corrected` with `undo_win`; the won pair and the close facts are cleared.

**This table is a trigger as of 2026-09-22**
(`crm.opportunity_stage_guard`, `20260922200000_slice3_commercial_case_commands.sql`),
not only a table in this document: a case is opened at `lead` and at no other
stage and moves only along the rows above (since 2026-10-10,
`20261010180000_slice7_reopen_closed_case.sql`, including the reopening row). `advance_case_stage` refuses the same
moves first, with a sentence naming the rule, so an operator reads prose and a
stray `UPDATE` still meets the rule.

**`lost` and `abandoned` are reachable from `lead`**, which the shipped
`opportunity_organization_required_from_qualified` CHECK accidentally
prevented for a case with no institution — corrected in the same migration
([`DOMAIN.md`](DOMAIN.md) §3.6.5). **`won` is not reachable through
`advance_case_stage`**: a case is won against a specific quote revision, which
that request cannot name, so it refuses `won` by name (`won_requires_a_quote`)
rather than letting it end in a constraint violation. `record_case_won` is the
command that names the revision (step 7 below).

**`abandoned` requires an operator and a motive** ([`DOMAIN.md`](DOMAIN.md)
§3.4, 2026-09-22). `abandon_opportunity(opportunity, reason)` is an operator
command; `close_reason` must be non-blank, and **no timer, cron job, queue
worker, classifier or import may write `stage`**. Inactivity produces no
transition: it is read at query time from `crm.activity` and displayed as a
warning, never stored as a state.

### 1.2 Quote revision status

`draft → in_review → approved → sent`; `in_review → draft`;
`{draft, in_review, approved} → void`.

- At most one revision per quote in `{draft, in_review}`.
- Once `approved` or `sent`, a trigger rejects **any** line or price change.
- `sent` requires `pdf_sha256` and exactly one of `sent_attempt_id` (a V2
  send) or `sent_message_id` (an operator-linked Gmail message whose
  attachment hash matches).
- **Supersession is a fact, not a status.** When a newer revision is approved,
  the previous `approved` or `sent` revision gains `superseded_by_revision_no`
  and `superseded_at`. **A sent revision stays `sent` forever.** A
  `historical_import` revision may instead be superseded by a lower-numbered
  current revision of its quote, when an operator names the current one
  (`resolve_current_revision`, §W2 step 8): its number is import order, not
  send order.

### 1.3 Campaign status

`draft → audience_frozen → approved → active ⇄ paused → completed →
archived`; any non-terminal → `cancelled`.

**A campaign block is not a status** (§W13, 2026-09-27). The status machine is still unbuilt, so
`paused` has no command that sets it; what stops a campaign today is an active
`outbound.campaign_block` — a separate, append-only fact with its own author and reason that no
status change can lift. A `paused` status, once something sets it, is enforced alongside it:
`outbound.campaign_hold_refusals` reports `campaign_paused` and every reservation and dispatch
refuses it.

### 1.4 Campaign recipient state

`snapshotted → {excluded, reserved}`;
`reserved → {sent, excluded, failed, snapshotted, needs_review}`;
`needs_review → {sent, snapshotted, failed}`;
`sent → {bounced, replied, unsubscribed}`.

`excluded` carries **every** reason it was excluded for, not the first that fired:
`exclusion_reasons text[]`, non-empty exactly when the state is `excluded`, never
holding NULL, and drawn from the closed vocabulary

`{block, block_domain, prior_contact, prior_reply, cooldown, policy_supplier,
policy_no_channel, policy_internal_domain, policy_noise_address,
policy_noise_organization, precheck_block, precheck_switch, manual_inactive,
manual_hold, invalid_address, already_in_audience}`.

The first seven are the original Slice 0 codes; the rest reconcile the two V1 export
gates onto one vocabulary. Evaluation is **complete** — an operator who clears one
reason must not then discover a second — and the application sorts and de-duplicates
the array, which a CHECK cannot express without a subquery. `invalid_address` is the
one terminal reason: with no mailbox, no other rule can be evaluated.

### 1.5 Send attempt — two independent vocabularies

**Submission state** (did Gmail take the message?):
`reserved, skipped, dispatching, accepted, rejected, ambiguous, not_dispatched`.

| From | Allowed to |
|---|---|
| `reserved` | `skipped`, `dispatching` |
| `dispatching` | `accepted`, `rejected`, `ambiguous`, `not_dispatched` |
| `ambiguous` | `accepted`, `not_dispatched` |

**Delivery state** (what happened afterwards):
`n/a, pending, sent_copy_confirmed, bounced, complained`, with
`bounce_class ∈ {hard, soft}`.

`delivery_state ≠ 'n/a' ⇔ submission_state = 'accepted'`.
`pending → {sent_copy_confirmed, bounced, complained}`;
`sent_copy_confirmed → {bounced, complained}`.

**An accepted message that later bounces stays `accepted`.** Only
`delivery_state` becomes `bounced`. Gmail accepted the submission; a bounce
does not erase that fact. **Submission state, delivery state and
campaign-recipient state are three separate things and are never collapsed.**

<a id="m-wf-control-truth"></a>
### 1.6 Contact control kinds and purposes — the truth table

Every `outbound.contact_control` row carries `purpose ∈ {all, marketing}`,
and `(scope, value_norm, kind, purpose)` is unique. **One applicability rule,
no exceptions: a row applies to an attempt when its `purpose` is `all` or
equals the attempt's purpose.** `all` therefore reaches marketing and
transactional attempts alike; `marketing` reaches marketing attempts only.
This table is the single normative statement; other documents link here.

| Kind | Purpose | Recorded when | Marketing attempt | Transactional attempt | Expires | Campaign-overridable |
|---|---|---|---|---|---|---|
| `block` | `all` | hard bounce, invalid address, complaint, explicit global operator block, legacy suppression whose reason cannot be safely classified (pending operator review) | **refused** | **refused** | never | **never** |
| `block` | `marketing` | marketing unsubscribe; marketing-only exclusion (campaign, supplier or domain policy) | **refused** | ignored | never | **never** |
| `prior_contact` | `marketing` | every accepted send of either purpose; every Wave 1A historical contact | **refused**, unless an approved per-recipient override (W12) | ignored | **never** | override only |
| `cooldown` | `marketing` | an accepted marketing send; `until_at = accepted_at + recontact_interval_days` | **refused** while `until_at > now()` | ignored | at `until_at` | **never** |
| `prior_contact`, `cooldown` | `all` | — | — | — | — | **does not exist** — rejected by CHECK |

`prior_contact` and `cooldown` are facts about outreach, so they are always
`marketing`: a previously contacted address stays reachable for a legitimate
transactional delivery unless an applicable `all` block exists. The kind ⇒
purpose restrictions are CHECK constraints. **Refusals, not permissions**:
there is no opt-in or consent state, and nothing is ever sent because a flag
says "consented" — only because every clause of §2 applicable to the purpose
holds.

**Transactional is a workflow property, never an operator choice.** An
attempt's purpose is set by the command that creates it, from a closed list of
eligible transactional workflows, and every transactional attempt carries a
typed reference to its business object or triggering evidence. Today the list
has one entry — `send_quote`, referencing an `approved` `quote_revision` (W5).
Candidates for later entries — a reply to a customer's inbound `comms.message`,
a communication on an existing non-terminal opportunity to one of its current
participants — enter only by migration and review, each with its own mandatory
reference. Campaign content, bulk sends and any message without such a
reference are marketing; `begin_dispatch` and `send_one` refuse a transactional
attempt whose reference is missing or fails its workflow's preconditions.
Marketing content cannot be relabelled transactional.

**Web quote form submissions** (`POST /v2/web/quote-request`, flag-gated) are not outbound commercial
mail: the message goes to contacto@'s own inbox, not to a customer address, and carries no
marketing content. The `send_control` table, the W10 suppression list, campaign budgets and
the opt-in / refusal machinery do not apply. The message is identified to the capture triage by
`X-OrigenLab-Origin: web-quote-form/v1` and a valid `Reply-To`, which together trigger the
web-quote triage rule (TRIAGE_VERSION 4) and file the email as a Solicitud in Hoy.

**Transactional duplicates are prevented by idempotency, not by
`prior_contact`**: the command receipt (`platform.command_receipt`), the
one-open-attempt-per-address index on `send_attempt`, and the document-delivery
invariant that a revision becomes `sent` with exactly one `sent_attempt_id`
and is never sent again (§1.2).

`prior_contact` rows are never deleted and never expire. The 8,580 Wave 1A
historical addresses load as `prior_contact` / `marketing`; Wave 1A blocks are
classified by their recorded V1 reason per this table ([`DATA.md`](DATA.md)
§7).

## 2. The send predicate

`outbound.dispatch_allowed(attempt_or_recipient)` is one SQL function — a
read-only, `SECURITY INVOKER` predicate that grants no privilege of its own
([`ARCHITECTURE.md`](ARCHITECTURE.md) §6.2). It is
**purpose-scoped**: it takes `purpose ∈ {marketing, transactional}` and is true
only when **every clause applicable to that purpose** holds.

| # | Clause | Applies to |
|---|---|---|
| 1 | `send_control` has the flag for this purpose set (`marketing_enabled` or `transactional_enabled`) | both |
| 2 | The campaign is `active` and approved, is not `paused`, and no active campaign block (§W13) covers it | marketing only |
| 3 | The mailbox is the production sender and is authorized | both |
| 4 | No **applicable** `block` — `purpose = all`, or equal to the attempt's purpose — exists on the address **or** its domain | both |
| 5 | No `prior_contact` exists, **or** the recipient carries an approved recontact override | marketing only |
| 6 | No `cooldown` with `until_at > now()` exists | marketing only |
| 7 | Campaign policy admits the recipient (supplier policy, channel policy) | marketing only |

Clauses 5, 6 and 7 do not apply to a transactional send: a quotation the
customer asked for is not cold outreach (W5). **A `purpose = all` block
always applies, to every purpose**; a `marketing` block applies to marketing
attempts and is ignored by transactional ones (§1.6).
"The complete applicable predicate" below means every clause in this table
whose "applies to" column covers the attempt's purpose — never a subset of it.

**Three enforcement points, one predicate:**

**Clauses 4-6 as built (2026-09-27).** `outbound.marketing_contact_refusals(campaign_recipient_id)`
is a read-only `SECURITY INVOKER` function returning the refusals of clauses 4 (applicable address
block, split into `unsubscribe` and `block`, plus `unsubscribe_pending_review` for a «BAJA» held for
review on that exact address (§W10), and a block on the domain or a parent domain), 5
(`prior_contact` without the recipient's W12 override) and 6 (active `cooldown`), plus
`not_snapshotted` / `recipient_unknown`, against the live controls. An empty array means those
clauses hold; it is not `dispatch_allowed`, which still needs clauses 1-3 and 7.

**Clause 2's hold half as built (2026-09-27).** `outbound.campaign_hold_refusals(campaign_id)` returns
`all_campaigns_blocked`, `campaign_blocked` (an active `outbound.campaign_block`) and `campaign_paused`,
and `outbound.marketing_contact_refusals` appends them, so the one send-time contract refuses every
recipient of a held campaign. The database also enforces them by trigger (§W13): whatever code a
future send path is, it cannot reserve, create or dispatch a marketing attempt for a held campaign.

The two SQL steps are `SECURITY DEFINER` functions on the closed list in
[`ARCHITECTURE.md`](ARCHITECTURE.md) §6.2: `EXECUTE` belongs to
`origenlab_worker` alone and is the primary authorization boundary, the worker
holds no direct DML on `outbound.send_attempt`, and each function asserts that
`session_user` is `origenlab_worker` — not `current_user`, which inside a
definer call is the owner `origenlab_owner` — and validates its arguments
before it writes.

| # | Where | What it does |
|---|---|---|
| 1 | `reserve_attempts` (SQL, privileged) | evaluates the predicate over `snapshotted` recipients under `FOR UPDATE SKIP LOCKED`; creates `reserved` attempts |
| 2 | `begin_dispatch(attempt_id)` (SQL, privileged) | re-evaluates the **complete applicable** predicate and, in the same transaction, sets `dispatching`, `dispatch_started_at`, a lease, and a minted RFC 822 id. Failure sets `skipped` and releases the recipient |
| 3 | `send_one(attempt_id)` (worker) | the only code holding a Gmail client. It **re-evaluates the complete applicable predicate** — kill switch, campaign state, mailbox authorization, block, prior-contact override, cooldown and policy — immediately before calling the provider, and refuses unless the row it just moved to `dispatching` is younger than 5 seconds **(impl)** |

The Gmail client class cannot be constructed without a `dispatching` attempt
id. **There is one sender path. No break-glass bypass, no direct-send script
and no second sender enters V2.**

### 2.1 Dispatch linearization — the honest limit

The linearization point is **the moment the Gmail API request begins**.

- A block, an unsubscribe or a kill-switch flip committed **before** that
  moment is caught by enforcement point 3 and the message is never sent.
- A block committed **after** that moment cannot recall the in-progress
  message. It applies to every later attempt.
- The window between the final check and the provider call is small but
  **non-zero**. It cannot be closed by any database mechanism, because the
  provider call is outside the transaction.

**Do not claim a zero-race guarantee.** The guarantee is: at most one in-flight
message per address at any time (the partial unique index over
`reserved`/`dispatching`/`ambiguous`), a complete predicate re-check
immediately before the call, and a recorded outcome for every attempt.

### 2.2 Budget accounting

Campaign budget counts **every attempt that reserves capacity or might have
reached Gmail**: `reserved`, `dispatching`, `accepted`, `ambiguous`. Capacity
is released only by `skipped`, `rejected` and `not_dispatched`.
`reserve_attempts` takes `SELECT … FROM outbound.campaign WHERE id = $1 FOR
UPDATE`, so concurrent workers serialize on the campaign row and
`n = LEAST(requested, max_sends − consumed)`.

## 3. Workflows

### W1 — Evidence → promotion

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | worker · ingest | source reachable | `evidence.source_record` inserted (`dedupe_key` unique) | source record | duplicate key → no-op |
| 2 | worker · extract | source record present | `evidence.assertion` rows, unresolved | assertions | unparseable → record quarantined |
| 3 | operator · `promote_assertion` | assertion unresolved; exactly one candidate subject **or** an explicit subject supplied | canonical `crm` row created or linked; assertion resolved | domain event; `origin_source_record_id` on the new row | more than one candidate and none supplied → refused, ambiguity recorded, **nothing created** |
| 4 | operator · `quarantine_source_record` | contradiction or unresolvable subject | record flagged | domain event | — |

Nothing here runs on a timer. A pending assertion is never counted or sent to.

### W2 — Prospect → lead → qualified opportunity

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | operator · `set_relationship` | organization exists | `organization_relationship(prospect)` opened | event | overlapping same role → refused |
| 2 | operator · `create_opportunity` | an organization **or** ≥1 participant supplied; participant consistency ([`DOMAIN.md`](DOMAIN.md) §3.3) | opportunity at `stage = lead` with its first participants, in one transaction | event | neither organization nor participant, or an inconsistent participant → refused with the failing rule |
| 3 | operator · `add_participant(role, person and/or contact point, is_primary)` | consistency; no overlap for the same subject and role; at most one current primary per role | participant row inserted | event | violation → refused with the failing rule |
| 4 | operator · `link_participant_person` | the row has no `person_id`; `contact_point.person_id` is NULL or equals the supplied person | `person_id` set on the **same** row | event | mismatch → refused |
| 5 | operator · `set_primary_participant` / `end_participant` | row current | primary flag re-pointed within the role / `valid_to` closed | event | ending the last current participant of an opportunity with no organization → refused |
| 6 | operator · `set_organization` | no quote exists; consistency with every current participant's contact point | `organization_id` set | event | quote exists or inconsistent → refused |
| 7 | operator · `add_address` / `supersede_address` | organization exists; required structured fields present ([`DOMAIN.md`](DOMAIN.md) §2.8) | address row inserted; on supersession the predecessor's `valid_to` closed and `superseded_by_address_id` set | event | duplicate current address → refused |
| 8 | operator · `advance_stage(qualifying)` | transition allowed | stage changed | event | — |
| 9 | operator · `advance_stage(qualified)` | **`organization_id` is set** | stage changed | event | no organization → refused |
| 10 | operator · `advance_stage(abandoned\|lost)` | non-terminal | `closed_at` set | event | — |

An opportunity may live at `lead` with participants only — even a single
unresolved contact point. It may not reach `qualified`, and no quote may
exist, without an organization. Participants are the only record of who is
involved; the opportunity row names no person and no channel.

#### W2a — «Prospectos»: a machine-found prospect → the CRM (2026-10-23)

A prospect the machine found (a grant winner, a lab) is evidence of kind `prospect_finding`
([`DOMAIN.md`](DOMAIN.md) §5, §7.13), written only by the worker. Whether it is new is read at
request time: **blocked** (a `block` contact control on the address or its domain — never listed,
only counted), **known** (a CRM contact point, mail we exchanged, or a `prior_contact` control) or
**new**. A known institution does not make a person known.

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 0 | worker · `prospect-search` (daily Procrastinate task) | ANID CSV downloaded or already cached; `QUEUE_TARGET` unreviewed prospects < threshold; enabled flag `enable_prospect_daily_search` set | downloads ANID CSV, scores each institution with Claude fit scoring (`FIT_THRESHOLD` = 30), enriches top candidates via Europe PMC, writes one `evidence.prospect_search_run` row and the shortlisted findings via `prospects-load`; run capped at `MODEL_SPEND_DAILY_LIMIT_USD` | `evidence.prospect_search_run` (status, counts, error) | CSV unavailable → error logged, run aborted; Claude quota → capped gracefully; already enough unreviewed → skipped with `reason: queue_full` |
| 1 | worker · `prospects-load` | an email only with the page or paper that published it; LinkedIn links only on linkedin.com | `source_record(prospect_finding)` + `contact_address` / `organization_name` / `affiliation` assertions, `pending` | the record | a refused line is reported, never written; a rerun writes nothing |
| 2 | operator · `review-prospect(mas_tarde\|descartar\|reabrir)` | `mas_tarde` needs a date after today (Santiago); `descartar` a reason; `reabrir` a discarded or postponed finding | a `crm.prospect_review` row (the latest is current) | event `source_record.prospect_reviewed` | refused with the failing rule |
| 2b | operator · `edit-prospect` | not contacted; something differs from the card; a new email names where it was found (`email_source_note` or `_url`) | a `crm.prospect_edit` row with only the changed fields; the card and the classification read it at once | event `source_record.prospect_edited` (field names only) | refused with the failing rule (`invalid_field`, `email_source_required`, `no_changes`, `prospect_already_contacted`) |
| 2c | operator · `prepare-prospect-email` | finding has an email, is not blocked (Bajas) and has no draft yet (`again: true` makes another); `Idempotency-Key` required | runs «Contactar» first when the finding is still pending (one transaction, committed before Gmail); builds the message (text + HTML + catalogue PDF) with contacto@'s Gmail send-as signature (cached 10 min; plain fallback block); creates a Gmail **draft** (never sends) and labels it «Claude» + «Prospecto» (best-effort, `gmail.modify`) | event `source_record.prospect_email_drafted` `{draft_id, message_id, labels_applied, signature, subject}` | refused: `prospect_no_email`, `prospect_blocked`, `prospect_email_already_drafted` (409), `prospect_contact_first` (409, two institutions match), `gmail_not_configured` (503); a Gmail error answers 502 and fails the receipt |
| 3 | operator · `contact-prospect` | not blocked at the moment of the click; not already contacted | institution linked (one match or the one chosen) or registered with `prospect`; a linked one gains `prospect` unless already `customer`/`prospect`; the email's owner linked or a new person created (claiming an ownerless contact point) and affiliated; assertions resolved; record `promoted`; a `contactar` verdict naming the data source | events of each CRM write + `source_record.prospect_reviewed` | two or more institutions and none chosen → `organization_ambiguous` with the candidates, nothing written |

Contacting does not open an opportunity; one opens on a reply, through W2.

#### W2b — the commercial case, as six commands (2026-09-22)

The commercial-case tables ([`DOMAIN.md`](DOMAIN.md) §3.6) and their commands
both exist as of 2026-09-22. The steps above describe the participant-centred
path, which has no command boundary; the path below does, and it is the one a
case actually takes. `crm.person` is empty and no operator command creates a
participant, so steps 3–5 above remain unimplemented for the operator UI.

**Request cases opened by mail rules (R7, R11)** gain a `quote_recipient`
participant for the sender/customer email as part of the same transaction
(2026-10-22): the contact point is resolved or created, and the participant
row is inserted. This is the sole entry point that creates participants today;
`client_open_cases` uses it to find the request case when the operator later
opens «+ Nueva» for the same address, preventing duplicate cases.

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | operator · `open_commercial_case` | an `evidence.source_record` that exists and is not quarantined | `crm.opportunity` at `stage = lead`, `organization_id` NULL, **and** its `origin` evidence link, in one transaction | `opportunity.created`, `case_evidence.linked` | no such record → 404; quarantined → 409 |
| 1′ | operator · `create-quote` with a client (§W3-Cotizador; no command of its own) | the client has no open case, or the operator asked for a new one | `crm.opportunity` at `stage = lead` with **no** origin document — the quote created in the same transaction is its reason — and, when the client is an institution, its `requesting_institution` through step 3's path | `opportunity.created` (`origin_source_record_id` null) + step 3's events | a supplier/manufacturer client → `supplier_exception_required` |
| 2 | operator · `link_case_evidence` | exactly one typed subject, which must already exist; the case is open | `crm.opportunity_evidence` row | `case_evidence.linked` | the same `(case, subject, relation)` twice → `evidence_already_linked`; a subject that does not exist → 404 |
| 3 | operator · `add_case_organization` | the case and the institution at the versions shown (`organization_id` + `organization_version`), or `new_organization: {name, kind?, domain?}` instead — the one active institution of exactly that name, else the one its domain names, else registered as `register-organization` registers one (`confirmed`, classification `customer`, the domain unless free mail); the part is not already current | `crm.opportunity_organization` row, `confirmed` with the operator named; for `requesting_institution`, `crm.opportunity.organization_id` in the same transaction; a new institution's rows first | `case_organization.added` (+ `opportunity.organization_set`; a new one: `organization.created`, `relationship.changed`, `organization.domain_added`) | a second requester → `case_already_has_a_requesting_institution`; a registered supplier/manufacturer as requester without a motive → `supplier_exception_required` (a supplier found by name too); a motive nobody needed → `supplier_exception_is_not_needed`; a name several share → 409 `organization_name_ambiguous` with `details.candidates`; Labdelivery or an OrigenLab domain → 422 |
| 4 | operator · `set_case_organization_role` | the row is current and belongs to this case | a `machine_proposed` row is confirmed in place; **or** the current row is closed (`valid_to`) and a new part is opened, both in one transaction | `case_organization.role_confirmed`, or `case_organization.ended` + `case_organization.added` | already confirmed in that part → `case_organization_role_unchanged`; taking the requester away from a case at `qualified` or later → refused |
| 5 | operator · `record_case_interest` | ≥1 of product, manufacturer, model text; product and manufacturer agree; quantity > 0 | `crm.opportunity_interest` row, `confirmed` | `case_interest.added` | a manufacturer the catalogue contradicts → refused; a price field → 422 (the request forbids unknown fields) |
| 6 | operator · `advance_case_stage` | the transition is in §1.1; from `qualified` on, a human-confirmed requesting institution exists; `lost`/`abandoned` carry a motive | `stage`, `closed_at`, `close_reason`, `version + 1` | `opportunity.staged` (+ `opportunity.closed`) | `stage_transition_not_allowed`, `stage_requires_a_confirmed_requesting_institution`, `closing_a_case_needs_a_motive`, `won_requires_a_quote`, `case_is_closed` |
| 7 | operator · `record_case_won` | the case is at `negotiating`; the named revision (`quote_id` + `revision_no`) is on this case, `sent` and not superseded | `stage = won`, `won_quote_id`, `won_revision_no`, `closed_at`, `version + 1` | `opportunity.staged` + `opportunity.closed` | `case_not_negotiating`, `quote_revision_not_on_case` (404), `quote_revision_not_current`, `case_version_conflict`, `case_is_closed` |
| 8 | operator · `resolve_current_revision` | the case is open; the quote is on it; the named revision is `sent` and not superseded; the quote has another current revision, each `sent`/`approved` and (if V2-authored) numbered below the chosen one | every other current revision of the quote gains `superseded_by_revision_no` = the chosen one and `superseded_at`; nothing is voided; case `version + 1` | `quote_revision.superseded` per revision | `quote_not_on_case` / `quote_revision_not_on_case` (404), `quote_revision_not_current`, `nothing_to_resolve`, `revision_cannot_be_superseded`, `case_version_conflict`, `case_is_closed` |
| 9 | operator · `record_case_quotation` | the case is open, at `quoting`/`negotiating`, with a requesting institution; the Gmail message is linked to the case, carries the document and records `sent_at`; the number is not a quote on another case; with `supersedes_revision_no`, that revision of the same number is on this case | through the shared writer (`case_quotation.py`): the `printed_historical` `crm.quote` if new, one `sent` `historical_import` revision; the replaced revision superseded; case `version + 1` | `quote.created`, `quote_revision.historical_recorded` (+ `quote_revision.superseded`) | `message_not_on_case` (404), `not_a_gmail_message`, `source_record_does_not_carry_document`, `message_has_no_sent_at`, `number_on_other_opportunity`, `number_is_a_minted_quote`, `document_already_recorded`, `case_not_quoting`, `case_version_conflict` |
| 10 | admin · `undo_case_win` | the case is `won` and has no `crm.invoice`; reason required | stage back to the win's `from_stage`; `closed_at`, `won_quote_id`, `won_revision_no` cleared | `opportunity.stage_corrected` (`undo_win`) | 409 `case_not_won`, 409 `case_has_invoice`, 403 for a non-admin |

Every command carries the case it is about, the `version` of it the operator
was shown, a non-blank reason and an `Idempotency-Key`; the operator comes from
the verified identity and never from the body. Each runs in **one transaction**
with its receipt and its events, so a refusal anywhere leaves the database
byte-identical and the key free. None of them touches `outbound.*`, creates a
person, opens an `organization_relationship`, or confers any marketing
permission (§3.6.4) — a database-backed test counts thirteen such tables before
and after every command in the vocabulary.

**Nothing has been decided through them.** `apps/dashboard-proxy` allows no
POST under `/v2`, every button in the operator workspace is `disabled`, and the
three tables are empty.

### W3 — Opportunity → quotation → approval → send → outcome

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | operator · `create-quote` | the case exists and is open — or a client is named and the case is found from it (the client's one open case; the one chosen among several; or a new `lead` case for it) | `crm.quote` with a minted unique number, and revision 1 as an empty authored `draft`; from a client, also the new case, institution or recipient participant it needed | events | closed case or numbering not configured → refused; several open cases and none chosen → `case_choice_needed` with the candidates; a supplier → refused |
| 2 | operator · `create-quote-revision` | no open draft on the quote; an approved or sent authored revision to copy | the next revision as a `draft`: conditions, pricing choices, recipient and lines copied from the newest issued revision | event | an open draft → `draft_open` |
| 3 | operator · `save-quote-draft` | revision `draft`, at the version shown | the whole draft replaced — lines, printed conditions, recipient — and priced by the engine on the server | event | not a draft → refused; a line change on an issued revision → the trigger rejects it |
| 4 | operator · `approve-quote-revision` | `draft` (an authored revision has no `in_review` step); the stored lines reprice to their stored prices; the case has an institution; the recipient is still a current participant; no placeholder left | `approved`; totals, validity **and the party snapshot** frozen (W3b); the previous approved/sent revision gains `superseded_by_revision_no` | events | every reason joined in one refusal (W3-Cotizador) |
| 5 | worker · `render_pdf` | `approved` | `pdf_sha256` written through `crm.record_quote_pdf`, which can write no other column; the PDF renders from the snapshot only | Storage object + hash | render failure → retry; status unchanged |
| 6 | operator · `send_quote` | `approved`; `pdf_sha256` present; `transactional_enabled`; no `purpose = all` block on the snapshot's recipient address or its domain | transactional send (W5) to the snapshot's recipient; on acceptance `sent` with `sent_attempt_id` | attempt row, event | any precondition false → refused |
| 6' | operator · `link_sent_message` | `approved`; a Gmail message whose attachment hash equals `pdf_sha256` | `sent` with `sent_message_id` | event | hash mismatch → refused |
| 7 | operator · `close_opportunity(won, quote, revision_no)` | revision `sent`; opportunity `negotiating` | opportunity `won`; `closed_at` set | event | quote not sent → refused |

Steps 1–4 are built: their exact preconditions, refusals and events are in
W3-Cotizador below. Steps 5–7 are not built yet.

**The final sent PDF, its SHA-256 and its sending evidence are immutable.**
Google Drive remains a working workspace for drafting; **it is never the
authority for content already sent**. A later revision never rewrites an
earlier one.

#### W3a — Quotation arithmetic

- **Customer-facing currency lives on the revision**: `quote_currency`,
  `price_decimals` (0 for CLP, 2 for USD/EUR), `tax_rate` (IVA, default 0.19; 0 when the draft is saved «Sin IVA», `without_iva`, and the IVA parameter again when unticked),
  `rounding_rule = half_up`, and stored `subtotal`, `discount_total`,
  `tax_base`, `tax_total`, `grand_total`, `totals_computed_at`.
- **Commercial terms live on the revision too**: `payment_terms`,
  `valid_until`, `delivery_terms` (Incoterm or plain text), `tax_note` — all
  frozen with the party snapshot (W3b).
- **Every cost-bearing line carries its own supplier cost currency and FX
  snapshot**: `cost_currency`, `unit_cost`, `fx_rate` (cost → quote currency,
  1 when equal), `fx_as_of`, `fx_source ∈ {bcentral, supplier_quote, manual}`.
- `line_kind ∈ {item, logistics, fee, discount}`. **Margin and markup are
  distinct**: `margin_mode ∈ {margin, markup, none}` with `margin_pct`.
- **All arithmetic is `numeric` with documented rounding. Binary floating
  point is never used for money, FX or totals.**

```text
unit_cost_qc        = round(unit_cost × fx_rate)   [to the peso, BEFORE expenses are added]
allocated_cost_qc   = Σ logistics lines allocated to this item
landed_unit_cost_qc = unit_cost_qc + allocated_cost_qc / qty
unit_price_qc       = round(landed / (1 − margin_pct))   [margin]
                    = round(landed × (1 + markup_pct))   [markup]
line_total_qc       = round(unit_price_qc × qty)
subtotal            = Σ line totals (discounts negative)
tax_total           = round(tax_base × tax_rate)
grand_total         = subtotal + tax_total
```

Allocated logistics lines price at 0; unallocated logistics, fees and
discounts price on their own.

- **A quote revision may have any number of principal items** — the `item`
  lines with `is_principal` carry the import expenses. Until 2026-10-21 a partial
  unique index allowed one; migration `20261021200000` dropped it so several
  marked equipment lines share the expenses (owner: four imported balances on one quote).
- **Logistics may be allocated only to an `item` line.**
  `allocated_to_line_no` must reference an `item` line in the same revision.
- **A principal item becomes mandatory only when a logistics line is allocated
  to it** — that is, when a logistics line relies on the default allocation
  target. Approval fails if such a line exists and no principal is set. A
  revision with no allocated logistics needs no principal.
- `approve-quote-revision` is a Python command (W3-Cotizador below). It re-prices the revision's
  stored lines and FX snapshots with the engine, stores every derived column, and refuses
  `draft_needs_saving` when the recomputed line prices differ from the stored ones.

**The Cotizador's rounding (built 2026-10-15).** The engine
(`apps/api/src/origenlab_api/quoting/engine.py`, the Plantilla Maestra in `Decimal`) rounds every CLP
amount to the peso, half away from zero (`ROUND_HALF_UP`), and in this order: the **unit cost in
CLP is rounded to the peso first** (`peso(unit_cost × fx_rate)`), and only then are expenses added;
each expense line is rounded to the peso in CLP; the **unit base** (`cost + allocated expenses ÷
qty`) is *not* rounded; the unit price (`peso(base × (1 + markup))`, or `peso(base ÷ (1 − margin))`
for margin mode, or the operator's typed price rounded) and the line total (`peso(qty × price)`)
are; IVA is `peso(net × rate)`. A margin of 100% or more and a quantity of zero are refused. Expenses
go to the revision's principal item (`principal` mode) or are spread by cost
(`proportional_cost`, floored to the peso with the remainder on the principal). Lines the operator
marks («Lleva gastos», the `manual` principal rule) share them the same way, by quantity × unit cost
in pesos among the marked lines only, the remainder on the costliest marked line (the principal);
one marked line takes them all, as before. A quote-level margin
is `(net − cost base) ÷ net` and is classified `loss`, `below_target`, `on_target`, `above_target`
or `no_cost` against `margin_target_min` / `margin_target_max`.

#### W3-Cotizador — Draft → approve, as built

An **authored** revision is written by five V2 commands (sales or admin operator, `Idempotency-Key`,
receipt, events; `docs/OPERATIONS.md` §14.8 activates them). There is no `in_review` step: an
authored draft is approved directly.

| Step | Command | What it does | Refused with |
|---|---|---|---|
| 1 | `create-quote` | locks the case, mints the number (DOMAIN §7.9), creates the quote and revision 1 as an empty `draft` (quote currency CLP, 0 decimals, IVA from `iva_rate`, the `quote_default_*` texts, the case's current primary participant as recipient — a `quote_recipient` by preference); events `quote.created`, `quote_revision.opened`. **From a client** (`client` instead of `opportunity_id`, below) it first finds or opens the case | `case_not_found`, `case_closed`, `quote_numbering_not_configured`, `quote_numbering_exhausted`; from a client also `case_choice_needed` (409, `details.candidates`), `case_not_of_client`, `supplier_exception_required`, `organization_name_ambiguous` (409, `details.candidates`), `client_changed_concurrently`, `organization_not_found`, `person_not_found`, `contact_point_not_found`, `archived_subject`, `contact_point_inactive`, `recipient_own_address`, `labdelivery_refused` |
| 2 | `save-quote-draft` (`expected_version`) | takes the **whole draft** (items, manual expenses, expense method, allocation mode, principal rule, FX overrides with a reason, printed terms, recipient), prices it with the engine on the server, **replaces all the revision's lines**, writes the printed and pricing columns, the totals and `version + 1`; event `quote_revision.draft_saved`. A recipient picked from the case's emails becomes a participant first (below): events `participant.added` and, for an address the CRM lacked, `contact_point.created` | `revision_not_found`, `stale_version`, `not_a_draft`, `case_closed` (only when a new recipient would be added), `recipient_not_on_case`, `recipient_unknown`, `recipient_own_address`, `contact_point_inactive`, `archived_subject`, `recipient_changed_concurrently`, `fx_unavailable`, `cost_observation_not_found`, `amount_too_large`, engine errors (`quantity_invalid`, `margin_pct_invalid`, …) as 422, `labdelivery_refused` |
| 3 | `approve-quote-revision` (`expected_version`) | prices the **stored** lines (below), runs the approval checks, records negotiated costs, freezes totals, validity and the party snapshot (W3b), supersedes the earlier issued revision; events `quote_revision.transitioned`, `quote_revision.superseded`, `product.cost_recorded` | the reasons below; `case_closed`, `draft_needs_saving` |
| 4 | `create-quote-revision` | copies the newest approved or sent authored revision — conditions, pricing choices, lines — into the next draft (revision 2 prints as `…A`); event `quote_revision.opened` | `draft_open`, `nothing_to_revise`, `quote_not_found`, `revision_letters_exhausted` |
| 5 | `void-quote-revision` (`expected_version`, reason) | `draft`, `in_review` or `approved` → `void`; event `quote_revision.transitioned` with the reason | `already_sent` («Ya se envió: crea una nueva revisión.»), `already_void`, `superseded`, `not_authored`, `stale_version` |

- **A quote can start from a client** (the Cotizador's «Nueva cotización», spec 2026-10-16 §3).
  `create-quote` takes `client` instead of `opportunity_id` — exactly one of `{organization_id}`,
  `{person_id}`, `{contact_point_id}`, `{email, name?}` or `{new_organization: {name, kind?, email?}}`
  (kind `company` by default, or `university`, `public_institution`, `hospital`, `laboratory`,
  `other`) — with, optionally, `opportunity_id` (the case chosen; it must be one of the client's
  open cases, else `case_not_of_client`) or `new_case: true`. In one transaction: the client is
  resolved — an institution as the survivor of a merge; a person (the survivor of a merge, or the
  owner of an address) with their institution, the current affiliation first, else that of the
  address that stands for them (an active one, then one a quote may go to, then the oldest — the
  address the dialog shows, the workspace lists and approval prints); an address the CRM does not
  hold, the one institution whose domain is the address's (active, not merged, no supplier or
  manufacturer, never a free-mail domain; several or none → no institution); a new institution —
  the one active institution of exactly that name, else the one its email's domain names, else
  registered as `register-organization` registers one (`confirmed`, classification `customer`,
  the email's domain unless a free-mail one). Two or more active institutions of that name are
  refused 409 `organization_name_ambiguous` with `details.candidates: [{id, name}]`, never a third.
  A new institution whose `email` the CRM already holds as one of an open case's people (owner
  2026-11-22) is that address instead, its cases the address's own: one is used, several are
  `case_choice_needed`; the case keeps its institution (the address's own institution first), and
  the typed name is registered and given to the case only when the case names none. `new_case: true`
  skips this.
  `create-quote` registers an institution this way even with CRM authoring switched off, as
  «Crear solicitud» from a forwarded request does. An archived, Labdelivery, OrigenLab-own or
  supplier/manufacturer client is refused (`supplier_exception_required`: a quote for a supplier
  is created from its case, with the justified exception). Then the client's **open cases** —
  those whose requesting institution is the institution (or a twin merged into it), and those the
  person or the address is a current participant of (for a person, a participant naming them or
  only an address of theirs); the same rule `GET /v2/quotes/clients` shows them by: exactly one → the quote
  goes on it; several and none chosen → 409 `case_choice_needed`, nothing written (the receipt
  neither, so the same `Idempotency-Key` can carry the choice), with
  `details.candidates: [{id, title, stage, requested_at}]`; none, or `new_case` → a new case at
  `lead` with no origin document, titled «‹institución› — cotización» (the person's name or the
  address without one), owned by the operator, the institution named its `requesting_institution`
  (events `opportunity.created`, `case_organization.added`, `opportunity.organization_set`). A
  person or an address client becomes the quote's recipient exactly as a save's pick does (below).
  The response adds `opportunity_id`, `case_created`, `organization_id`, `organization_created`
  and `recipient_participant_id`. **Locks**, always in this order: the client's transaction
  advisory locks (a new institution's name → the address → the person → the institution) → the
  client's rows (the contact point `for update`, then its person `for share`, as `create-person`
  takes them) → the institution's row (a new case only; after the person, as
  `link-person-organization` takes them) → the case → the numbering lock, last (the recipient is
  made before it). Rows are read unlocked first to know which locks to take; when locking shows
  another owner or institution, the command is refused 409 `client_changed_concurrently` and
  writes nothing. **Two creates for one client at once** queue on the advisory locks: the second
  reads the cases after the first committed and quotes on the case it opened — two quotes, two
  numbers, one new case.
  **A person, a contact point or an address may name its institution** (`client.institution`:
  `{organization_id}` or `{new_organization: {name, kind?}}`), for a client the CRM knows none of;
  without it nothing changes. The institution is checked as any client institution (archived,
  Labdelivery, OrigenLab-own, supplier → refused) and a new one is found or registered by the rule
  above (same name, else registered as a `customer`; several of that name → 409
  `organization_name_ambiguous` with them). A client that already has an institution is refused
  409 `client_has_institution` unless it names that same one. The client's cases stay its own (the
  person's or the address's, not the institution's); a new case gets it as its
  `requesting_institution`; an existing case with no requesting institution gets it through
  `add_case_organization`'s own path (one that names one keeps it); a person gets a confirmed
  affiliation through `link-person-organization`'s handler (event `affiliation.opened`). **An
  address no person owns is not attributed** — no operator command gives a bare contact point an
  institution outside evidence review — so only its case is connected; a new institution takes the
  address's domain (not free mail, not already an institution's), so the next quote to that domain
  finds it. The response adds `institution_connected` and `affiliation_id`. The new institution's
  name lock is the first of the client's advisory locks; the affiliation comes after the case.
- **The recipient is picked from the case's people.** The workspace lists them in `case.contacts`:
  the case's current participants first, then — once each, newest email first — the sender of each
  inbound email and the recipients of each email OrigenLab sent, among the emails linked to the
  case, those its quote revisions were recorded from, and every email on their threads; and the
  customer of each forwarded request the case came from or holds. Only a live email (neither
  quarantined nor rejected) names anyone or brings its thread in; "newest" is the instant of its
  Date header, else of its capture. Never an OrigenLab address (`origenlab.cl` and its
  subdomains), nothing of Labdelivery (a Labdelivery-mailbox forward is skipped whole), no
  deactivated address. Each carries `participant_id`, `person_id`,
  `contact_point_id` (null when the CRM holds none), `name`, `email` and `source` (`participant`,
  `email_from`, `email_to`, `forwarded_request`). The save takes `recipient` — exactly one of
  `{participant_id}`, `{person_id}`, `{contact_point_id}` or `{email, name?}` (the older
  `recipient_participant_id` still works; a saved draft reads back as `recipient: {participant_id}`,
  so the editor can send it back unchanged). Every form is held to the same address rules on the
  address it would print (`recipient_own_address`, `labdelivery_refused`). A pick that is not a
  current participant becomes one in the save's transaction — refused `case_closed` on a closed
  case, before anything is written (the save locks the case `for share`, then the quote, then the
  revision, as approval does): role `quote_recipient`, `confirmed` by the operator, from today
  (Santiago), primary when the case has no primary recipient; the same person or the same address
  already on the case is reused, so saving again adds nothing. An address the CRM does not hold
  becomes an `unattributed` email contact point — picking it says nothing about who owns it. An
  address a person owns names that person too, unless the person is already a quote recipient of
  the case (then the address is a row of its own); when no person owns it, the name it was picked
  by is kept as the participant's `note`. Approval
  prints, as the recipient's name, the participant's person, else the address's person, else that
  picked name, else the address.
- **Commands use only stored exchange rates.** A command never fetches a rate: it takes the newest
  stored one within 7 days of the day (Santiago). Opening or previewing a draft — a read — is what
  fetches and stores the day's Banco Central rate, so the first save on a day with none stored is
  refused `fx_unavailable` until the draft was opened or previewed. The preview
  (`POST /v2/quotes/preview`) takes the same body as the save, writes nothing and needs no
  `Idempotency-Key`. A read never asks the provider while it holds a database connection: on a
  miss it closes its transaction, fetches, and reads once more.
- **One rate per currency per revision**, enforced by trigger (DOMAIN §7.9). An operator may
  replace the EUR or USD rate by typing a CLP rate **and a reason**; both are stored on the revision
  (`fx_override_reasons`).
- **Approval prices what was saved.** It recomputes from the revision's *stored* line FX snapshots
  and overrides, stored expense lines and principal — it looks nothing up again — so the frozen
  totals equal what the operator last saw. If a recomputation differs from the stored prices
  (the engine changed since the save) it is refused `draft_needs_saving`; to use today's rate the
  operator saves again. Lines are not rewritten at approval (their ids survive). The workspace
  (`GET /v2/quotes/{id}`) prices a draft live, at today's rate and parameters, so it also returns
  what approval would freeze — `saved` (the stored totals and each item line's stored
  `unit_price_qc` / `line_total_qc`) — and `needs_saving`, true when the live figures differ from
  the saved ones (a copied revision still carrying its source's rates, a newer rate stored).
- **Approval refuses, in Spanish, with every reason joined by « · »** (the first reason's code is
  the error code): `no_items` «Agrega al menos un producto.»; `unpriced_line` «La línea N no tiene
  precio (falta costo o precio).»; `principal_missing` «Hay gastos de importación pero ningún equipo
  principal; elige uno.» (any expense above zero, a manual one included); `fx_missing` «Falta el
  tipo de cambio de X.»; `no_institution` «La licitación no tiene institución compradora.» (tenders
  only: a quote for a persona natural — a particular with no institution — is approved with its
  recipient as the client, printing the name and RUT typed in «Datos del cliente», if any; such a
  case cannot pass «Calificada» — `opportunity_organization_required_from_qualified` — so it never
  reaches «Enviada»: the operator makes the person their own client record instead, «Es persona
  natural» on the quote or in «Nueva cotización» — an organization of kind `individual`, named after
  the person, found by name only and given no email domain, set as the requesting institution
  (owner, 2026-10-22));
  `no_recipient` «Elige a quién va dirigida.» (the recipient must still be a current participant of the case);
  `placeholder_left` «Completa «campo»: aún tiene un texto entre corchetes.» — checked on the
  printed conditions, the extra conditions and the line notes, **not** on product descriptions (a
  bracket in a model name is the product's).
- **Negotiated costs are recorded.** A unit cost the operator typed for a catalog product and a
  named supplier becomes a `negotiated` `catalog.supplier_product` observation (provenance «Cotización
  <label>»; event `product.cost_recorded`) and the line points at it. An identical observation
  (same supplier, product, currency, price) is reused, so a copied revision does not record the same
  cost twice. As `record-supplier-cost` would, the cost goes to the product the line's product
  survives as when it was merged since the save, and only to a live supplier: a supplier archived or
  merged since the save gets no observation, approval still succeeds, and its response lists each
  skipped line in `negotiated_costs_skipped` (`{line_no, reason}`, reason `supplier_archived` or
  `supplier_merged`).
- **Supersession.** Approving revision N sets `superseded_by_revision_no` on every earlier approved
  or sent revision of the quote that has none (event `quote_revision.superseded`). **Voiding an
  approved revision does not resurrect** the one it superseded: the operator opens a new revision.
  A superseded revision cannot be voided. An authored revision that is `sent` is never voided — a
  new revision answers it. A closed case gets no new quote and no approval, but may still open a
  revision (approval then refuses).
- **Costs are for sales and admin only.** A viewer gets `403 role_may_not_view_costs` on every
  `/v2/quotes/*` read and `403 role_may_not_decide` on the commands. Event payloads carry no cost,
  price or margin — only a saved draft's net total.

**The screen (built 2026-10-16).** The Cotizador page is `#/ventas/cotizaciones/<quoteId>` in the dashboard (a tab of
the module below; the older `#/crm/cotizador/<quoteId>` and `#/crm/cotizar/<quoteId>` redirect there); it
only calls the commands and reads above and owns no rule.

- **Entry points.** Hoy «Cotizar» (or «Continuar cotización» when a draft exists), the Solicitud card,
  and the case drawer («Nueva cotización», «Abrir borrador», «Abrir en Cotizador»; no «Nueva
  cotización» on a closed case, and never a second quote while a draft is open). A case whose latest
  revision is an authored draft stays «por cotizar». One click mints one quote, even when the
  network fails and the click is retried. The number box in Hoy reads `GET /v2/quotes/numbering`.
- **Editing.** Sections: Cliente (recipient picker over `case.contacts` — automatic senders such as
  no-reply, mailer-daemon, notification and `*.google.com` addresses are never offered — or any
  other address), Productos (catalog search, kit and mention chips, free lines with a typed cost,
  markup or typed price per line; each line is two tiers, the product on its own line and the
  numbers under it, so the table fits beside the rail), Gastos de importación (Perfil, DHL or Manual — switching away from Manual clears
  the manual expenses), Condiciones. The right rail shows the totals, the margin band, the
  exchange-rate override (with its reason), Avisos and the price history.
- **Autosave and preview.** An edit refreshes the preview after 300 ms and saves after 1.2 s
  (`save-quote-draft` with the version it loaded). A draft the server could not price or save —
  incomplete, a refused quantity — is held back and shows its reason in Spanish; nothing is lost
  from the screen. Leaving the page saves what is pending and warns if it cannot.
- **Conflicts.** A `stale_version` refusal freezes the editor behind «Otra persona cambió este
  borrador», with «Ver cambios»; the screen never overwrites a newer save. A save refused with
  `not_a_draft` or `revision_not_found` (approved or voided in another tab) freezes it the same way,
  behind «Esta cotización cambió en otra pestaña (se aprobó o anuló)», with «Ver estado actual»; it
  is not retried.
- **Refusals.** The screen says every refusal it knows by its code, in Spanish (one helper,
  `quoteRefusalText`): the save line, «Para», Avisos, approve, void, revise and «Cotizar». The API's
  own text is shown only when it is already Spanish (approval's joined reasons, a missing rate's
  currency, the revision that replaced this one); an unknown code with an English text gets a plain
  Spanish fallback, never the English.
- **Approval.** «Aprobar» saves first when the draft needs saving (and retries once on
  `draft_needs_saving`), then approves; its reasons are listed under the header. «Anular» asks for a
  reason; voiding any revision saves the draft's pending edits first, and asks «Hay cambios sin
  guardar en el borrador. ¿Anular igual?» when they cannot be saved. The inputs are off while a
  command runs. An approved, sent or void revision opens read-only, with «Nueva revisión» on the newest
  issued one; older revisions show a summary only.
- **Vista cliente.** A toggle in the page header, on the draft and on an issued revision, that shows
  the quote as the client will read it: no costs, margins, Avisos, price history, approval's reasons
  or why an exchange rate was set by hand (those carry cost talk and other clients' prices).

**The module (built 2026-10-16).** «Cotizador» is a section of the left menu, between
Oportunidades and Organizaciones; viewers do not see it, and a viewer's deep link shows the no-access
state. It only calls the reads and commands above and owns no rule.

- **Tabs.** `#/ventas/cotizaciones` is the list («Todas»); `#/ventas/cotizaciones/<quoteId>` opens or activates
  that quote's tab. Up to eight quotes stay open at once, stored per operator on this computer
  (`localStorage` key `cotizador:tabs:<operator_id>`: the quote id, its number, the client label
  and the state — never a cost; the client label is the client's name, or its email address when
  that is all the CRM has, as the tab shows it). Each tab is the screen above with its own autosave; hidden
  tabs stay mounted, so switching keeps unsaved edits and timers, and «/» goes to the shown tab only.
  After a reload only the active tab loads; the others load the first time they are opened. Closing
  a tab (its ×, or Supr or ⌫ on the focused tab) saves it first and asks «No se pudo guardar.
  ¿Cerrar igual?» when it cannot; the focus moves to the tab now selected only when it was on the
  closed tab or its pane. Opening a ninth closes the oldest tab with nothing pending, or asks when
  every tab has something pending (and keeps the oldest when the operator moved on while asked). The same
  quote is never open twice. Hoy «Cotizar», the Solicitud card and the case drawer open quotes here.
  The tab strip ends with «+ Nueva»; «Preferencias» and «Rentabilidad» are the list's.
- **Lista «Todas».** `GET /v2/quotes` — Borradores (default), Aprobadas, Enviadas or Todas, a
  search over number, institution, case title and product descriptions (a quote's own lines, or
  those read from its PDF), newest first, «Cargar más» by cursor. One row per quote (its open draft,
  else its newest issued revision), with a counts line. Imported (historical) quotes show
  «importada» and open read-only; one without totals or lines of its own shows what its PDF said
  when it was read (`amount_source: "pdf_read"`: the first item descriptions, the neto as
  «neto leído del PDF» — the case panel's `quote_document` reading, `v2/quote_documents.py`), and
  «—» when its PDF was never read.
- **Nueva cotización.** A client search (`GET /v2/quotes/clients`: institutions — never suppliers
  or manufacturers, never by a removed domain — then people, with their open cases), or
  «+ Cliente nuevo «texto»» with a kind and an optional email. An address the CRM holds with no
  person and no institution is shown as, and quoted for, the one institution its domain names —
  the rule an address the CRM lacks follows (active, not merged, no supplier, never a free-mail
  domain), one SQL fragment the suggestions and `create-quote` share. Then the case: the client's
  open cases, preselected when there is one, or «Abrir una Solicitud nueva». «Crear y abrir» sends
  `create-quote` with `client` (above) and opens the new quote as a tab — from «Preferencias» too,
  which it leaves; `case_choice_needed` and `organization_name_ambiguous` show their candidates to
  choose from. When a «+ Cliente nuevo» turned out to be an institution the CRM had, a notice says
  «Se usó la institución existente «X»» (and «y su caso abierto» when its case was used).
- **Refusals.** Every command's refusal is read from the API's envelope — the command's own code
  in `error.details.code`, else the generic `error.code`, else an older `detail.code` — by one
  parser (`apps/dashboard/src/api/refusalEnvelope.ts`) shared by the Cotizador, the case commands,
  CRM authoring and marketing.
- **Preferencias** (`#/ventas/cotizaciones/preferencias`). The company's defaults, read from
  `GET /v2/catalog/parameters` and saved one field at a time with `set-cost-parameter` (a reason of at
  least 3 characters; the parameter's current row as `expected_current_id`, so a concurrent change is
  refused `parameter_changed` — «Otra persona lo cambió; recarga.»), each with its «Historial»:
  Recargos por defecto, Margen objetivo, Gastos de importación (perfil), Condiciones por defecto, and
  Numeración (`quote_number_seed`; admin only, read-only for sales). An unset field is empty, with
  the engine's fallback as its placeholder and «Sin definir: se usa …» under it. «Desviación de
  precio» is stored only: nothing warns on it yet. A quote can still be changed by
  hand; a change never reprices a saved draft. The rail's margin band reads the same values (the
  workspace's `params`).
- **Rentabilidad** (`#/ventas/cotizaciones/rentabilidad`, the list's button beside «Preferencias»;
  `GET /v2/quotes/economics?from=YYYY-MM&to=YYYY-MM`, this year by default; owner decisions
  2026-10-17). For every quote made in the Cotizador (`origin = authored`; imported quotes are left
  out — their import costs were never recorded), at its current revision as the list takes it, void
  excluded: the sale (neto), the product cost (Σ quantity × the line's cost in pesos), the quote's
  own **import costs** — its expense lines, Perfil, DHL calculado or Manual, split freight / customs
  agent / duties and customs / local transport / other — and the **gross margin** = sale − product
  cost − import costs, which is the engine's own margin whenever it allocates every expense.
  Company overhead is not included. All of it comes from the engine run on the revision's stored
  lines exactly as approval prices them (`inputs.engine_input_from_rows`; `v2/quotes/economics.py`),
  so an issued revision shows what approval froze and a draft its last save. A quote with a line
  that has no cost carries no margin (`cost_coverage` `partial` or `none`, with how many lines lack
  one). Approved and sent quotes are summed by month and for the period; drafts are listed, marked
  «Borrador», and not summed. The totals' margin $ and % are only over the quotes with full
  coverage, and the page says how much of the sale they are. A row opens its import-cost split
  and «Abrir cotización». Inside each quote the rail's card **«Economía de la cotización»** shows
  the same breakdown (`computed.economics` of the live preview for a draft, `current.economics` for
  an issued revision); it is internal and never in the PDF. Sales and admin only (a viewer gets
  403 `role_may_not_view_costs`).

<a id="m-wf-snapshot"></a>
#### W3b — Party snapshot

Every revision carries `party_snapshot jsonb` with `party_snapshot_version`:
**NULL while `draft` or `in_review`, written by `approve-quote-revision` in the same
transaction that freezes FX and totals, and immutable from then on.** The
trigger `crm.quote_revision_authored_frozen` (DOMAIN §7.9) freezes an approved,
sent or void authored revision: only `status` (approved → sent, approved | sent →
void), `pdf_sha256` (once), the sending evidence (once, on approved → sent),
supersession (once), `version` and `updated_at` may change. Every other column —
the snapshot, the totals, the printed and pricing columns — is rejected.
The written shape is version 1; a new key or a changed meaning is a new
`party_snapshot_version`.

| Key | Captured from | Content |
|---|---|---|
| `institution` | the case's organization (the survivor of a merge) and its first `rut` external identifier | `{id, name, rut}`; `rut` null when none |
| `recipient` | the revision's `recipient_participant_id`, a current participant of the case | `{participant_id, name, email}` — the participant's own email address, else the person's; the name of the participant's person, else of the address's person, else the name the address was picked by (W3-Cotizador), else the address |
| `terms` | the revision's own columns | `delivery_terms`, `payment_terms`, `warranty_terms_es`, `delivery_place_es`, `installation_terms_es`, `client_notes_es`, `validity_days`, `terms_extra` |
| `quote_number`, `revision_label` | the quote and the revision number | `00042-26`, then `00042A-26` for revision 2 |
| `approved_by`, `approved_at`, `valid_until` | the approving operator and the Santiago day | display name; ISO dates |

The snapshot carries **no cost, price or margin** (the PDF reads it); the currency and the
exchange rates live on the frozen revision and lines. This is the shape written; it replaces the
earlier proposed key set (`sold_to`, addresses, `signatory`, `currency`), which the Cotizador does
not write.

- **The PDF and every later read of an issued revision render from the
  snapshot only.** `recipient_participant_id` on the revision is a nullable
  typed FK kept as lineage: it answers "which row was used", never "what does
  the document say". `billing_address_id`, `delivery_address_id` and
  `signatory_participant_id` exist as the same kind of lineage FK, but the
  Cotizador does not write them yet: they stay NULL on an authored revision.
- **A superseded address or an ended participant changes nothing on an issued
  revision.** Correcting a party on a quotation is a new revision, which
  captures its own snapshot at its own approval.
- `send_quote` delivers to the snapshot's recipient address. Reaching another
  address with the same revision is a manual forward plus
  `link_sent_message`, or a new revision — never an edit.
- **The snapshot is a document value, not a relationship store.** It is never
  a join target, never queried for CRM facts, and carries no key outside the
  closed set. Relational questions go through the lineage FKs.
- **Adopted V1 revisions** carry a snapshot assembled only from the values V1
  stored, with absent values null — never back-filled from current V2 rows
  ([`MIGRATION.md`](MIGRATION.md) §5, slice 3).

### W4 — Campaign: draft → frozen audience → approval → sending → reply

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | operator · `create_campaign` | — | `draft` with budget and policy | event | — |
| 2 | operator · `freeze_audience` (`freeze-campaign-audience`) | `draft`; the preview fingerprint the operator confirmed still matches; every ambiguous identity has an operator decision with a note | recipients inserted `snapshotted` or `excluded` with every reason; campaign `audience_frozen`; content, criteria, policy version and audience fingerprint written once | recipient snapshot rows, `campaign.audience_frozen` | audience changed since the preview → refused; a frozen campaign is never re-frozen — a changed draft or audience is a new campaign |
| 3 | operator · recontact decision (W12), taken **inside step 2** (`recontact_decisions` on `freeze-campaign-audience`) | `draft`; the W12 switch on; `prior_contact` is the recipient's only reason | `recontact_review` and, on approval, the override triple written with the snapshot row | `campaign.override_granted` per approved recipient | W12 off, any other reason, or any state after `draft` → refused |
| — | operator · `set-campaign-planning`, at any point during steps 1–3 | `draft` or `audience_frozen`; sales/admin; `expected_planning_version` matches | `planned_for_date` / `planned_for_at` set, changed or cleared; nothing else — no status, recipient, attempt or job | `campaign.planning_set` / `campaign.planning_cleared` | sent, archived or cancelled campaign, past day, stale version → refused. **Planning schedules nothing**: no step reads it |
| 4 | operator · `dry_run` | `audience_frozen` | none — evaluates the predicate and renders | one report artifact in Storage, one event | — |
| 5 | approver · `approve_campaign` | a dry-run event exists | `approved`; override count and budget recorded | event | no dry run → refused |
| 6 | admin · `activate_campaign` | `approved`; `marketing_enabled` true | `active` | event | flag false → refused |
| 7 | worker · `reserve_attempts` | `active`; predicate true; budget available | recipients `reserved`, attempts `reserved` | attempt rows | predicate false → recipient `excluded` with reason |
| 8 | worker · `begin_dispatch` | attempt `reserved` | `dispatching`, lease, minted id | event | predicate false → `skipped`, recipient released |
| 9 | worker · `send_one` | attempt `dispatching`, < 5 s old, full predicate re-check | provider call | — | see W9 |
| 10 | worker · `finish_attempt(accepted)` | provider returned ids | `accepted`; `prior_contact` (`marketing`) upserted; `cooldown` (`marketing`) set to `accepted_at + recontact_interval_days`; recipient `sent` | attempt, contact controls, event | — |
| 11 | worker · Gmail sync | reply arrives | recipient `replied`; message stored; the reply attributed | `comms.message`, `outbound.campaign_reply` | — |
| 12 | operator · `link_activity` / `create_opportunity` | operator judgement | activity and/or opportunity created | event | — |

**A reply never creates or advances an opportunity on its own.** Step 12 is
always an operator decision.

**Step 2 as built (2026-09-27).** The snapshot is write-once. `frozen_inclusion`,
`frozen_reasons` and `frozen_notes` are the freeze decision; `state` and
`exclusion_reasons` start equal to them and are the live lifecycle columns steps 7–11
would move. At freeze, `prior_contact` is an exclusion reason unless a W12 approval taken on
the same screen lifts it (§W12),
an unreviewed supplier candidate is `manual_hold`, a second address of a person already in
the audience is `already_in_audience`, and a destination that cannot satisfy the address
shape is counted, never stored. A destination with no CRM contact point, linked to more
than one institution, or whose contact point names another institution is frozen only
after an operator decides include or exclude with a note (`identity_review`; exclude is
`manual_hold`). Relevance is recorded apart — `evidenced` with each basis, source and date,
or `sin_informacion` — and never decides eligibility. Steps 3–12 remain unbuilt, and
sending stays blocked: «BAJA» replies are recorded only when an operator applies a fetched batch
(§W10), Gmail replies are not synchronized automatically, and any future send must call
`outbound.marketing_contact_refusals`, which a frozen snapshot never overrides. Step 3 is built
as part of step 2 (§W12). **Every step from 2 on is refused while a campaign block covers the
campaign** (§W13): the freeze preview lists `campaign_held` first, the freeze command refuses it,
and the database refuses the freeze write, a dry-run or approval event, activation, reservation and
dispatch on its own.

**An accepted send records prior contact permanently and additionally creates
a dated cooldown.** The cooldown expires; the prior-contact fact does not.

### W5 — Transactional quote email

The same functions with `purpose = transactional` — set by `send_quote`, the
one eligible transactional workflow (§1.6), never chosen by an operator — a
mandatory `quote_revision` reference to an `approved` revision,
`send_control.transactional_enabled`, **no campaign and no budget**, and
**applicable-`block` checks only**: a `purpose = all` block stops the send; a
`marketing` block (an unsubscribe), `prior_contact` and `cooldown` are
`marketing` rows and do not apply to a quote the customer asked for. Duplicate
delivery is prevented by the command receipt, the one-open-attempt index and
the revision's unique `sent_attempt_id` — not by `prior_contact`. Acceptance
still writes a permanent `prior_contact` / `marketing` fact, so a quoted
address is never cold-contacted later without an override.

### W6 — Inbound Gmail reply

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | worker · sync | mailbox cursor valid | `comms.message` inserted on `(mailbox, provider_message_id)`; participants; attachments to Storage | message rows | duplicate → `DO NOTHING`; **no domain event** |
| 2 | worker · match | message is a reply to a minted id in the sender mailbox | `send_attempt` / recipient linked; one `outbound.campaign_reply` row per message carrying the classifier's **proposed** class | event, `outbound.campaign_reply` | inbound message carrying a minted id but not outbound in the sender mailbox → **flagged, never linked** |
| 3 | operator · `resolve_participant` | a `comms.message_participant` address not yet a contact point (not an opportunity participant) | contact point created and linked | event | ambiguous person → refused |
| 4 | operator · `link_activity` | message and CRM object chosen | `crm.activity` created | event | duplicate `(message, opportunity)` → refused |

A message nobody linked is evidence, not an activity
([`DATA.md`](DATA.md) §1.1).

**The classifier proposes; the operator records.** `outbound.campaign_reply` is
evidence-shaped exactly like `evidence.source_record`: the worker may insert a
`proposed_class`, and only an operator writes `operator_class` (which may overturn the
proposal entirely with `not_a_reply`). It is **never** the writer of
`campaign_recipient.state` — moving a recipient to `replied` is a command, not a side
effect of ingestion — and an ambiguous reply stays in the table with its proposal
unconfirmed rather than being resolved or dropped. The `unsubscribe_request` and
`complaint` classes are *proposals only*: the contact control they imply is written by
§W10 step 3 — for an unsubscribe, the «BAJA» reply command built there, which applies its own
grammar and never trusts a classifier's proposal.

### W7 — ChileCompra notice → review → opportunity

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | worker · fetch | notice reachable | `procurement.notice` upserted on `codigo_externo`; head history appended | notice row | — |
| 2 | worker · absent | notice gone from the source | `disappeared_at` set | — | never deleted |
| 3 | operator · review | notice in queue | — | — | — |
| 4 | operator · `promote_notice` | buyer resolved to an organization, or created by W1 | opportunity at `lead`, `external_identifier(chilecompra_buyer_code)` linked | event | buyer ambiguous → refused |

A promoted opportunity does **not** track later notice changes automatically;
the notice history is evidence an operator reads.

### W7a — Licitación abierta a mano → preparación de la oferta

Licitaciones fase 1 (live — [`STATUS.md`](STATUS.md) §2.7.139, §2.7.140). The operator finds the
tender in «En Mercado Público» — the worker's sweep keeps every open Mercado Público tender that
fits the catalog in `procurement.notice` (machine evidence, no case) — and «Preparar» opens it, or
opens one by code or link. A tender opened this way is **not** a W7 notice: it is a `crm.opportunity` with `kind = 'tender'`
and its own `tender_status`, kept out of every general sales read. Machine proposes; the operator
reviews and uploads the package to Mercado Público by hand — nothing is submitted for them.

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | operator · `open-tender-case` | a code or portal link; ticket on the API, or a typed buyer | tender case at `preparando`; `procurement.notice` inserted; buyer organization created `machine_proposed` (§6.6) when unknown | events; no organization is confirmed | no ticket and no buyer → 422 `buyer_required` |
| 2 | operator · `save-bidder-profile`, `add-bidder-document` | admin/sales | bidder data, versioned, append-only; standard documents (one retire, never edited) | `bidder.*` events | — |
| 3 | operator · `attach-tender-annexes`; «Quitar anexo» `remove-tender-annex` | bases uploaded (PDF, Word, Excel, or a zip unpacked into one `tender_annex` each); a removal needs a reason | annexes attached; a wrong one removed once (the row stays, `removed_at`) and no new preparation takes it | `opportunity.document_attached` / `opportunity.document_removed` | oversize / unreadable → refused; already removed → `document_already_removed` |
| 4 | operator · `prepare-tender-bid` (phase `read`) | annexes attached; month's model spend under the cap | `evidence.bid_preparation` queued; the worker reads the annexes: summary with citations, checklist, items | the preparation row | cap reached → refused; extraction gaps → «Falta» lines |
| 5 | operator · `create-tender-offer-quote` | a finished `read` | a Cotizador draft from the read's items (CN number, bidder header); the operator prices and **approves** it | quote events | `offer_quote_exists`, `no_items`, `too_many_items` |
| 6 | operator · `prepare-tender-bid` (phase `fill`) | the offer's revision is approved | the worker fills the forms (`[completar: …]` where the data is missing), writes the offer form, adds spec sheets and bidder documents, and builds one zip | outputs under `opportunities/<case>/bid/<prep>/` | unapproved offer → `offer_not_approved`; no fillable text → «Falta: convertir a Word (.docx)» |
| 7 | operator · `set-tender-status` | — | `preparando` / `postulada` / `perdida` (a reason is required); `adjudicada` is refused until phase 3 | `opportunity.tender_status_set` | `award_is_phase_3` |

No price leaves unseen: the `fill` phase runs only after the offer quote is approved. The printed
offer's per-line IVA is allocated so the lines add up to the quote's stored IVA. The worker never
writes a quote; the API builds the draft. Not in phase 1: fetching the bases through the API,
Compra Ágil, and award capture. Relevance is the catalog-family match of «En Mercado Público»
(§2.7.140), not a learned ranking.

### W8 — Supplier and product review

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | worker/loader · import | workbook or price source | `source_record` + `supplier_candidate` assertions, **pending** | evidence | — |
| 2 | operator · `promote_supplier` | one resolved organization; operator marks approved | `organization_relationship(supplier)` opened | event | ambiguous or unreviewed → refused |
| 3 | operator · `create_product` | manufacturer organization exists | `catalog.product` | event | duplicate `(manufacturer, model)` → refused |
| 4 | worker/operator · `record_price` | supplier and product exist | new `catalog.supplier_product` row | append-only row | never updates an existing row |

**Zero automatic promotion.** No supplier candidate becomes an organization
without an operator command.

#### W8a — Catalog commands (catalog 1a)

Every command is `POST /v2/commands/<name>` with an
`Idempotency-Key`; a change to an existing row carries `expected_version`; each writes exactly one
domain event. Roles: `admin` and `sales` write; `viewer` reads without costs.

| Command | Effect | Event |
|---|---|---|
| `create-product` | a manufacturer's model; refused if the normalised `model_key` already exists for that manufacturer | `product.created` |
| `update-product` | content, specs, physical data; `content_origin` becomes `operator` | `product.updated` |
| `confirm-product-content` | an operator confirms machine-proposed content | `product.content_confirmed` |
| `add-product-image` / `update-product-image` | upload (multipart, through FastAPI to the private bucket) / reorder, caption, hide | `product.image_added` / `product.image_updated` |
| `record-supplier-cost` | a new `catalog.supplier_product` observation; append-only | `product.cost_recorded` (no price in the payload) |
| `set-supplier-terms` | create or update one supplier's terms | `organization.supplier_terms_set` |
| `set-cost-parameter` | a new `catalog.cost_parameter` row; the event names the key, not the value | `cost_parameter.set` |
| `record-fx-rate` | a manual exchange rate with a reason | `fx_rate.recorded` |
| `review-document-line` | the one review of a disputed document line | `source_record.document_line_reviewed` |

**Enrichment: proposal, then confirmation.** The enrichment tool (OPERATIONS §14.4) proposes
Spanish content and manufacturer images for products whose content an operator has not
confirmed. Its writes are `content_origin = machine` and image `status = proposed`, with no
operator; nothing is shown as confirmed. An operator reviews each product and confirms it
(`confirm-product-content`) or edits it (`update-product`, which makes the content the
operator's). The tool never overwrites operator or confirmed content.

**History review of disputed lines.** The quote-history importer cross-checks each AI-extracted
line against the PDF's layout text. A line that disagrees is `disputed`; the importer writes
`disputed.csv` beside its plan for the owner. An operator resolves each through
`review-document-line`, supplying the corrected quantity and prices and a note; the line becomes
`reviewed`, once. Verified and single-source lines need no action.

Catalog 1a ships no price calculation; the quote arithmetic is §W3a.

### W9 — Ambiguous send resolution

| Outcome of `send_one` | Submission state | Recipient | Budget / lock |
|---|---|---|---|
| Provider returned ids | `accepted` | `sent` | held |
| Definitive provider rejection | `rejected` (closed `error_class`) | `failed`, or back to `snapshotted` if `error_class = transient` and the recipient has fewer than 2 attempts **(impl)** | released |
| Connection failure **proven** before any request bytes were written | `not_dispatched` | released | released |
| Timeout, reset after write, crash, or lease expiry while `dispatching` | **`ambiguous`** | `needs_review` | **held** — address lock and budget both stay |

**`ambiguous` is never retried automatically. No timer ever retries.**

1. The reconciler searches the sender mailbox for `rfc822msgid:<minted>`
   across all labels.
2. **Found** → `accepted` + `sent_copy_confirmed`, the message linked through
   the unique `message.send_attempt_id`, `prior_contact` — and, for a
   marketing attempt, `cooldown` — upserted if missing.
3. **Not found** → `search_evidence` (history id, searched-at, grace elapsed)
   is recorded on the row and it stays `ambiguous` with `needs_human = true`.
   **Absence from Gmail is evidence for a human, never an automatic
   transition.**
4. `resolve_ambiguous(attempt, verdict ∈ {accepted, not_dispatched}, reason)`
   is an operator command and requires the recorded evidence. FastAPI
   authorizes the operator; the function itself is privileged, executable only
   by `origenlab_api`, and writes nothing but that attempt's resolution
   fields ([`ARCHITECTURE.md`](ARCHITECTURE.md) §6.2).
5. **A retry may be created only after an authorized resolution makes the
   original attempt `not_dispatched`**, or after another explicitly documented
   safe resolution that is compatible with the one-open-attempt invariant.
   `authorize_retry(attempt, reason)` then creates a **new** attempt with
   `retry_of_attempt_id` and `retry_reason`. The original row is never
   modified except in its resolution fields.

**[OPEN]** human deadline for an ambiguous attempt; recommended default is
7 days, with unresolved rows blocking campaign completion.

### W10 — Bounce, complaint, unsubscribe

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | worker · NDR match | an NDR arrives | matched by the minted id in the NDR headers or body, else by address plus time window | — | unmatched → review queue |
| 2 | worker · `record_delivery` | matched attempt is `accepted` | `delivery_state = bounced(hard\|soft)` or `complained`; **`submission_state` stays `accepted`** | event | — |
| 3 | worker · `add_contact_control` | hard bounce, invalid address, complaint, or unsubscribe | `contact_control(block, purpose=all)` with reason `bounce_hard` / `invalid_address` / `complaint`; `contact_control(block, purpose=marketing)` with reason `unsubscribe` (§1.6) | control row, event | — |
| 4 | — | — | recipient `bounced` / `unsubscribed`; **`prior_contact` remains** | — | — |
| 5 | admin · `revoke_block` / `add_contact_control(block, purpose)` | explicit reason; an operator block defaults to `purpose = all` and is `marketing` only for an unsubscribe request or an explicitly marketing-only exclusion (§1.6) | block removed / added | event | **campaigns can never override a block** |

An unsubscribe is a marketing refusal, so it is recorded with
`purpose = marketing` and leaves transactional quotations reachable; a bounce
or a complaint says the channel itself is bad, so it is `purpose = all`.

**Step 3 for an unsubscribe, as built (2026-09-27).** The mechanism is the one the campaign
footer offers: the recipient **replies «BAJA»**. A batch of replies the mail pipeline has already
fetched is previewed (`POST /v2/unsubscribe/preview`, a read) and then applied
(`POST /v2/commands/apply-unsubscribe-replies`, sales/admin, `Idempotency-Key`, the preview's
`input_sha256` and `plan_sha256` — a changed batch or outcome is refused — behind `ORIGENLAB_V2_UNSUBSCRIBE_APPLY_ENABLED`, default off). Nothing reads,
labels or answers a mailbox; synchronizing Gmail replies automatically is **not built**.

- **Grammar** (`baja-reply/2026-09-27.v2`, body only, never the subject): the reply's own text —
  cut before quoted history (`>`, «El … escribió:», «On … wrote:», «-----Mensaje original-----»,
  an Outlook rule or `De:`/`From:` header) or a `--` signature — trimmed, with zero-width
  characters removed, NFKC-normalized and case-folded, must be exactly `baja`, `baja.`, `remover`
  or `remover.`. `REMOVER` is the word the V1 templates asked for (v2 added it; v1 was `BAJA` only).
  Anything else (`BAJA!`, `REMOVER!`, «dar de baja», «favor remover mi correo», «BAJA por favor», a
  name or «Enviado desde mi iPhone» after it, an unrecognized attribution) is **not** an
  instruction and is left for a human; it writes nothing. The grammar version that accepted a
  reply is stored with its evidence, its request and its event.
- **Who** (sender policy `unsubscribe-sender/2026-09-27.v2`, also stored with each record): the
  sender must be exactly one well-formed address, not an OrigenLab mailbox (those are ignored).
  Then, in order: an address OrigenLab already knows (a contact control, a campaign recipient or a
  CRM email contact point) is suppressed; otherwise, when the reply's `In-Reply-To` names a
  recorded outbound `comms.message` whose to/cc/bcc recipients include exactly that normalized
  address, it is suppressed on that **outbound lineage**; otherwise — no lineage
  (`lineage_missing`) or a sender who was not that message's recipient (`recipient_mismatch`) —
  the «BAJA» is **held for review**. No person, contact point or organization is ever created by
  this workflow. Any malformed record refuses the whole batch.
- **What is written**, by `outbound.add_contact_control` ([`ARCHITECTURE.md`](ARCHITECTURE.md)
  §6.2) and nothing else, in one transaction: the reply as received (`evidence.source_record`,
  kind `gmail_message`, key `gmail_unsubscribe:<sha256 of the Message-ID>`, body and its hash);
  then either the `contact_control(block, purpose = marketing, reason = unsubscribe, source =
  unsubscribe_handler)`, an `evidence.assertion` (`unsubscribe_request`) resolving the message to
  that control and one `contact_control.added` event — or, held for review, the evidence with
  `review_status = pending`, an **unresolved** `unsubscribe_request` and one
  `assertion.unsubscribe_review_opened` event, and no control. The function re-proves the basis
  itself (the address is known; or the lineage and the recipient equality hold) and refuses a
  claimed basis it cannot prove. A later «BAJA» from an already suppressed address — or one
  already under another marketing block — adds its evidence, links it
  (`contact_control.evidence_linked`) and changes nothing else. The same message twice is one fact
  (a held one stays one review item).
- **Review**: `POST /v2/commands/resolve-unsubscribe-review` (sales/admin, same switch, a note)
  confirms one held request: the same function creates or links the permanent unsubscribe block and
  resolves the request to it, once; confirming again answers `already_resolved` and writes nothing.
  A request an admin dismissed can still be confirmed the same way (a mistaken dismissal is
  corrected toward suppression): the answer says `was: rejected`, the confirmation's event carries
  `overrides_dismissal`, and the dismissal's own event stays. Never the reverse.
- **Dismissal of a false positive**: `POST /v2/commands/dismiss-unsubscribe-review` (**admin
  only**, same switch, `Idempotency-Key`, the request id, its address, the `review_sha256` the
  suppressions read served, and a non-blank explanation) dismisses one **pending** hold. The same
  function sets the request `rejected` (decision time and admin recorded, every other field as
  received), marks its reply evidence `reviewed`, writes no control, and records one
  `assertion.unsubscribe_review_dismissed` event carrying the explanation. A confirmed request,
  a request already decided, another address's request or a stale `review_sha256` is refused;
  replaying the same key returns the stored answer. Only the dismissed hold stops refusing: a
  permanent unsubscribe for the same address, or another pending hold, still refuses. Nothing
  dismisses, weakens, updates or deletes a contact control.
- **Where**: the dashboard's Bajas page offers **Confirmar BAJA** (sales/admin) and **Descartar
  (falso positivo)** (admin) on each held review, only when the API mounts these commands; the
  proxy forwards exactly these POSTs under the marketing-command guard (allowed `Origin`, no
  cross-site fetch, JSON within 8 KB, `Idempotency-Key`). Applying reply batches and the preview
  stay API-only.
- **What the triage read** (2026-10-10, STATUS.md §2.7.86): an email the mail triage classed
  `unsubscribe` — a «REMOVER» subject, a «BAJA» first line with a signature after it — that the
  grammar refuses is listed on the same page as a *proposal* («Posibles BAJAS según la lectura
  del correo»), with a link to the email. **Confirmar BAJA** there
  (`POST /v2/commands/confirm-triage-unsubscribe`, sales/admin, the reading's id, its sender and
  a note) makes the same function write the same permanent suppression, after proving the
  reading is of an inbound captured email from that exact address (basis
  `triage_reading_confirmed`). Nothing is suppressed without that click; the reading never feeds
  the grammar, the sender policy or the rules.
- **Permanence**: an unsubscribe block, and any block a «BAJA» was linked to, is never updated
  or deleted, and its evidence is immutable (trigger `outbound.unsubscribe_permanent`) — the one
  change ever made to it is the review deciding a held request (confirmed, or dismissed and
  possibly confirmed later), inside that function. Step 5's
  `revoke_block` does not reach it; **re-subscribing does not exist**.
- **Enforcement**: the audience preview and the freeze exclude the address (`block` with the
  note `unsubscribed`, or `unsubscribe_pending_review` while held — the exact address only, never
  its domain); W12 cannot lift either. A snapshot is never permission:
  `outbound.marketing_contact_refusals(recipient)` evaluates §2 clauses 4-6 against today's
  controls and holds, so a recipient frozen before its «BAJA» is refused. It is the contract every
  future campaign send step must call. The one send path that exists — the admin-only test send
  «Enviar prueba» (`POST /v2/commands/send-campaign-test`, one campaign email to one address) —
  has no campaign recipient, so it checks the address refusals itself, live, before it records or
  sends anything: an address-scope `block` for purpose `all` or `marketing` (every unsubscribe is
  one) or an unresolved «BAJA» held for review refuses the test with 422
  `test_recipient_blocked`.

**[OPEN]** automatic Gmail reply synchronization, and a `List-Unsubscribe` header with a one-click
endpoint on FastAPI for when a send path exists.

### W11 — Tasks and follow-ups

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | operator · `create_task` | an opportunity exists | task with owner and due date | event | — |
| 2 | operator · `complete_task` | task open | `done`, `completed_at` set | event | — |
| 3 | operator · `cancel_task` | task open | cancelled with a reason | event | — |

`done ⇔ completed_at IS NOT NULL`. Tasks never change an opportunity stage — nor its version.
The three commands are `POST /v2/commands/{create,complete,cancel}-task` (`apps/api`
`v2/task_commands.py`); the task is decided against the task version the operator was shown.
The dashboard's «En pausa hasta…» is a task («Retomar: <motivo>») on an open case, and a case
whose earliest open task is due later reads as paused; nothing about a pause is stored elsewhere.

### W12 — Campaign-specific recontact approval

The **only** way to contact one of the permanent prior-contact addresses.

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | sales/admin operator · a recontact decision per recipient (`approve` or `keep_excluded`, mandatory note), taken on the freeze confirmation and sent with `freeze-campaign-audience` | campaign is **`draft`**; W12 switch on (`ORIGENLAB_V2_RECONTACT_REVIEW_ENABLED`); recomputed inside the freeze transaction: the recipient's **only** reason is `prior_contact` | the snapshot row is written with `recontact_review` (decision, note, operator, mode, W12 policy version, the prior-contact facts shown); on `approve`, `prior_contact` is lifted and `recontact_override_by`, `recontact_override_reason`, `recontact_override_at` are set together | `campaign.override_granted` per approved recipient; the W12 summary in `campaign.audience_frozen` | W12 off, a recipient with any other reason, a stale preview or any state after `draft` → refused, nothing written |
| 2 | — | — | the snapshot guard rejects **every later change** to `recontact_review` and the override triple: no grant, rewrite or withdrawal after the freeze | — | — |
| 3 | approver · `approve_campaign` | — | override count recorded in the approval event | event | — |

**Reviewable** means `prior_contact` is the destination's only reason. A reviewer is shown the
last contact date (the last accepted send; unknown for a historical V1 fact, never guessed),
the campaign or source, and the destination. **Without a valid decision `prior_contact` stays
an exclusion reason**, and an undecided prior contact never blocks the freeze. A **bulk**
decision is applied only to a selection the operator has reviewed, and is still persisted as
one decision per recipient (`mode = bulk`, the same note on each). An approved destination
whose identity is ambiguous still needs its identity decision.

The override lifts `prior_contact` **for that campaign only**. It **cannot** lift a `block`
(unsubscribe or suppression included), a domain block, a supplier or manufacturer exclusion,
a malformed or bounced destination, a second address of a person already in the audience, or
an active `cooldown` — those are never campaign-overridable, and the database refuses an
approval on a row carrying any of them. There is no override table; the columns on
`campaign_recipient` are the record, frozen with the snapshot under the policy version
`marketing-audience/2026-09-27.v2-w12` (decision rules `recontact-review/2026-09-27.v1`).

**One implementation.** `freeze-campaign-audience` (`apps/api`, `v2/audience_freeze.py`) is
the only code that decides W12 or writes the override triple. The pipeline's pure
`outbound_v2` package (audience preview and eligibility) had no caller and was deleted on
2026-11-22; its recontact override had been retired before that, because it also cleared
`prior_reply` and `cooldown`, which this section forbids. Shipped migration comments are not
rewritten; where they disagree, this section wins:

| Migration | Comment says | Current truth |
|---|---|---|
| `20260905230814_slice0_outbound_tables` | override-triple immutability "is a Slice 5 trigger" | enforced by the snapshot guard of `20260927200000_slice5_w12_recontact_review` (step 2 above) |
| `20260920190000_slice0_wave1b_…_archived_recontact_interval` | "`outbound_v2.eligibility` reads" `recontact_interval_days` | it never did, and the package is deleted. The cooldown the freeze enforces is an active `outbound.contact_control` row of kind `cooldown` (read by the API freeze, never lifted by W12); `recontact_interval_days` is only stored and selected with the campaign — no code derives a cooldown from it yet |
| `20260908120200_slice0_outbound_address_shape_…` | `ADDRESS_SHAPE_PATTERN` lives in `outbound_v2/eligibility.py`, kept identical by `tests/outbound_v2/test_address_shape.py` | both deleted with the package (2026-11-22); the database's address-shape check stands alone |

### W13 — Campaign safety block (pause)

An admin stops one campaign, or every campaign, and later — as a separate decision — lets it go
again. Built 2026-09-27 (`20260928100000_slice5_campaign_block`); the commands mount only with
`ORIGENLAB_V2_CAMPAIGN_BLOCKS_ENABLED` (default off). Enforcement and the read are not behind the
switch.

| Step | Actor · command | Preconditions | State change | Durable evidence | Failure |
|---|---|---|---|---|---|
| 1 | **admin** · `block-campaign` (`scope` = `campaign` with its id, or `all_campaigns`), mandatory reason, `Idempotency-Key` | active admin (the route refuses sales and viewers; `outbound.campaign_block_guard` refuses the row again unless the named operator is an active admin); `expected_block_version` equals the target's (blocks + lifts so far); no active block on the target | one active `outbound.campaign_block` row. **Nothing else**: no status, recipient, snapshot, attempt, contact control or send flag moves; nothing is enqueued or sent; Gmail is not touched | `campaign_block.placed` (scope, target, reason, from/to block version) | stale version → `stale_block_version`; already blocked → `already_blocked`; unknown campaign → 404; not an admin → 403 `role_may_not_block` — each with nothing written |
| 2 | — while active | — | the database refuses, by trigger (`outbound.campaign_hold_guard`): setting `audience_frozen_at` or moving to `audience_frozen`, `approved` or `active`, setting `approved_at`, recording `campaign.dry_run_recorded` / `campaign.approved` / `campaign.audience_frozen`, reserving a recipient, creating a marketing send attempt, moving one to `dispatching`. `outbound.marketing_contact_refusals` reports it. Drafting, planning, pausing and cancelling stay possible | — | the refused write, whatever issued it |
| 3 | **admin** · `unblock-campaign` (`block_id`, `expected_version` = 1), mandatory reason, `Idempotency-Key` | the block is active and at that version | `lifted_at` (the database clock), `lifted_by`, `lift_reason`, `version = 2`; the row is immutable from then on. Lifting **starts nothing** — it only stops refusing | `campaign_block.lifted` | lifted already → `block_already_lifted`; stale → `stale_version`; not an admin → 403 |

**Never silently expires.** The table has no expiry column; a block is lifted by step 3 or not at
all, and is never deleted (trigger). A placement is write-once. Only an operator lifts; a
migration may place a block (as the owner, `placed_by_kind = migrator`) but never lifts one.

**The September wave-2 incident hold is one.** The migration places an active `legacy_campaign`
block on V1 campaign `septiembre18-2026-wave2` (reference `incident_hold_september_2026`): the hold
of 2026-09-21, when 279 remaining candidates were contained in the V1 ledger by blocking recipients
one by one because no pause existed. It names the campaign by its V1 key, because no V2 campaign
row carries that key (the import loads V1 campaigns as `archived`), and it carries no address. It
has no `campaign_block.placed` event — a migration writes no audit row (the zero-business-row
foundation check) — so the row records its own provenance; lifting it is step 3 like any other,
with its event.

**Viewer** sees whether something is held, its scope and since when; **sales** also sees the
reason and who decided; only **admin** decides. The dashboard shows a banner for every
non-campaign hold (the September hold included) and a panel on each campaign; the proxy forwards
exactly `GET /v2/workspace/marketing/campaign-blocks` and the two POSTs.

**The V1 ledger.** `outbound_campaign.status` in the V1 SQLite ledger always carried `paused` and
nothing read it. `reserve_next_batch` and `send_campaign_batch` (`apps/email-pipeline`) now refuse
any campaign whose status is not `active` before reading a recipient, dry-run or live, and the
sender re-reads the status before every live Gmail call so a pause committed mid-batch stops the
batch. The September campaign is still `active` in that ledger, contained by its blocked
recipients: setting it to `paused` is a real-data write for the owner to authorize.

## 4. Cross-cutting failure behaviour

| Situation | Behaviour |
|---|---|
| Duplicate command (same operator, same idempotency key, same digest) | the original result is returned; nothing runs twice |
| Same key, different digest | `409`, nothing runs |
| Concurrent edit of the same aggregate | `expected_version` mismatch → `409`, nothing runs |
| Worker crash mid-transaction | the transaction rolls back; no partial state |
| Worker crash after the provider call began | the attempt becomes `ambiguous` (W9) — never silently retried |
| Kill switch flipped during a run | reservations stop immediately; in-flight attempts complete or become `ambiguous`; nothing new is dispatched |
| Campaign block placed during a run (§W13) | the next reservation, attempt creation or dispatch of that campaign is refused by the database; an attempt already `dispatching` still records its outcome (§2.1) |
