# OrigenLab V2 — domain model

**Purpose.** The exact vocabulary of the business and the exact shape of the
data that carries it.

**This document owns:** the glossary; organization, unit, domain, person,
affiliation and contact-point semantics; the prospect / lead / signal /
opportunity / quote distinctions; product, manufacturer and supplier
relationships; address and opportunity-participant semantics; the
**commercial case** and its three tables; identity, merge and
evidence-promotion principles; and the complete **36-table inventory**.

**It does not own:** authority and retention ([`DATA.md`](DATA.md)), state
machines and operator steps ([`WORKFLOWS.md`](WORKFLOWS.md)), schemas, roles
and infrastructure ([`ARCHITECTURE.md`](ARCHITECTURE.md)). Labels are defined
in [`README.md`](README.md).

Everything below is **[V2 DECISION]** unless marked otherwise. No table
described here exists yet — the whole model is **[PLANNED]** as an
implementation.

## 1. Glossary

| Term | Exact definition | Lives in |
|---|---|---|
| **Organization** | A legal or institutional actor, or a unit of one. A unit is an organization row with `parent_organization_id` set. | `crm.organization` |
| **Unit** | An organization that is part of another (a faculty, a laboratory, a purchasing department). Structurally identical to a root organization. | `crm.organization` |
| **Domain** | An internet domain observed on addresses, either exclusive to one organization or shared across its units. **Never an identity.** | `crm.organization_domain` |
| **Person** | A natural person. May have zero organizations and zero channels. | `crm.person` |
| **Affiliation** | The time-bound fact that a person works at, or acts for, an organization: role, unit label, validity, confirmation, provenance. | `crm.affiliation` |
| **Contact point** | One normalized reachable channel — an email address or a phone number. Optionally used by one person and/or operated by one organization. **Never an affiliation.** | `crm.contact_point` |
| **Address** | One structured postal location of one organization — a site, branch, billing or delivery place. Distinct from a contact point; structured fields, never formatted text, are canonical. | `crm.address` |
| **Relationship** | A time-bound role an organization plays for OrigenLab: customer, supplier, manufacturer, prospect, partner, competitor. Roles coexist. | `crm.organization_relationship` |
| **Prospect** | An organization holding an active `prospect` relationship. Not a lifecycle object and not a table. | relationship role |
| **Signal / evidence** | A pending assertion, a classified message, or a public notice. **Never truth.** | `evidence.*`, `comms.message`, `procurement.notice` |
| **Lead** | An opportunity in stage `lead`. Not a separate entity. | `crm.opportunity` |
| **Opportunity** / **caso comercial** | One pursuable sale, with an owner, a stage, a requesting institution and/or participants, and an outcome. **The only place `won` and `lost` exist.** "Caso comercial" is the operator-facing Spanish name for this same row — a label, never a second table (§3.6). | `crm.opportunity` |
| **Requesting institution** | The organization that wants to buy on one case — its customer. **Only an operator decides one**; nothing infers it from a message. | `crm.opportunity_organization` (`role = requesting_institution`) + `crm.opportunity.organization_id` |
| **Case organization role** | What one institution is **to one case** — requesting institution, end user, purchasing agent, funder, supplier, manufacturer, or merely mentioned. Distinct from the relationship it holds with OrigenLab over all time (§3.1). | `crm.opportunity_organization` |
| **Interest** | One thing the case is seeking — a catalogue product, a manufacturer's model named in the evidence, or a description. Never a commitment and never a price. | `crm.opportunity_interest` |
| **Case evidence link** | The recorded reason to believe something about a case: a source record, an assertion, a message or a notice, cited with what it supports — or what it contradicts. | `crm.opportunity_evidence` |
| **Participant** | One human role on one opportunity — end user, technical, purchasing, finance, approver, quotation recipient, signatory — held over time by a person and/or a contact point. | `crm.opportunity_participant` |
| **Quote** | A numbered offer attached to exactly one opportunity, expressed as immutable revisions with lines. | `crm.quote`, `crm.quote_revision`, `crm.quote_line` |
| **Message** | One provider message in one mailbox. Communication evidence, not a ledger. | `comms.message` |
| **Activity** | An operator-relevant interaction deliberately linked to a CRM object: call, meeting, note, or a linked email. | `crm.activity` |
| **Domain event** | Append-only audit of one state transition, with a closed type and a versioned payload. | `crm.domain_event` |
| **Send attempt** | One intent to deliver one message to one address. Submission and delivery are tracked separately. **The only send ledger.** | `outbound.send_attempt` |
| **Contact control** | A `block`, a permanent `prior_contact` fact, or a dated `cooldown` on an address or a domain, each scoped to a `purpose` (`all` or `marketing`). | `outbound.contact_control` |
| **Forwarded request** | Who really asked, read by the worker out of a request Tatiana forwarded to contacto@ from another mailbox: one `source_record` of kind `forwarded_request` with only the customer's fields and the id of the email it came from — never its text. `pending` until «Crear solicitud» (`promoted`, the case's origin) or «Descartar» (`rejected`). | `evidence.source_record` |
| **Quote document** | A past quote PDF held as evidence: one `source_record` of kind `quote_document` with its lines in `evidence.document_line`, each cross-checked. Never trusted truth; it informs price history. | `evidence.source_record`, `evidence.document_line` |
| **Source record** | An acquired external record with provenance and review status. | `evidence.source_record` |
| **Assertion** | A typed observed fact extracted from a source record, with a resolution. | `evidence.assertion` |

## 2. Identity

### 2.1 Organizations and units

`crm.organization` holds a `kind`, an optional `parent_organization_id`, and a
`merged_into` pointer. A unit is not a different kind of thing: a faculty, a
laboratory and a purchasing department are organization rows with a parent.

- **Hierarchy depth is unconstrained in the database.** The self-reference
  allows arbitrary depth; a trigger rejects cycles. There is no depth CHECK.
- **Root-plus-one-level is a UI and operational default**, not a database
  constraint. Deeper trees are legal and must not fail. **[OPEN]** whether
  operators may create units below the second level by hand; recommended
  default is that they create root plus one level, and deeper rows arrive
  only from evidence promotion.
- **[OPEN]** the closed list of organization `kind` values. Until it is decided,
  the schema enforces only a lower_snake_case token shape on `kind`; the closed
  list arrives as a `CHECK` constraint by migration, like every other vocabulary.

### 2.2 Domains

`crm.organization_domain` maps a normalized domain to an organization with
`scope ∈ {exclusive, shared}`. A domain has at most one exclusive owner. A
shared domain (a university's single mail domain across every faculty)
resolves only to the root organization; it never disambiguates a unit.

A domain is a routing hint. It never establishes that a person belongs to an
organization, and it is never an identity key on its own.

### 2.3 Persons

`crm.person` is a natural person, with `merged_into`. A person may exist with
no organization and no channel — a name on a tender document is enough to
create one.

### 2.4 Affiliation — the person↔organization relationship

`crm.affiliation` is the only place a person is connected to an organization.

Columns: `person_id`, `organization_id` (a root or a unit), `role_title`,
`unit_label` (an informal unit when no unit row exists), `valid_from`,
`valid_to` (NULL means current), `confirmation ∈ {machine_proposed,
confirmed}`, `confirmed_by`, `origin_source_record_id` (nullable, retained
forever), `note`.

Rules:

- **A person may hold several concurrent roles at the same organization.** A
  laboratory director who is also the purchasing contact is two current
  affiliation rows, not a conflict.
- **Exact duplicate affiliation rows are forbidden; concurrent distinct roles
  are allowed.** Uniqueness is over `(person, organization, role identity,
  validity period)`, where role identity is the normalized
  `(role_title, unit_label)` pair. The same role at the same organization may
  not overlap itself in time; different roles may overlap freely.
  **(impl)** an exclusion constraint over `person_id`, `organization_id`, a
  stored normalized `role_key`, and `daterange(valid_from, valid_to, '[)')`.
- `valid_to > valid_from` when `valid_to` is set. Leaving an organization
  closes `valid_to`. **Affiliation rows are never deleted.**
- **An email address alone never makes an affiliation.** The people rules
  (§3.6.6, P2–P5) may record one by themselves when the sender's own signature
  names the institution; it is `machine_proposed`, logged in «Hecho
  automáticamente» and undone with «Quitar». An operator may confirm it.
  (Owner-approved 2026-10-27.)

### 2.5 Contact point — the channel, and only the channel

`crm.contact_point` holds `kind ∈ {email, phone}`, `value_norm`
(email lowercased with the domain in punycode, no tag stripping; phone in
E.164), `value_display`, nullable `person_id`, nullable `organization_id`,
`usage ∈ {personal, work, shared_mailbox, individual_owner_unknown, unattributed}`, and
`confirmation`.

- **`UNIQUE (kind, value_norm)` globally.** One row per reachable channel, so
  blocks, prior-contact facts and message resolution can never split across
  duplicate rows.
- **There is no `consent_status` column.** Sending authority, blocks, the
  historical-contact fact and cooldowns live **only** in
  `outbound.contact_control` ([`DATA.md`](DATA.md), [`WORKFLOWS.md`](WORKFLOWS.md)).
- Shape checks: `personal ⇒ person NOT NULL ∧ organization NULL`;
  `work ⇒ person NOT NULL ∧ organization NOT NULL`;
  `shared_mailbox ⇒ person NULL`;
  `individual_owner_unknown ⇒ person NULL ∧ organization NOT NULL`;
  `unattributed ⇒ both NULL`.
- **`shared_mailbox` and `individual_owner_unknown` are opposite claims, and neither is a
  default.** The first says two or more people read this desk. The second says one
  individual owns the address and nobody has recorded who — the institution because it is
  known, the person absent because they are not. A named-looking address is
  `individual_owner_unknown`; calling it a shared mailbox is a claim an operator makes
  deliberately and justifies, never a value a boundary picks because the row shape allowed
  it. Neither value creates a `person`: a named-looking address does not create a person.
  P3 creates a `machine_proposed` person only from a signature that states a full name and
  an institution already in the CRM (§3.6.6, owner-approved 2026-10-27).
- **A contact point is never a substitute for an affiliation.** On a `work`
  row, `organization_id` means "this organization operates this mailbox", never
  "this person works at this organization".
- **A contact point is never an address.** A postal location is a
  `crm.address` row (§2.8); a contact point is a channel only.

| Case | Row |
|---|---|
| Personal address | `(person=P, organization=NULL, usage=personal)`; the employer is in `affiliation` |
| Person's work address | `(person=P, organization=O, usage=work)` |
| Shared mailbox of one organization | `(person=NULL, organization=O, usage=shared_mailbox)` |
| A named address at a known organization, owner not recorded | `(person=NULL, organization=O, usage=individual_owner_unknown)`. It becomes `work` when a person is recorded — a promotion of knowledge, not a correction |
| Address shared across units of one organization | one row, `organization` = the common ancestor; units are organizations, so no polymorphism is needed |
| Address shared by unrelated organizations, or owner unknown | `(NULL, NULL, unattributed)` |

Two people reading one address is, by definition, a shared mailbox. Inbound
addresses that have not been promoted live as
`comms.message_participant.address_norm` text, not as contact points.

### 2.6 External identifiers

`crm.external_identifier` carries a closed `scheme` (`rut`,
`chilecompra_buyer_code`, `chilecompra_supplier_code`, `drive_folder`,
`v1_organization`, `v1_contact`, `v1_opportunity`, `v1_quote`,
`v1_supplier_master`), a `value_norm`, and **four real typed foreign keys**:
`organization_id`, `person_id`, `opportunity_id`, `quote_id`, with
`CHECK (num_nonnulls(...) = 1)` and `UNIQUE (scheme, value_norm)`.

**There is no unconstrained polymorphic subject column.** A scheme that needs
a fifth subject requires a migration adding a fifth typed FK, not a text
`entity_id`.

### 2.7 Merges

An organization or person merge sets `merged_into` on the loser, archives it,
moves the loser's rows to the winner inside the same transaction, and writes
one merge domain event. Merges are performed by an operator command, or by
people rule P5 when one address and a signature prove two proposed records are
the same person (never two confirmed ones). P5 records every moved row so
«Quitar» restores them exactly (§3.6.6, owner-approved 2026-10-27).

What a person merge moves:

- **Operator `merge-people`:** repoints contact points, case participants,
  campaign recipients and person notes; an open affiliation the winner already
  has at the same organization is closed on the loser, any other is repointed
  to the winner. A frozen campaign recipient cannot be rewritten
  (`campaign_recipient_snapshot_guard`), and `origenlab_api` holds no UPDATE
  on `crm.affiliation.person_id`, so the command is refused today when the
  loser has a frozen recipient or an affiliation the winner lacks.
- **P5:** repoints contact points, case participants, *unfrozen* campaign
  recipients and person notes; a frozen recipient keeps the loser. Each of the
  loser's open affiliations is closed (`valid_to = greatest(today,
  valid_from + 1)`) and, when the winner lacks it, the same affiliation is
  opened for the winner — never repointed.

A merge can never collide on `(kind, value_norm)` in
`contact_point`, because that value was already globally unique before the
merge. `outbound.contact_control` is keyed by normalized text, deliberately
not by FK, so safety facts survive every merge.

<a id="m-dom-address"></a>
### 2.8 Address — the place, and only the place

`crm.address` is one structured postal location of one organization. It is
**not** a contact point (a channel), **not** a person, and **not** a partner
record: OrigenLab does not adopt Odoo's combined person / company / address
row ([`ARCHITECTURE.md`](ARCHITECTURE.md) §13).

Columns: `organization_id` (**NOT NULL**, a typed FK to a root or a unit —
never a `parent_type` / `parent_id` pair), `site_label` (nullable — campus,
branch, laboratory, warehouse), `street_line_1`, `street_line_2` (nullable),
`locality`, `administrative_area`, `postal_code` (nullable), `country_code`
(ISO 3166-1 alpha-2), `valid_from`, `valid_to` (NULL means current),
`superseded_by_address_id` (nullable self-reference), `confirmation`,
`confirmed_by`, `origin_source_record_id` (nullable, retained forever), `note`.

Rules:

- **Structured fields are the canonical address.** For Chile, `locality`
  holds the comuna and `administrative_area` the región; elsewhere the same
  columns hold the city and the state / province. Any formatted string is
  derived at render time per `country_code` and is never stored as authority.
  `street_line_1`, `locality` and `country_code` are required.
- **Billing and delivery are roles an address plays on a document, not
  properties of the place.** The same site is often both. A quote revision
  names its `billing_address_id` and `delivery_address_id`; the address row
  carries no billing / delivery / default flag, and no row is duplicated per
  role. The dashboard proposes the addresses used on the organization's latest
  approved revision — a view, not a column.
- **An organization may have any number of current addresses.** Exact
  duplicates among an organization's current rows are refused
  (**(impl)** a stored normalized `address_key` over the structured fields).
- **Addresses are corrected by supersession, never by edit or delete.** A
  move or a correction inserts a new row, closes the old row's `valid_to` and
  sets its `superseded_by_address_id`; `valid_to > valid_from`. **Address rows
  are never deleted.**
- **An address change never alters an issued quotation.** Approved and sent
  revisions render from their own party snapshot; the address FKs on a
  revision are lineage only ([`WORKFLOWS.md`](WORKFLOWS.md) §W3b).
- **Provenance and identifiers use the existing machinery.** An address
  arriving from a workbook, a tender or a message is an `evidence.assertion`
  of kind `postal_address`, promoted by an operator (§5); the created row
  keeps `origin_source_record_id` like every other promoted row. An address
  carries no external identifier — the RUT belongs to the organization. No
  address-specific provenance, history or geocoding table exists.
- **A person has no address in V2.** A person is reached through contact
  points and located through affiliations. If a scheme ever needs one, it is
  a migration adding a typed FK, under the same rule as §2.6.

## 3. Relationships, prospects, leads and opportunities

### 3.1 Relationship roles

`crm.organization_relationship` records time-bound roles: `customer`,
`supplier`, `manufacturer`, `prospect`, `partner`, `competitor`. Roles coexist
— an organization that sells OrigenLab parts and buys equipment holds both
`supplier` and `customer` at once. The same role may not overlap itself in
time.

**Prospect is an organization relationship, not a lifecycle table and not a
duplicate of the opportunity.** A person is prospect-eligible only through an
affiliation or a hosted channel.

### 3.2 Lead is a stage, not an entity

**Lead is the first opportunity stage.** There is no lead table, no lead-to-
opportunity conversion, and no lead identifier. Accepted intent evidence
becomes `crm.opportunity` with `stage = 'lead'`.

<a id="m-dom-participant"></a>
### 3.3 Customer organization and participants

An opportunity carries **one** nullable typed target of its own —
`organization_id`, the customer organization — and any number of human
participants in `crm.opportunity_participant`. **The opportunity row holds no
`person_id` and no `contact_point_id`**; participants are the only authority
for who is involved and in which role.

`crm.opportunity_participant` columns: `opportunity_id` (NOT NULL),
`person_id` (nullable), `contact_point_id` (nullable), `role ∈ {end_user,
technical, purchasing, finance, approver, quote_recipient, signatory, other}`,
`is_primary`, `valid_from`, `valid_to` (NULL means current), `confirmation`,
`confirmed_by`, `origin_source_record_id` (nullable, retained forever), `note`.
For an address-only `quote_recipient` (no `person_id`) that `save-quote-draft` adds, `note` holds
the display name the address was picked by, which approval prints as the recipient's name
([`WORKFLOWS.md`](WORKFLOWS.md) §W3-Cotizador).

- `num_nonnulls(person_id, contact_point_id) >= 1`. **A participant may begin
  as only a contact point** — an inbound address, a mailbox on a tender — and
  gain `person_id` later through `link_participant_person`
  ([`WORKFLOWS.md`](WORKFLOWS.md) §W2). Resolution updates the row; it never
  creates a second one.
- **One person may hold several concurrent roles** on one opportunity: a
  laboratory director who is also the quotation recipient is two current rows.
- **Exact duplicates are forbidden; concurrent distinct roles are allowed.**
  The same `(opportunity, person or contact point, role)` may not overlap
  itself in time. **(impl)** an exclusion constraint over `opportunity_id`,
  `role`, `COALESCE(person_id, contact_point_id)` and
  `daterange(valid_from, valid_to, '[)')`.
- **At most one current primary participant per role**: a partial unique
  index over `(opportunity_id, role) WHERE is_primary AND valid_to IS NULL`.
  Historical rows keep the flag they had; `set_primary_participant` re-points
  it inside one transaction and closes nothing.
- **Participant rows are never deleted.** Leaving the deal closes `valid_to`.
- **Typed foreign keys only.** No `subject_type` / `subject_id` pair, no JSON
  list of contacts on the opportunity, no association-label table. A new role
  is a migration extending the CHECK; a new kind of participant is a migration
  adding a typed FK.

**Existence rule.** `organization_id IS NOT NULL` **or** at least one current
participant exists — at creation and after every participant change. An
unqualified opportunity may therefore exist with only an unresolved
contact-point participant. **Organization is mandatory from `qualified`
onward and before any quote exists**: `stage IN ('lead','qualifying') OR
organization_id IS NOT NULL`, and quote creation additionally requires a
non-terminal stage.

**Consistency validation.** So that unrelated parties cannot be combined into
one opportunity by accident:

| Present | Required |
|---|---|
| participant person + participant contact point | if `contact_point.person_id` is set, it equals the participant's `person_id` |
| participant contact point + opportunity organization | if `contact_point.organization_id` is set, it is the opportunity's organization or an ancestor of it |
| participant person + opportunity organization | nothing — a participant may sit outside the customer organization (a procurement agency, a funding body's approver). Recording a participant never creates an affiliation; an affiliation is recorded separately when that fact is confirmed (§2.4) |

The checks run in the API command and again as database triggers — on every
participant insert or change, and when `organization_id` is set on an
opportunity that already has participants. A failing combination is refused
with the specific rule that failed. An `unattributed` contact point constrains
nothing and always passes.

### 3.4 Opportunity outcome

`stage ∈ {lead, qualifying, qualified, quoting, negotiating, won, lost,
abandoned}`. **`won` and `lost` exist only on the opportunity** — never on a
quote, a revision or a campaign recipient. Transitions and outcome rules are
owned by [`WORKFLOWS.md`](WORKFLOWS.md).

<a id="m-dom-silence"></a>
**Silence never closes a case.** **[V2 DECISION]**, approved 2026-09-22.
`abandoned` is a human act with a recorded motive, not an expiry:

- `stage = 'abandoned'` requires a non-blank `close_reason`. **(impl)** the
  shipped `opportunity_closed_shape` CHECK is joined by
  `stage <> 'abandoned' OR length(btrim(close_reason)) > 0`.
- **No timer, cron job, queue worker, classifier or import may write `stage`.**
  `crm.*` has exactly one writer — the FastAPI command boundary
  ([`ARCHITECTURE.md`](ARCHITECTURE.md) §3.1) — and `abandon_opportunity`
  carries an operator identity like every other command.
- **Inactivity is a read, not a state.** The dashboard may show *sin actividad
  hace X días*, derived at query time from `crm.activity` and the case's
  evidence links. It is never a column, never a stage, never an event, and
  never a decision the system makes on the operator's behalf. A case with no
  activity for a year and no recorded motive is still open, and honestly so.

### 3.5 Quotes

A `crm.quote` is a numbered offer for exactly one opportunity. A
`crm.quote_revision` is an immutable priced snapshot; `crm.quote_line` holds
its items, logistics, fees and discounts. From approval on, a revision also
carries a **party snapshot** — sold-to legal identity and tax identifier,
billing and delivery addresses, recipient and signatory, terms, validity,
currency and FX context — so the current `crm.address` and participant rows
are lineage, never the rendering authority. A quote never carries an outcome;
the opportunity records which revision won. Currency, FX, margin, snapshot and
supersession rules are owned by [`WORKFLOWS.md`](WORKFLOWS.md) §W3a–W3b.

**Line discount** (2026-11-25). An item line may carry `discount_pct` (a fraction, 0 < x < 1, null = none)
and the `list_unit_price_qc` it was taken from. The engine prices the line as before (markup, margin or
typed price = the list price), then charges `list × (1 − pct)` rounded to the peso: `unit_price_qc` and
`line_total_qc` are always what the client pays, and the margin is measured on that. On the revision,
`subtotal` is the sum of list totals, `discount_total` the sum of the discounts and `tax_base` the
neto charged (`subtotal − discount_total`); IVA and total follow the neto. Only a discounted line shows
its list price and discount on the PDF.

**Quote currency** (2026-11-26). An authored revision is in CLP or USD (`quote_currency`, «Moneda» in
the Cotizador). A USD revision is priced in pesos exactly as a CLP one (costs, expenses, margins), then
each line's base is divided by the USD rate and its prices, totals and IVA are rounded to the cent
(`price_decimals = 2`); a typed price is in dollars. The rate — the day's Banco Central rate or the
operator's override — is frozen on the revision (`quote_fx_rate`, `quote_fx_as_of`, `quote_fx_source`),
so approval re-prices at it. Choosing USD ticks «Sin IVA» (export). Totals across cases, Finanzas and
invoice matching stay CLP-only; «Rentabilidad» converts a USD sale back to pesos at the frozen rate.

**Authored quotes** (the Cotizador, built 2026-10-15). A revision with `origin = 'authored'` is
written by five commands (`create-quote`, `save-quote-draft`, `approve-quote-revision`,
`void-quote-revision`, `create-quote-revision`) and priced by one engine on the server; its lines,
printed conditions, pricing choices and number are described in §7.9, its flow in
[`WORKFLOWS.md`](WORKFLOWS.md) §W3a–W3b.

**Historical quotations** — **[V2 DECISION]**, owner gates G1–G5/2026-09-25.1; schema in
migration `20260925200000`. A quotation OrigenLab sent before V2 existed is recorded as found,
never re-authored. `crm.quote.number_origin` says where the number came from: `minted` (V2's
own serial, unique across the CRM) or `printed_historical` (the number exactly as printed on the
document — never padded, suffixed or renumbered — unique **per opportunity**, because the same
serial really was printed for two different clients). Its revisions carry
`origin = 'historical_import'`: the document hash, the time it was sent and the evidence record
of the message that carried it are required; totals, approval, party snapshot and currency may
be absent because nobody parsed them. A historical revision is immutable; its only moves are a
supersession (the owner's canonical version) and `sent → void`, the append-only rollback. It is
written only by one writer (`apps/api` `v2/case_quotation.py`), reached by three commands: the
import's `record_historical_quotation`, the email → cases rules R3/R4, and an operator's
`record_case_quotation` («Registrar cotización» — a quote already sent, from a Gmail message
already linked to the case). Because its revision number is the order the documents were
recorded, not the order they were sent, a historical revision may be superseded by a
lower-numbered revision of its quote — only ever by a current one, never by itself (migration
`20261006120000`); that is how an operator settles «more than one current revision» with
`resolve_current_revision`. Every V2-authored revision keeps the forward rule.

<a id="m-dom-case"></a>
### 3.6 The commercial case

**[V2 DECISION]**, approved 2026-09-22. **Built 2026-09-22** by
`supabase/migrations/20260922170000_slice3_crm_commercial_case.sql`: the three
tables, their constraints, guards, grants and RLS policies exist and are proven
by `supabase/tests/062_constraints_crm_commercial_case.sql`.

**Six commands write them, as of 2026-09-22** —
`20260922200000_slice3_commercial_case_commands.sql` added the audit vocabulary
they emit and the stage machine as a trigger, and
`apps/api/src/origenlab_api/v2/case_command*.py` is the boundary
([`WORKFLOWS.md`](WORKFLOWS.md) §W2, [`STATUS.md`](STATUS.md) §2.7.17). **They
are not reachable from a browser**: `apps/dashboard-proxy` allows no POST under
`/v2`, every button in the operator workspace is `disabled`, and the routes are
mounted only behind `ORIGENLAB_V2_COMMANDS_ENABLED`. Every table below is still
empty, because nothing real has been decided.

**The commercial case *is* `crm.opportunity`.** *Caso comercial* is the
operator-facing Spanish name for the row this schema calls an opportunity. It
is a naming decision, not a modelling one: there is **no `commercial_case`
table**, no case identifier, no case-to-opportunity conversion and no second
lifecycle. A case is one pursuable sale, exactly as §3.3 and §3.4 define it,
and it keeps the one stage machine of [`WORKFLOWS.md`](WORKFLOWS.md) §1.1.

What the case lacks is not a table of its own. It is three facts the
opportunity row cannot hold:

| Missing fact | Why the existing model cannot hold it |
|---|---|
| Every institution named on the case, and what each one is **to this case** | `opportunity.organization_id` is a single nullable pointer, and `crm.organization_relationship` records what an organization is to **OrigenLab over all time** — not what it is to one deal |
| What is actually being sought | nothing below the quote holds it. `crm.quote_line` exists only once a quote does, and most cases end before one |
| Which evidence is the reason to believe any of it | `opportunity.origin_source_record_id` holds exactly one record, and `crm.activity` records that an interaction *happened*, not that a belief is *justified* |

Three tables, each answering exactly one of them.

#### 3.6.1 `crm.opportunity_organization` — an institution's role on one case

Columns: `opportunity_id` (NOT NULL), `organization_id` (NOT NULL), `role`,
`valid_from`, `valid_to` (NULL means current), `confirmation ∈
{machine_proposed, confirmed}`, `confirmed_by_operator_id`,
`origin_source_record_id` (nullable, retained forever), `note`, and the
supplier-exception triple `supplier_exception_by_operator_id`,
`supplier_exception_reason`, `supplier_exception_at` (§3.6.1, all-or-none).

`role ∈ {requesting_institution, end_user_institution, purchasing_agent,
funder, supplier, manufacturer, mentioned}`:

| Role | Meaning |
|---|---|
| `requesting_institution` | the institution that wants to buy — the customer of this case |
| `end_user_institution` | where the equipment will be used, when that is not the buyer (a laboratory bought for by a central purchasing office) |
| `purchasing_agent` | a body purchasing on another's behalf (a *unidad de compra*, a *central de abastecimiento*) |
| `funder` | a grant or funding body named on the case |
| `supplier` | the organization OrigenLab would buy from to serve this case |
| `manufacturer` | the maker of the equipment sought |
| `mentioned` | named in the evidence, role not decided. **Honest silence, not a guess** |

Rules:

- **An organization may hold several concurrent roles on one case**; a
  distributor may be `supplier` and `manufacturer` at once. The same
  `(opportunity, organization, role)` may not overlap itself in time.
  **(impl)** an exclusion constraint over `opportunity_id`,
  `organization_id`, `role` and `daterange(valid_from, valid_to, '[)')`.
- **At most one current `requesting_institution` per case.** **(impl)** a
  partial unique index over `(opportunity_id)
  WHERE role = 'requesting_institution' AND valid_to IS NULL`.
- **A machine may only ever propose `mentioned`.** **[V2 DECISION]**,
  approved 2026-09-22 at implementation. Every other role — including
  `manufacturer`, which the approved-brand lookup can suggest with confidence —
  is a reading of what an institution is *to this deal*, and that reading is an
  operator's. **(impl)** `confirmation <> 'machine_proposed' OR role =
  'mentioned'` as a CHECK. Naming an institution and deciding its part are now
  two different acts, and only the first is automatable.
- **A `requesting_institution` row can only be written by a human.**
  **(impl)** `role <> 'requesting_institution' OR (confirmation = 'confirmed'
  AND confirmed_by_operator_id IS NOT NULL)` as a CHECK. A machine-proposed
  requesting institution is not refused by policy — it is unrepresentable.
- **Rows are never deleted.** A wrong decision is corrected by closing
  `valid_to` and opening the right row; both stay readable.
- **A row here never creates, implies or lifts a
  `crm.organization_relationship`.** Being named on a case is not a
  commercial relationship with OrigenLab. Opening a `prospect` or `customer`
  relationship is a separate operator act, with its own command and its own
  event ([`WORKFLOWS.md`](WORKFLOWS.md) §W2 step 1).

**Reconciliation with `opportunity.organization_id`.** The shipped column
keeps its meaning — the customer organization — and gains an exact
definition: **it is the confirmed requesting institution**. When
`organization_id` is set, a current confirmed `requesting_institution` row
must exist on that case for that same organization; `set_requesting_institution`
writes both inside one transaction, and a trigger enforces the agreement in
both directions.

*Rejected alternative:* dropping `organization_id` and deriving it. It would
turn the shipped declarative guarantees — `opportunity_organization_required_from_qualified`
and the quote precondition — into application-level triggers, trading a
promise the database keeps for one the code keeps. The redundancy is the
link-plus-value pattern already adopted for the quote party snapshot
([`ARCHITECTURE.md`](ARCHITECTURE.md) §13), and it is bounded by one trigger.

<a id="m-dom-supplier-never-customer"></a>
**A supplier or manufacturer is never made a customer by appearing in a
message.** Hielscher is the worked case: it is an approved supplier brand, and
a message that names it is almost always a *third party asking OrigenLab about
Hielscher equipment*. On such a case Hielscher appears as
`opportunity_organization(role ∈ {manufacturer, supplier})` and as
`opportunity_interest.manufacturer_organization_id` — never as the
`requesting_institution`, and never as a prospect.

- The brand is read from the **closed approved-brand list**, which is a lookup,
  not an inference from the message.
- Appearing on a case opens **no** `prospect` and **no** `customer`
  relationship for it, and confers no marketing permission on any of its
  addresses (§3.6.4).
- **(impl)** a CHECK cannot consult the brand list, so the rule is enforced
  twice: `add_case_organization` refuses `requesting_institution` for an
  organization holding a current `manufacturer` or `supplier` relationship
  (`supplier_exception_required`, 422), and a trigger repeats the refusal in the
  database. An exception sent where none was needed is refused too
  (`supplier_exception_is_not_needed`): recording one nobody needed would read
  later as a supplier OrigenLab sold to.
**The supplier exception.** **[V2 DECISION]**, approved 2026-09-22. §3.1
already allows roles to coexist, and worked example 5 is a real distributor
that both sells to and buys from OrigenLab, so the refusal above is
overridable — **only by an operator, only with a justification, and only in
the open.**

- **Never proposed.** No machine, import, classifier or promotion may propose
  such a row. This is already unrepresentable: a `requesting_institution` row
  must carry `confirmation = 'confirmed'` and a named operator, and the
  exception triple is only writable by the command.
- **The exception is a reason-bearing triple**, written together with the row:
  `supplier_exception_by_operator_id`, `supplier_exception_reason` (non-blank)
  and `supplier_exception_at`. **(impl)** an all-or-none CHECK; a second CHECK
  confining the triple to `role = 'requesting_institution'`; a trigger
  requiring it whenever the organization holds a current `supplier` or
  `manufacturer` relationship; and — as on the recontact override
  ([`WORKFLOWS.md`](WORKFLOWS.md) §W12) — a trigger rejecting **every later
  change** to the triple. The justification is also carried in the domain
  event. There is no override table; the columns are the record.
- **Both truths stay visible.** The exception never edits, closes, weakens or
  hides the organization's `supplier` / `manufacturer` relationship, and every
  surface that shows the case must show both readings at once — *proveedor /
  fabricante registrado* **and** *solicitante en este caso — excepción
  justificada*, with the operator and the reason. A surface that shows only
  one of the two is wrong.
- **It grants nothing else.** No marketing permission on any address
  (§3.6.4), no global `prospect` or `customer` relationship, no change to any
  other case. It is scoped to the one case, exactly like the recontact
  override is scoped to one campaign.
- **No data exception exists today.** Hielscher remains a supplier and
  manufacturer by default; this decision creates the mechanism, not a row.

#### 3.6.2 `crm.opportunity_interest` — what the case is seeking

Columns: `opportunity_id` (NOT NULL), `product_id` (nullable →
`catalog.product`), `manufacturer_organization_id` (nullable →
`crm.organization`), `model_text` (nullable, as observed), `description`,
`quantity` (nullable), `quantity_unit`, `confirmation`,
`confirmed_by_operator_id`, `origin_source_record_id`, `withdrawn_at`,
`withdraw_reason`, `note`.

- `num_nonnulls(product_id, manufacturer_organization_id, model_text) >= 1`.
  An interest may begin as a model string read off a message and gain a
  `product_id` later, on the same row — exactly as a participant gains a
  `person_id` (§3.3).
- When both `product_id` and `manufacturer_organization_id` are set they must
  agree with `catalog.product`'s manufacturer. **(impl)** a trigger, because
  the check crosses tables.
- `quantity > 0` when present. `withdrawn_at` and `withdraw_reason` are
  all-or-none, and **rows are never deleted**: a case that stopped being about
  a homogenizer should still show that it once was.
- **An interest is never a commitment and never a price.** It carries no
  amount, no currency and no margin; money exists only on
  `crm.quote_revision` and `crm.quote_line` (§3.5).
- A machine may propose an interest (`machine_proposed`); an operator confirms
  it. Naming a manufacturer here creates nothing for that manufacturer.

#### 3.6.3 `crm.opportunity_evidence` — why the case believes what it believes

Columns: `opportunity_id` (NOT NULL), `source_record_id`, `assertion_id`,
`message_id`, `notice_id`, `relation`, `linked_by_operator_id` (NOT NULL),
`linked_at`, `unlinked_at`, `unlink_reason`, `note`.

- **Exactly one typed subject**: `num_nonnulls(source_record_id,
  assertion_id, message_id, notice_id) = 1`. Typed foreign keys only — no
  `subject_type` / `subject_id` pair (§3.3).
- `relation ∈ {origin, supports_requesting_institution, supports_interest,
  supports_participant, mentions, contradicts}`. **`contradicts` is
  first-class**: recording the evidence *against* a case is how a case is
  later closed honestly, and it is the only durable place that reading can
  live.
- One `(opportunity, subject, relation)` while linked. **(impl)** one partial
  unique index per subject column, `WHERE unlinked_at IS NULL`.
- Append-only. Unlinking sets `unlinked_at` and `unlink_reason` together; rows
  are never deleted.
- **This does not replace `crm.activity`, and does not duplicate it.** An
  activity says *an interaction happened* and is unique per
  `(message_id, opportunity_id)`. An evidence link says *this document is the
  reason we believe X*, admits several relations for one subject, and carries
  assertions and notices, which `crm.activity` has no column for. A single
  message may legitimately be both.
- **The links stay within durable tables.** `evidence.*`, `comms.message` and
  `procurement.notice` are durable evidence, not rebuildable projections, so a
  typed FK is allowed here; the §5 prohibition is on foreign keys into
  rebuildable machine output, and none is created.

#### 3.6.4 Marketing is separate, in both directions

**Nothing in the case model touches `outbound.*`.**

- A case does not create an `outbound.campaign_recipient`, does not lift a
  `prior_contact`, does not create, weaken, scope or expire an
  `outbound.contact_control`, and **confers no marketing permission on any
  address it names**. An institution being a live case is not a reason to mail
  it a campaign.
- Conversely, **no campaign, reply, bounce or send outcome creates or advances
  a case**. Campaign-derived intent enters the same way every other signal
  does: `evidence.source_record` + `evidence.assertion`, then an operator
  command (§5, [`WORKFLOWS.md`](WORKFLOWS.md) §W1).
- The two systems meet in exactly one place: `comms.message`, which is
  evidence to both and authority for neither.
- No table in §3.6 carries a consent, subscription, opt-in or audience column.
  The only safety authority remains `outbound.contact_control`, keyed by
  normalized text and untouched by anything here ([`DATA.md`](DATA.md) §3).

#### 3.6.5 A case without a requesting institution

**A case may exist with no requesting institution, and must be able to.** An
inbound message from an unknown address naming an unknown institution is a
real case on the day it arrives, and forcing an institution onto it would mean
guessing one.

| Stage | Requesting institution |
|---|---|
| `lead`, `qualifying` | **optional** — the case may have only participants, even a single unresolved contact point (§3.3 existence rule) |
| `qualified` and onward | **required, and confirmed by a human** |
| any quote exists | **required, and confirmed by a human** |

This is the shipped constraint
(`opportunity_organization_required_from_qualified`, plus the quote
precondition) read through §3.6.1: because `organization_id` may only be set
together with a confirmed `requesting_institution` row, *qualified* and
*quoted* now both mean **an operator decided who is asking**. Nothing else can
satisfy them. A case may sit at `lead` indefinitely; §3.4 guarantees that
sitting there never closes it.

**A case that never found its requester must still be closable.** Corrected
2026-09-22 by `20260922200000_slice3_commercial_case_commands.sql`. The
constraint above read `stage IN ('lead', 'qualifying')`, which caught `lost` and
`abandoned` as well — and those are exits available from `lead` itself
([`WORKFLOWS.md`](WORKFLOWS.md) §1.1), not stages "onward" from `qualified`. As
shipped, an unanswered enquiry from an unknown institution could be opened and
then never closed: its only reachable states were `lead` and `qualifying`,
forever. The rule now names the two exits explicitly. `won` keeps the
requirement — a case is not won without a customer.

**A case is opened at `lead` and at no other stage.** `won` is terminal; a
`lost` or `abandoned` case may be reopened to an open stage as the same case
(2026-10-10), except one an undo discarded. **(impl)** `crm.opportunity_stage_guard`, a trigger carrying the
§1.1 transition table; `advance_case_stage` refuses the same moves first, by
name. Optimistic concurrency stays a boundary contract rather than a trigger:
every case command reads `version`, shows it to the operator and writes back
under `WHERE version = %s`.

#### 3.6.6 Email → cases: the machine records, a person corrects

**[V2 DECISION]**, owner-approved 2026-10-05 (spec `2026-10-05-gmail-auto-cases-design.md`).

For the rule-backed actions R1–R6 only — link an email to its case, open a
case with its quote (and an institution «por confirmar», `machine_proposed`,
for an unknown domain), move a case to `won` on a purchase order or to `lost`
on «otro proveedor» — the system records instead of proposing. Everything
else (R7, R8) stays a proposal in Revisión.

- **Who acts.** The rules run in the API when an admin presses «Aplicar» on
  the previewed actions — and, for **R1 and R2 only** (a link to the one open
  case the thread or the quote number names — a number read from a PDF name,
  or from the subject line (a CN token or a number with its year) when no PDF
  names one and the thread is new (2026-10-10); owner-approved 2026-10-06), on a
  timer in the API while an admin has switched the automatic run on in
  Revisión. The switch is off until an admin turns it on, is turned off the
  same way, and needs a note both ways; the automatic run acts on behalf of
  the admin who switched it on, and stops if that operator is no longer an
  active admin. **R9** joins that timer (owner-approved 2026-10-13): contacto@ sent a new CN
  quote PDF, no recipient names an institution (a free-mail customer), and the PDF's own name
  (`CN<número>-<institución>.pdf`, as the Cotizador writes it) names exactly one non-supplier
  institution — by its whole name, its name without the parenthetical, or a «(SIGLA)» of three or
  more letters — that has exactly one open case. That case gets the link, the walk to «Enviada»
  and the quote, undone like R1's. Two institutions, no open case or several open cases stay
  proposals naming the candidates. **R1 with several new quotes** (owner 2026-10-16): contacto@
  replies on the case's own thread with two or more new CN PDFs (alternatives for one request) —
  each is recorded as its own sent quote on that case, in one action; numbers the case already
  holds are only linked; one correlative existing under another year, no requesting institution
  or a stage past «negotiating» leaves the whole email a proposal. «Deshacer» voids every quote it
  recorded. **R10** — the PDF names an institution the CRM does not hold —
  offers R4's steps with the name instead of a domain (institution «por confirmar», case in
  «Enviada», quote) and, like R4, waits for «Aplicar». R3–R6 always wait for «Aplicar».
  **2026-10-14 (owner: «the system acts by itself, I remove what is wrong»).** The timer runs
  **R1, R2, R3, R4, R7, R9, R11, R12, R13, R14, R15, R16 and R17**. **R17** (2026-10-26): the client answering on a case in «Enviada» moves it to «Conversación» (`quoting → negotiating`) — an inbound email already on exactly one open case in `quoting`, sent after that case's live quote revision was sent and in the last 14 days, from neither OrigenLab nor a supplier, its subject not an automatic reply, the case not «En pausa» (an open «Retomar: …» task due later — a reply like «se evaluará el año entrante» is why it was paused; once the pause is over, a reply sent before its last day is read, however old — owner 2026-11-25); a reply linked to no case, on a thread whose open cases are all one client's (one institution, or the sender is one of each case's people), moves each of them in «Enviada», however old, one step per case (production 2026-10-26: R1 could not tell which quote it answered); a pass moves a case once; it reads an email R1 (or a person) already linked, once, and «Quitar» walks the case back to «Enviada» unless a person moved it since. **R16** (2026-10-21): contacto@ emails the PDF of a quote the Cotizador approved — the file name's number **and** revision letter (the browser's «Cotización CN01274A — ….pdf» or a hand-renamed «CN01274A-….pdf»; A = revision 2; the email's year, else the year before; never a «(borrador)» print) name an `authored` revision that is approved, not superseded, not yet sent, and approved before the email left — and that revision moves `approved → sent` (`sent_at` the email's, `sent_message_id` its `comms.message`, `pdf_sha256` the attachment's) while the case walks to «Enviada». The PDF is never read: what it says is what the Cotizador approved. Several such PDFs in one email are each sent (one message may send one revision of each quote: `quote_revision_sent_message_key` is `unique (sent_message_id, quote_id)` since `20261021100000`); PDFs of several cases (a request and the case «Nueva cotización» opened beside it, as Ygaero on 2026-10-19) each move their own case, the email linked there; a closed case among them, an email a person put elsewhere, or an open case of its thread no PDF names leave it to a person (a closed case's old thread does not, as Golden Omega's on 2026-10-20, nor since 2026-11-25 an open one of the same client — the institution of one of the PDFs' cases, or a person the email went to —, on the thread or the case the email is already linked to). A case with no confirmed requesting institution has its revision sent; when the email went to one free-mail address, R16 names a «persona natural» (`individual`, «<name> (particular)», the name the client signs with) as the requesting institution and the case reaches «Enviada» (owner 2026-11-25); otherwise it walks only to «Calificando» and a person names one. It is the automatic form of `link_sent_message` ([`WORKFLOWS.md`](WORKFLOWS.md)), runs once per email, waits a pass while another rule acts on that email, and is not undone (an issued revision never returns to approved; a wrong one is voided in the Cotizador). **R23** (2026-11-22): once R16 recorded as sent the quote of a case the Cotizador opened for a new client (`create-quote` with a client opened it), the recipient's one other open request still waiting (`lead` to `qualified`, not «En pausa», on that email or not) with no approved or sent quote — on that email too, since 2026-11-25 — is closed `abandoned` as «Duplicado: … se lleva en el caso …» — only when both name the same institution, one names none, or the Cotizador case's institution is the name typed in that same `create-quote`; a draft stays on the closed request, the email is not linked there, and «Quitar» reopens it at the stage it had. R15 reads emailed historical quotes only. **R14** (2026-10-19): a sent quote on an email already linked to exactly one open case, whose number no case records, is recorded there under R1's gates (requesting institution, open stage, no other-year correlative), without a second link — the one rule that still reads an email another rule acted on, once. **R15** (2026-10-19): confirming an institution «por confirmar» is no longer a person's act only — one that R4, R10 or «Completar con la cotización» created, not a supplier nor free mail, is confirmed once a quote to it has stood three days without being undone, renamed first from its quote PDFs' one institution segment when it was named after its domain (none, several, or a generic kind-word → a person); the confirmation names no operator (`confirmed_by_operator_id` empty, a `worker` event with `confirmed_from: mail_rule`) so it never reads as a person having looked; «Deshacer» runs `unconfirm-organization-record` through the rules' undo. R14 reads only mail sent in the last 60 days. Both are off until the owner sets their deploy flags. **R13** (2026-10-15): a quote sent on a new thread lands on the client's open request that has no quote yet (a recipient wrote on it or asked through a forward, a recipient's domain is its institution's, or the PDF names it) instead of opening a second case; R3 and R4 then open a case only for a client with no open request, by themselves, undone with «Quitar». **R12** (2026-10-15): an inbound email no thread or quote number
  places joins the case the worker's context matcher (`case_match:v1`) is sure of — rules «exact»,
  or the AI's pick with confidence «high» — before R7 would open a second request; a supplier
  writing about a client's deal goes to the client's case the same way; a won case keeps it
  closed, a lost or abandoned case is never chosen; a medium or low pick stays a suggestion. The
  emails people take off a case are fed back to the AI as «not this case». R2 also reads the quote numbers of the sender's own text (the
  worker's `message_triage` `quote_refs:v1`: tokens only, never the body) when neither a PDF nor
  the subject names one, and may file an email on a **won** case — a payment notice, an order, a
  delivery note — through a link that adds evidence and leaves the case closed (lost and abandoned
  cases are not filed into, so a client writing again stays visible). R7 opens a request when the
  AI triage reading's intent is `quote_request` even without a quote word in the subject — never on
  a reply, never on a supplier's offer. **R11** places a request forwarded to contacto@
  (`forwarded_request`): it joins the one open case whose emails come from that customer, or of the
  customer's institution; otherwise it opens a request (`create_request_from_forward`) — never for a
  supplier's domain or one whose other mail the AI reads as a supplier's offer, and never linking a
  Labdelivery-mailbox email. Hoy lists what the timer did in the last two days, and **«Quitar»**
  (sales or admin) undoes one of those automatic actions; a person's «Aplicar» stays an admin's to
  undo in Historial. Their events are `crm.domain_event.actor_kind =
  'worker'`, with no `actor_operator_id`, and `payload.attribution` naming the
  rule, its reasons, the email and the admin who applied them. The row
  columns that require an operator (`owner_operator_id`,
  `linked_by_operator_id`, `confirmed_by_operator_id`,
  `created_by_operator_id`) name that admin, and so does the command receipt — except an
  institution R15 confirms, whose `confirmed_by_operator_id` stays empty (2026-10-19).
- **What they read.** Live Phase 4a captures only — never a staged
  historical record, never a rejected one.
- **Every action is undoable**, by a person, as a new event
  (`attribution.undoes_receipt_id`); nothing is deleted. A link is unlinked
  (`case_evidence.unlinked`); a created case is abandoned as
  `discarded_by_correction` with its quote revision voided; an institution «por
  confirmar» is archived and its domain removed unless another open case uses
  it; a `won`/`lost` the rules set is corrected back to the stage it came from
  (`opportunity.stage_corrected`) — for `won`, the one way out, allowed by the
  stage guard only when its latest `opportunity.staged` event is a worker
  event. Since 2026-10-10 a `lost` case reopens by an ordinary stage move
  anyway; a case an undo discarded never does.

**People rules — who wrote each email** (owner-approved 2026-10-27, spec
`2026-10-27-people-first-design.md`). The worker reads each inbound email a
person wrote into one `message_triage` assertion `people:v1` (the sender's
address, the name in its header, what its own signature states, who else was
on it) and never writes `crm.*`. The API plans the unapplied readings of the
last 90 days against the CRM (`people_rules.py`) and runs the **strong** ones by
itself on the automatic timer, before the mail rules, only while
`ORIGENLAB_V2_AUTO_PEOPLE_ENABLED` is on (default off) and the same admin switch
is on, on that admin's behalf. Each strong action is one transaction and one
receipt (`apply_people_rule`); every row it creates is `machine_proposed`,
every event `actor_kind = 'worker'` with `payload.attribution.source =
people_rules`; Hoy lists it in «Hecho automáticamente» (P1 is not listed) and
«Quitar» undoes exactly the recorded rows, refusing when a person edited one
since; what it took back is not learned again from the next email (an undone
name, institution or merge blocks that name for that person, that institution
for that person, or that pair of persons; an undone merge is also a «No» for
its address). A **weak** one is a «¿Es …?» guess with Sí/No and writes nothing until
answered. Shared mailboxes, `individual_owner_unknown` addresses, our own
domains, generic mailboxes and readings without a name get nothing; an address
that signs with two different names never gets a strong action; a free-mail
domain never names an institution.

| Rule | Tier | When | What it records |
|---|---|---|---|
| P1 | strong | the address is already a live person's contact point | the email is that person's (resolves the participant) |
| P1b | strong | a full name (header or signature) is surely that person's — another form of their name, or the person had no name yet — and no other person's | the name as a `crm.person_name` of that person |
| P2 | strong | an unknown address whose signature names exactly one person, of the one institution it states, which that person already belongs to | the address as that person's contact point (`work`, or `personal` on free mail) |
| P3 | strong | an unknown address whose signature states a full name nobody has and an institution that is exactly one CRM organization | a new person with that address and that affiliation |
| P4 | strong | a known person with no open affiliation; the signature names exactly one CRM institution and the email is surely theirs | the affiliation |
| P5 | strong | a known address whose signature names one other person; both of the signature's institution; not both confirmed | merge into the confirmed (else older) person; loser's affiliations closed and reopened on the winner; frozen campaign recipients never move |
| W1 | weak | a name points to one person but something strong is missing (only part of the name, a first name only, no signature, another institution, two confirmed persons) | nothing until answered (sales or admin): «Sí» attaches the address to that person as the operator's act (`confirmed`); «No» is recorded, never asked again, and keeps P2/P5 from joining that pair |

Mail captured before `people:v1` existed is read once by the worker's
`people-backfill` (90 days, one people-only model call per email); the owner
reads `python -m origenlab_api.v2.people_dry_run` (read-only, masked) once
before turning the flag on.

## 4. Products, manufacturers and suppliers

- A **manufacturer** is an organization holding the `manufacturer` relationship.
- `catalog.product` is a manufacturer's model, identified by
  `(manufacturer_organization_id, model_number)` and, since catalog 1a, by the
  wider `(manufacturer_organization_id, model_key)`: `model_key` is the model
  upper-cased with spaces, hyphens, underscores, dots and slashes removed, so
  «SONIC-100» and «sonic 100» are one product. A product belongs to exactly
  one manufacturer. It carries Spanish content (`name_es`, `description_es`,
  `category_es`, `specs`), physical data (weight, dimensions, origin country,
  HS code, dangerous goods) and a `product_kind` in `{equipment, accessory,
  consumable, spare_part, service}`. Its content has an origin
  (`import`, `machine`, `operator`); machine content is a proposal until an
  operator confirms it, and operator content is never overwritten by a tool.
- A **supplier** is an organization holding the `supplier` relationship. A
  supplier is not a separate identity table; a distributor that also buys is
  one organization with two relationship rows.
- `catalog.supplier_product` is an **append-only price observation**:
  `(supplier_organization_id, product_id, as_of, price_kind, min_qty)` with a
  price, a currency and a provenance. It is never overwritten; the current
  cost is the newest non-stale row by `as_of`, preferring a per-deal kind on
  the same day.
- **Price kinds** (`catalog.supplier_product.price_kind`): `dealer_net`,
  `list`, `map`, `supplier_offer`, `order_confirmation`, `purchase_order`,
  `costing_sheet`, `negotiated`. The last five are *per-deal* kinds — they
  record what one deal cost, not a standing list — and win over a list kind
  observed the same day. `is_stale` marks a price from a superseded list.
- **Supplier terms** (`catalog.supplier_terms`, one row per supplier
  organization): currency, origin country, import route (`import_courier`,
  `import_freight`, `domestic`), incoterm, default discount, packing share,
  whether the maker enforces MAP, default lead time. Set by an operator or by
  an importer when the supplier has none; never deleted.
- **Cost parameters** (`catalog.cost_parameter`): a closed vocabulary of
  costing inputs (carrier discount and fuel surcharge, customs fee, duty
  rates, insurance, cost profiles, markups per product kind, margin targets,
  price-deviation warning, VAT). Append-only history; the current value is the
  newest `valid_from <= now()`. The repository is public, so only the five
  public or regulatory keys are seeded; every other key is unset until an
  operator sets it per environment.
- **Document line check statuses** (`evidence.document_line.check_status`):
  `verified` (the AI extraction and the layout text agree), `single_source`
  (only one reading exists), `disputed` (they disagree) and `reviewed` (an
  operator resolved a disputed line). Only a disputed line may be reviewed,
  once, and only its quantity, prices and optional flag change.
- A quote line references a product and carries its own supplier cost currency
  and FX snapshot, so a repriced catalog never changes a sent quote.

## 5. Evidence and promotion

**Machine systems propose; commands record truth.** This is the one rule that
every other rule in this document serves.

- `evidence.source_record` is an acquired external record — a workbook import,
  a ChileCompra notice payload, a migration manifest, a promoted archive row.
  It carries a `dedupe_key` (unique), a supersession chain, a review status,
  and may be **quarantined**.
- `evidence.assertion` is one typed observation extracted from a source record
  (`organization_name`, `contact_address`, `postal_address`, `affiliation`,
  `contacted_address`, `supplier_candidate`, `historical_quote_candidate`, …)
  with `(source_record, kind, value_norm)` and a resolution.
- **Promotion is an operator command.** It resolves an assertion to a real
  subject, creates or links the canonical row, writes the resolution back onto
  the assertion, and emits a domain event. Nothing promotes on a timer, a
  threshold, or a similarity score.
- **Evidence→truth links stay logical** (`resolved_kind`, `resolved_id`).
  No durable table takes a foreign key into rebuildable machine output.
- **New data sources enter through evidence and promotion.** A new lead
  source, workbook, scraper or provider produces `source_record` +
  `assertion` rows. It never gets its own identity table, its own
  organization table, or a direct write into `crm.*`.
- **Fail-closed ambiguity.** When evidence resolves to more than one candidate,
  the system records the ambiguity and stops. It never picks one.

### 5.1 Migration promotion — the one bulk carve-out

**[V2 DECISION]**, approved 2026-09-21.

§5 says promotion is an operator command and that nothing promotes on a timer, a
threshold or a similarity score. The **migration** promotion of historical evidence is
the single carve-out, and it is narrow enough that the rule above still holds in
substance: it never resolves an identity, so there is no judgement for an operator to
be deprived of.

It may create exactly two things, and only by **direct transcription** of a recorded
observation:

- a `crm.contact_point`, from a `contacted_address` assertion — the channel, and only
  the channel (§2.5);
- a `crm.organization`, from an `organization_name` assertion whose folded name is
  unique in the evidence.

It may never create a `person`, an `affiliation`, an `organization_relationship`, an
`address`, an `opportunity` or any participant, and it may never merge anything.

**The conservative identity defaults it applies.**

| Evidence | Resolution |
|---|---|
| A recognised role local part — `ventas@`, `contacto@`, `compras@`, `info@` and their kin | `contact_point` with `usage = 'shared_mailbox'`. An organization or shared mailbox, **never a person** |
| Anything else | `contact_point` with `usage = 'unattributed'`. **Unknown remains unknown** |
| A named personal address on a public mail domain | still `unattributed`; the public domain implies **no organization** |
| Two or more observed organization names that fold to the same key | **never merged, and never promoted separately.** All members go to review together |
| Anything that cannot be classified at all | review |

Four properties make the carve-out safe, and each is asserted by the migration rather
than asserted about it:

1. **No `crm.person` is ever created.** The migration evidence records no display name
   for anybody, so a person could only be derived from an address local part — an
   inference about a real human, not an observation. The count is checked inside the
   transaction and a non-zero value rolls the promotion back.
2. **No contact point is attached to an organization.** §2.2 makes a domain a routing
   hint and never an identity key on its own, so a role address is not joined to an
   organization because it shares its mail domain.
3. **A similarity score never promotes anything.** Folding two names to one key is only
   ever a reason to *stop* and ask, which is §5's fail-closed ambiguity rule applied
   rather than bypassed.
4. **Everything created is `machine_proposed`**, and carries `actor_kind = 'migrator'`
   in its domain event. No operator is impersonated, and nothing is confirmed truth
   until an operator confirms it.

**Organization `kind` under this carve-out.** §2.1 leaves the closed list of kinds
`[OPEN]` and the evidence records no kind, so a migrated organization takes
`kind = 'unknown'` — an explicit absence marker, not a classification. When the closed
list is decided, these rows are reclassified by the migration that introduces it.

## 6. Worked examples

| # | Situation | Representation |
|---|---|---|
| 1 | A researcher works at two universities and uses one personal Gmail address | one `person`; two `affiliation` rows with their own validity; one `contact_point(usage=personal, person=P, organization=NULL)`. Inbound mail resolves address → person → both affiliations. No duplicate channel row. |
| 2 | A named laboratory head at an institution, no address known | one `person`, one `affiliation(P, I)`, zero contact points. An opportunity may list P as a participant (`role = end_user`). Campaigns cannot include this person: no channel. |
| 3 | `compras@universidad.example` used by the whole university | one `contact_point(usage=shared_mailbox, person=NULL, organization=root)`. Global uniqueness means one block target, one prior-contact fact, one resolution target. Which faculty a given thread concerns lives on the opportunity and activity, not on the channel. |
| 4 | A faculty and its laboratory both use `contacto@facultad.universidad.example` | one contact point whose `organization_id` is the faculty (the common ancestor of the units that share it). The laboratory is a child organization row; the domain is `shared`. |
| 5 | A distributor that sells to OrigenLab and also buys from it | one organization; two `organization_relationship` rows (`supplier`, `customer`) overlapping in time. Marketing campaign policy decides inclusion explicitly, with a recorded reason — it is never resolved by guessing which role is "primary". |
| 6 | A lead with a known person but unknown employer | `opportunity(stage=lead, organization_id=NULL)` plus `opportunity_participant(person=P, role=end_user, is_primary)` — passes the existence rule. `qualified` and quote creation are refused until an organization is set. |
| 7 | A person is both laboratory director and purchasing contact at one institute | two current `affiliation` rows for the same `(person, organization)` pair with different `role_title`. Allowed — the uniqueness rule is per role, not per pair. |
| 8 | An inbound address on a tender, sender and institution unknown | `opportunity(stage=lead, organization_id=NULL)` with one participant `(person=NULL, contact_point=CP, role=purchasing)`. When the sender is identified, `link_participant_person` sets `person_id` on that same row; `qualified` still waits for an organization. |
| 9 | One person is technical contact and quotation recipient; purchasing is a shared mailbox | three participant rows on one opportunity: `(P, role=technical, is_primary)`, `(P, role=quote_recipient, is_primary)`, `(person=NULL, contact_point=compras@universidad.example, role=purchasing, is_primary)`. Concurrent roles for one person are allowed; primaries are per role. |
| 10 | A faculty laboratory receives equipment on campus and is billed through the university's central office | two `address` rows: `(organization=laboratory unit, site_label=laboratory)` and `(organization=root, site_label=central office)`. The revision names the first as `delivery_address_id` and the second as `billing_address_id` and freezes both into its party snapshot at approval. A later move of the laboratory supersedes the first row; the sent PDF does not change. |
| 11 | An unknown address writes asking for a price on a Hielscher ultrasonic homogenizer | `opportunity(stage=lead, organization_id=NULL)`; one participant `(person=NULL, contact_point=CP, role=purchasing)`; `opportunity_organization(Hielscher, role=mentioned, machine_proposed)` — the approved-brand lookup may name Hielscher but may not decide its part, so an operator confirms the `manufacturer` row; `opportunity_interest(manufacturer=Hielscher, model_text='UP200Ht')`; `opportunity_evidence(message=M, relation=origin)`. **Hielscher is not a prospect, not a customer and not the requesting institution.** The case has no requesting institution and cannot reach `qualified` until an operator names one |
| 12 | The same message names the sender's university; the operator recognizes it | `set_requesting_institution(case, university)` in one transaction: `opportunity_organization(university, role=requesting_institution, confirmation=confirmed, confirmed_by=O)` and `opportunity.organization_id = university`, plus `opportunity_evidence(assertion=A, relation=supports_requesting_institution)`. Hielscher's `manufacturer` row is untouched. No `prospect` relationship is opened for anyone — that is a separate act |
| 13 | A case at `lead` has had no activity for eleven months | it is still `lead`. The dashboard shows *sin actividad hace 334 días*, computed at read time. Closing it is `abandon_opportunity(case, reason)` by an operator; without that act no row changes and no event exists (§3.4) |
| 14 | A distributor that supplies OrigenLab asks to buy a unit for its own laboratory | the distributor's `supplier` relationship is untouched. `set_requesting_institution` is refused until the operator supplies a justification; with it, one `opportunity_organization(distributor, role=requesting_institution, confirmation=confirmed, confirmed_by=O)` carries `supplier_exception_reason`, and the triple can never be rewritten. The case card shows *proveedor registrado* **and** *solicitante — excepción justificada*. No marketing permission and no `prospect` relationship follow |

## 7. Table inventory — the reviewed 61-table foundation

Seven private schemas. **60 application tables** — 33 reviewed after the
external CRM benchmark, the three of §7.1, the one of §7.2, the four of
§7.3, the four of §7.4, the five of §7.5 and the one of §7.6 — the current
reviewed foundation
([`ARCHITECTURE.md`](ARCHITECTURE.md) §13), not a permanent budget: a table
is added only when a relational invariant proves it necessary, removed when
nothing needs it, and every change is recorded here. The current count is derived: the one list of table names is `supabase/tests/010_inventory.sql`. Numbers are stable
identifiers, so the two D0.3 additions are appended as 31 and 32, and the
Slice 0 / M10c reply table as 33, the commercial case as 34–36, the
campaign safety block as 37, the shared sign-in tables as 38–41 and the
campaign-content archive and CRM authoring tables as 42–45 and the catalog
1a tables as 50–54 (46–49 are not assigned by this change), rather
than renumbered into their schema blocks.
Supabase-managed `auth`, `storage`, `pgmq` and migration-metadata tables are
outside this count and outside this inventory.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 1 | `crm.organization` | canonical actor or unit | merge target confirmed; unit has a parent; no cycles |
| 2 | `crm.organization_domain` | domain ↔ organization with scope | at most one exclusive owner per domain |
| 3 | `crm.organization_relationship` | time-bound roles | the same role may not overlap itself in time |
| 4 | `crm.external_identifier` | RUT, ChileCompra codes, Drive ids, V1 ids | `(scheme, value_norm)` unique; exactly one typed FK subject |
| 5 | `crm.person` | canonical natural person | merge target confirmed |
| 6 | `crm.affiliation` | person ↔ organization over time | no overlapping validity for the same `(person, organization, role)`; concurrent distinct roles allowed |
| 7 | `crm.contact_point` | one normalized channel | `(kind, value_norm)` globally unique; usage shape checks; no consent column |
| 8 | `crm.opportunity` | lead → outcome lifecycle; the only owner of `won`/`lost` | organization **or** ≥1 current participant; no person or contact-point column; organization required from `qualified`; closed transition table |
| 9 | `crm.task` | follow-up with a due date | `done ⇔ completed_at IS NOT NULL` |
| 10 | `crm.activity` | operator-relevant interaction, optional message link | append-only; `(message_id, opportunity_id)` unique |
| 11 | `crm.domain_event` | the single audit stream | closed `event_type`; `payload_version`; validated payload; no UPDATE, no DELETE |
| 12 | `crm.quote` | numbered offer for one opportunity | a minted number is unique; a printed historical number is unique per opportunity (§3.5); the opportunity has an organization |
| 13 | `crm.quote_revision` | immutable priced snapshot with its party snapshot | frozen once approved, party snapshot included; one open revision per quote; stored totals reconcile; snapshot NOT NULL and validated from `approved`; a `historical_import` revision is one document, immutable, sent or void (§3.5) |
| 14 | `crm.quote_line` | items, logistics, fees, discounts with their own currency and FX | principal items carry the import expenses, several sharing them by cost (`20261021200000`); a logistics allocation target is an item line |
| 15 | `comms.mailbox` | provider account, permissions, sync cursor | address unique; at most one production sender |
| 16 | `comms.message` | provider message evidence | `(mailbox_id, provider_message_id)` unique; `send_attempt_id` unique |
| 17 | `comms.message_participant` | from/to/cc addresses with optional resolution | `(message_id, role, address_norm)` |
| 18 | `comms.attachment` | MIME part metadata and Storage reference | `(message_id, part_index)`; `sha256` present when stored |
| 19 | `outbound.send_control` | global kill switches | single row `id = 1`; both flags default false; every change carries a reason |
| 20 | `outbound.campaign` | lifecycle, budget, policy, approval, frozen content (subject, preheader, bodies), frozen audience criteria, the eligibility policy version and the audience fingerprint | status machine; budget serialized by a row lock; content changes only while `draft` (trigger); from `audience_frozen` onward `subject`, `body_text`, `content_sha256`, `content_frozen_at`, a versioned `audience_criteria` object, `audience_policy_version` and `audience_sha256` are all present and never rewritten (trigger `campaign_freeze_facts_write_once`), and the campaign never returns to `draft` — a changed campaign is a new draft and a new freeze; internal planning (`planned_for_date` in America/Santiago, optional `planned_for_at` in UTC, `planning_version`) moves only while `draft` or `audience_frozen`, never with a status change (trigger `campaign_planning_guard`), and schedules nothing |
| 21 | `outbound.campaign_recipient` | frozen audience, state, every exclusion reason, immutable recontact override; the write-once snapshot (inclusion, reasons, notes, relevance with its evidence and date, identity review, W12 recontact decision, campaign version, content fingerprint, policy version) | `(campaign_id, address_norm)` unique; a snapshot row is inserted only while its campaign is `draft`, never rewritten in its snapshot columns — `recontact_review` and the override triple included — and never deleted (trigger `campaign_recipient_snapshot_guard`); on a snapshot row the override triple is set exactly when `recontact_review` approves, and an approval lifts `prior_contact` only ([`WORKFLOWS.md`](WORKFLOWS.md) §W12); `(campaign_id, content_sha256, policy_version)` references its campaign's freeze; `excluded ⇔ cardinality(exclusion_reasons) > 0`, drawn from the closed vocabulary of [`WORKFLOWS.md`](WORKFLOWS.md) §1.4, never NULL; relevance is `evidenced` or `sin_informacion`, never a score and never a permission |
| 22 | `outbound.send_attempt` | the only send ledger, marketing and transactional | minted RFC 822 id unique; at most one open attempt per address |
| 23 | `outbound.contact_control` | purpose-scoped `block` / `prior_contact` / `cooldown` | `(scope, value_norm, kind, purpose)` unique; `block.purpose ∈ {all, marketing}`; `prior_contact` and `cooldown` ⇒ `marketing` only; `prior_contact` never deleted, never expires; an unsubscribe (`reason = unsubscribe`, or any block a «BAJA» was linked to) never updated or deleted — no re-subscription; written only through `outbound.add_contact_control`; truth table in [`WORKFLOWS.md`](WORKFLOWS.md) §1.6, «BAJA» in §W10 |
| 24 | `evidence.source_record` | acquired external record and migration manifests | `dedupe_key` unique; supersession chain; quarantine flag |
| 25 | `evidence.assertion` | typed observation with resolution | `(source_record_id, kind, value_norm)`; closed `kind`; an `unsubscribe_request` is written only by `outbound.add_contact_control` and resolves to its `contact_control` — or stays `unresolved` while held for review, blocking its exact address from marketing, until that function decides it once — resolved to its control, or (admin, pending holds only) dismissed as `rejected`, which may still be confirmed later; a confirmed request is never dismissed; otherwise never changed. The mail triage (ARCHITECTURE.md §8, D2) inserts `message_triage` (one per message and classifier version, `value_norm = triage:v<N>`), `product_mention`, and versioned `delivery_failure` rows as machine evidence and never resolves them; only a single-recipient Batch-A no-such-user `delivery_failure` may feed the closed-list global `invalid_address` block |
| 26 | `catalog.product` | manufacturer model, its Spanish content, specs and physical data | `(manufacturer_organization_id, model_number)` unique **and** `(manufacturer_organization_id, model_key)` unique, where `model_key = upper(model_number` with whitespace, `-`, `_`, `.`, `/` removed`)` (generated; the database decides, not the API); `product_kind` closed; `content_origin ∈ {import, machine, operator}`; a confirmation names its operator and time together; `version` for optimistic concurrency; never deleted (`active = false` retires it) |
| 27 | `catalog.supplier_product` | supplier price observation | append-only; `(supplier_organization_id, product_id, as_of, price_kind, min_qty)` unique, nulls not distinct; closed `price_kind`; `discount_pct` in [0, 1) |
| 28 | `procurement.notice` | ChileCompra notice head and history | `codigo_externo` unique; `disappeared_at` for withdrawal |
| 29 | `platform.operator` | auth user → role and status | auth uid unique; `role ∈ {admin, sales, viewer}`; the runtime API role only reads it — created and changed by the migrator roster tools (`20260928192000`) |
| 30 | `platform.command_receipt` | command idempotency | `(operator_id, idempotency_key)`; digest mismatch → 409 |
| 31 | `crm.address` | one structured postal location of one organization | typed `organization_id` NOT NULL; structured fields canonical; supersession chain; never edited or deleted; no billing / delivery / default flag |
| 32 | `crm.opportunity_participant` | human roles on one opportunity | person and/or contact point; closed `role`; one current primary per role; no overlap for the same subject and role; person ↔ contact point validated |
| 33 | `outbound.campaign_reply` | reply attribution for one frozen audience — the classifier's proposed class and the operator's recorded verdict | one row per `comms.message`; the reply never crosses campaigns (`(recipient, campaign)` FK); closed `proposed_class` and `operator_class`; the operator verdict triple is all-or-none; **never a writer of `campaign_recipient.state`** |

Counts by the first 33: `crm` 16, `comms` 4, `outbound` 6, `evidence` 2,
`catalog` 2, `procurement` 1, `platform` 2 — **33**.

### 7.1 The commercial case (§3.6) — built, and written by six commands

Approved and built 2026-09-22. Three tables, all in `crm`, numbered 34–36.
`supabase/tests/010_inventory.sql` and `supabase/scripts/verify_chain.sh`
assert **36** and `crm` **19**, moved in the same change as the migration that
creates them. The commands that write them arrived on 2026-09-22 and added **no
table**: the inventory is unchanged at 36. All three are still **empty**,
because the boundary is unreachable from any browser and nothing real has been
decided through it.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 34 | `crm.opportunity_organization` | what one institution is **to one case** | closed `role`; the machine may only propose `mentioned`; at most one current `requesting_institution` per case; `requesting_institution` ⇒ `confirmed` with a named operator; a current supplier / manufacturer ⇒ the all-or-none supplier-exception triple, never rewritten; no overlap for the same `(case, organization, role)`; never deleted; writes no `organization_relationship` |
| 35 | `crm.opportunity_interest` | what the case is seeking | ≥1 of product, manufacturer, model text; product and manufacturer agree; `quantity > 0`; withdrawal is a reason-bearing pair; **no money column** |
| 36 | `crm.opportunity_evidence` | why the case believes what it believes | exactly one typed subject among source record / assertion / message / notice; closed `relation` including `contradicts`; one link per `(case, subject, relation)` while linked; append-only |

Counts by schema: `crm` 19, `comms` 4, `outbound` 6, `evidence` 2,
`catalog` 2, `procurement` 1, `platform` 2 — **36**.

### 7.2 The campaign safety block — built 2026-09-27

One table, in `outbound`, numbered 37 (`20260928100000_slice5_campaign_block`).
A pause needed its own relation: `outbound.campaign.status = 'paused'` had no
command and nothing enforced it, a status can be moved by the (unbuilt) status
machine, and a pause must carry who decided it and why, survive every status
change and be lifted only by an explicit, evented decision.
`supabase/tests/010_inventory.sql`, `supabase/scripts/verify_chain.sh` and
`supabase/scripts/replay_evidence.sh` assert **37** and `outbound` **7**.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 37 | `outbound.campaign_block` | an admin's safety block on one campaign, on every campaign, or on a V1 campaign known only by its key — the pause every campaign boundary is refused by ([`WORKFLOWS.md`](WORKFLOWS.md) §W13) | closed `scope` with a matching target shape; mandatory reason; at most one active block per target; placed only by an active admin (or a migration, as the owner) and lifted only by an active admin with a reason (trigger `campaign_block_guard`, checked against `platform.operator`); placement write-once, lift exactly once (`version` 1 → 2), immutable afterwards, never deleted; **no expiry column**; while active, `outbound.campaign_hold_guard` refuses freeze, approval, activation, dry-run/approval events, reservation and marketing attempt creation or dispatch, and `outbound.marketing_contact_refusals` reports it; placing or lifting one writes no other table |

Counts by schema: `crm` 19, `comms` 4, `outbound` 7, `evidence` 2,
`catalog` 2, `procurement` 1, `platform` 2 — **37**. The migration seeds one
row: the September wave-2 incident hold (`legacy_campaign`
`septiembre18-2026-wave2`, reference `incident_hold_september_2026`), active,
placed by the migration.

### 7.3 Shared Workspace sign-in with operator profiles — built 2026-09-28

Four tables, all in `platform`, numbered 38–41
(`20260928180000_slice1_shared_workspace_operator_profiles`, then
`20260928190000_slice1_principal_pinned_google_subject` and
`20260928191000_slice1_revocable_profile_sessions`). One Google
Workspace account is used by several people, so **the Google identity and the
person acting are two facts in two relations**: signing in with Google proves
the account (a *principal*) and grants nothing; the person is the
`platform.operator` chosen on a profile screen and proven by their own PIN,
which the API verifies. The operator is still the only thing any command
authorizes or attributes to (`crm.domain_event.actor_operator_id`,
`platform.command_receipt.operator_id`), so nothing downstream changes.

`platform.operator` (#29) gains `sign_in_kind`: `google_account` (today's
operator, reached by signing in with its own address, which is still
required) or `shared_profile` (reached only through a profile, **with no
address at all** — no invented or duplicate mailbox represents a person). The
kind never changes in place, so individual Google accounts can be added later
beside the shared one without touching a profile. A principal's address can
never also be an operator's address (both directions are refused by trigger).

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 38 | `platform.auth_principal` | an external sign-in identity (one Google account), its principal-wide PIN throttle and the one PIN attempt in flight through it | `(provider, email_norm)` unique; the pinned Google account — `provider_issuer` (canonical `https://accounts.google.com`) and `provider_subject`, set together or not at all, `(provider, provider_subject)` unique — required by the API in production and set only by the migrator roster tool; never an operator's address; `version` bumps on any address, issuer, subject or status change; the attempt record (`pin_attempt_id`, `_xact`, `_operator_id`, 32-byte `_nonce`) is all set or all null, written only by the two PIN-attempt functions, and never bumps `version` |
| 39 | `platform.operator_profile` | a `shared_profile` operator selectable from one principal, its PIN and its per-profile throttle | the composite key `(operator_id, 'shared_profile')` → `platform.operator (id, sign_in_kind)` admits no other kind; `(principal_id, profile_key)` unique; `pin_hash` must be an Argon2id PHC string, so a plaintext PIN cannot be stored, and is the one column the runtime role cannot read (`20260929100000`); `version` bumps on any PIN, link, key or status change, never on a throttle update; `home_filter` `todo`/`llamadas`/`cotizar`/`prospectar` or null (the view the profile opens on, `20261111100000`; `prospectar` = «Llamadas», `20261221100000`), written only by the roster tool, readable by the API, outside the version bump |
| 40 | `platform.auth_event` | the append-only authentication audit: profile selected, refused, a profile or a whole principal locked, cleared, logout, and a migrator's early lockout clear (`lockout.cleared`) | closed `event_type` and closed `refusal_reason` (no free text, so no PIN can be recorded), the reason carried by every refusal and by the failure that started a lock; principal id and address recorded as a pair; append-only (`platform.reject_mutation`); the four PIN outcomes (`profile.selected`, `profile.selection_refused`, `profile.locked`, `principal.locked`) are written only by `platform.finish_pin_attempt`, exactly one per attempt, and `lockout.cleared` only by the migrator tool — each accepted only from a member of `origenlab_owner`, never from the runtime role (trigger `auth_event_actor_guard`, `20260928193000`, `20260929100000`) |
| 41 | `platform.auth_session` | one dashboard session — a shared sign-in (a principal, and the profile selected through it) or an operator's own Google account — so logout and «Cambiar perfil» can revoke it | `token_hash` is a 32-byte keyed HMAC of the cookie's random identifier — never the identifier; lifetime at most seven days; `sign_in_kind` `shared_profile` (principal required, `operator_id` → `platform.operator_profile`) or `google_account` (no principal, no profile, `(account_operator_id, sign_in_kind)` → `platform.operator (id, sign_in_kind)`); a request is served only while its row is neither revoked nor expired (database clock); selecting or clearing a profile revokes the row and inserts its successor with the same `expires_at`; identity, kind, principal, operators and issue time immutable, `expires_at` only ever moves earlier, a revocation (closed reason: `logout`, `profile_selected`, `profile_cleared`) is final (trigger `auth_session_guard`); the runtime role never deletes — the migrator prunes |

`platform.operator`'s own `version` now also bumps on any role, status or
address change **whoever writes the row**. A signed session carries the
operator's, the profile's and the principal's `version` and is re-checked on
every request, so a role, PIN or status change ends every session it affects.
The runtime API role reads all three tables — `operator_profile` column by
column, never `pin_hash` — and appends the `profile.cleared` and
`session.logout` audit events. A PIN is decided only by the SECURITY DEFINER
pair `platform.begin_pin_attempt` / `platform.finish_pin_attempt`
(`20260929100000`, ARCHITECTURE.md §6.2), which compare a proof bound to a
one-use attempt with the stored verifier and themselves write the verdict,
the counters, the lock and the one audit event; the runtime role cannot
declare a success, write a throttle column, or write a principal, a profile
link or a PIN hash — provisioning runs as the owner through
`apps/api/scripts/profile_roster.py`. The worker has no privilege on any of
them. No names, principals, profiles or hashes are seeded by the migration.
`supabase/tests/010_inventory.sql`, `supabase/scripts/verify_chain.sh` and
`supabase/scripts/replay_evidence.sh` assert **41** and `platform` **6**;
`supabase/tests/073_shared_workspace_profiles.sql` and
`074_revocable_profile_sessions.sql` prove the invariants.

`platform.auth_session` (#41) makes every dashboard session revocable: a
shared sign-in's (`sign_in_kind = 'shared_profile'`) and, since
`20260928195000`, an operator's own Google account's
(`sign_in_kind = 'google_account'`, naming the operator in
`account_operator_id`). The runtime role reads and inserts rows and may set
only `revoked_at` / `revoked_reason`; it deletes nothing (no runtime role holds
`DELETE` anywhere), so ended rows are pruned by the migrator
(`apps/api/scripts/profile_auth_admin.py prune-sessions`).

Counts by schema: `crm` 19, `comms` 4, `outbound` 7, `evidence` 2,
`catalog` 2, `procurement` 1, `platform` 6 — **41**.

### 7.4 Campaign-content archive and CRM authoring — built 2026-09-30

Four tables — two in `outbound` and two in `crm` — numbered 42–45
(`20260930120000_slice6_campaign_content_archive_and_crm_authoring`).
`supabase/tests/010_inventory.sql` and `supabase/scripts/verify_chain.sh`
assert **45**, `crm` **21** and `outbound` **9**.

**Lifecycle columns on existing tables.** The migration also adds soft-removal
and soft-archive columns to five existing CRM tables rather than separate
history tables: `crm.organization` gains `archived_at / archived_by_operator_id / archive_reason`
(all-or-none triple); `crm.person` gains `title`, a `status` vocabulary
(`active / inactive / archived`) and the same archive triple; `crm.contact_point`
gains `status` (`active / inactive`), `version`, `note`, `deactivated_at` and
`deactivated_by_operator_id`; `crm.organization_domain` and `crm.external_identifier`
each gain a soft-removal triple (`removed_at / removed_by_operator_id / remove_reason`,
all-or-none). Never-deleted triggers protect `crm.organization_product_line`
(never physically deleted; closed by `valid_to`).

**Domain event vocabulary rewrite.** The `crm.domain_event_is_valid` CHECK function
is replaced to add the `note` aggregate kind (`note.created`, `note.revised`,
`note.archived`) and new event types for the lifecycle mutations:
`person.updated / archived / restored`, `contact_point.updated / deactivated`,
`organization.updated / archived / restored / identifier_added / identifier_removed / domain_added / domain_removed / domain_restored / product_line_linked / product_line_unlinked`,
and `assertion.supplier_candidate_confirmed / rejected`.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 42 | `outbound.campaign_content` | immutable archive of one campaign's frozen HTML and plain-text bodies, keyed by the campaign's `content_sha256` | owned by `origenlab_owner`; INSERT-only (trigger `campaign_content_immutable`); `(campaign_id, content_sha256)` unique; no address or personal data columns; api and worker may SELECT |
| 43 | `outbound.campaign_content_message` | per-send-attempt content snapshot linking a send attempt to the archived content | belongs to exactly one `campaign_content`; one row per `send_attempt_id`; INSERT-only through the same owner guard; api and worker may SELECT |
| 44 | `crm.note` | operator-authored annotation on any CRM object — person, organization, case, contact point, product | body, author and subject are immutable once written (trigger `crm.note_guard`); archiving advances `version` by exactly one and is final; never deleted; a revision chains to a root note; api may INSERT and archive (column-level UPDATE: `status`, `archived_at`, `archived_by_operator_id`, `archive_reason`, `version`); a note may be a typed «Llamada» record (`note_kind`, `call_outcome`, `call_next_step`, `occurred_at`, `call_next_at`, `call_reason`, `qualification` — §7.17, frozen after insert) |
| 45 | `crm.organization_product_line` | links one organization to one product-line label — the brands and equipment families it handles | closed product-line vocabulary; at most one active link per `(organization_id, product_line)` (partial unique index excludes soft-removed rows); unlinked by setting `valid_to` (never deleted; trigger refuses DELETE); api may INSERT and unlink (column-level UPDATE: `valid_to`, `unlinked_by_operator_id`, `note`, `updated_at`) |

### 7.5 Catalog 1a — products, images, supplier terms, exchange rates, cost parameters, document lines

Built locally 2026-10-05 by `20261005134832_slice7_catalog_products_suppliers.sql` and
`20261005140628_slice7_catalog_pricing_inputs_document_lines.sql`. Not applied to any
database other than disposable test clusters. Five tables, numbered 50–54; #26, #27 and #44
change as above.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 50 | `catalog.product_image` | one product photo in the private `catalog` Storage bucket | `(storage_bucket, storage_path)` unique; bucket is always `catalog`; `status ∈ {proposed, confirmed, hidden}`; never deleted (hide it); a machine-proposed image has no creating operator; api may INSERT and update ordering, caption, status |
| 51 | `catalog.supplier_terms` | commercial terms of one supplier organization | one row per supplier; `currency ∈ {EUR, USD, CLP}`; `route` closed; discount in [0, 0.99], packing in [0, 0.5]; never deleted; `version` for concurrency |
| 52 | `catalog.fx_rate` | pricing exchange rate, CLP per unit of USD or EUR | append-only; one Banco Central row per day, currency and provider; a manual row names its operator and reason; the newest manual row wins for its day, else the Banco Central row. Display-only rates in `v2/fx_rates.py` stay separate (a fetched mindicador USD/EUR is also written through here) |
| 53 | `catalog.cost_parameter` | costing parameter history | append-only; closed `key`; exactly one of `value_numeric` / `value_json`; `(key, valid_from)` unique; five public keys seeded with no operator |
| 54 | `evidence.document_line` | one line of a quote document, as extracted and cross-checked | `(source_record_id, line_no)` unique; never deleted; inserted never reviewed; only a disputed line may become reviewed, changing only quantity, prices, optional flag and the review fields (trigger `document_line_review_guard`) |

Domain events added: `product.updated`, `product.content_confirmed`, `product.image_added`,
`product.image_updated`, `product.cost_recorded`, `organization.supplier_terms_set`,
`fx_rate.recorded`, `cost_parameter.set`, `source_record.document_line_reviewed`; aggregate kinds
`fx_rate` and `cost_parameter`. An event names a cost parameter's key and never its value, and a
product cost event carries no price.

### 7.6 Mail triage review — built 2026-10-06

The mail triage (ARCHITECTURE.md §8, D2) proposes a reading of each captured email as an
`evidence.assertion` of kind `message_triage`; a person decides what it was worth.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 55 | `evidence.triage_review` | a person's verdict on one mail-triage reading | append-only (no UPDATE or DELETE grant); `verdict ∈ {approved, corrected, rejected}`; `corrected` is non-empty exactly for `corrected` and holds only `class`, `stage`, `intent`, `products`; a note is never blank; the latest row per assertion is its current verdict |

Domain event added: `assertion.triage_reviewed` (aggregate `assertion`). A verdict moves no case:
«Aprobar» on a stage suggestion runs `advance-case-stage` afterwards, which records its own event.

### 7.7 A case's documents — built 2026-10-12

A person attaches to a case the documents that close it — today its purchase order (OC), from the
computer or copied from a case email — with the quote revision it closes when known.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 56 | `crm.opportunity_document` | a document attached to a case (its purchase order, or a tender's anexo since §7.11, or our order to the supplier since 2026-12-06) | `kind ∈ {purchase_order, tender_annex, supplier_order}`; bytes in the private bucket `crm-documents` under `opportunities/<case>/<sha256>.<pdf\|jpg\|png\|docx\|xlsx\|doc\|xls>`; `source ∈ {upload, email}` and `email` ⇔ the captured message (`source_record_id`); one live copy of the same bytes per case; never deleted or rewritten — removal sets `removed_at`, its reason and who, once |

Domain events added: `opportunity.document_attached` and `opportunity.document_removed` (aggregate
`opportunity`). Attaching changes no case column and takes no case version; a win is still only
`record_case_won`.

### 7.8 Catalog documents in Drive — built 2026-10-13

Where a product's own data sheet, or a supplier's price list, lives in Google Drive. Only the
Drive file id is stored; the dashboard opens the file in Drive (no bytes through the API or the
proxy). A price list carries dealer costs, so the API leaves it out for the viewer role.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 57 | `catalog.product_document` | a Drive file documenting the catalog | `kind ∈ {datasheet, price_list}`; `datasheet` ⇔ `product_id`, `price_list` ⇔ `supplier_organization_id`; a Drive-shaped `drive_file_id`, once per subject; `source ∈ {drive_manifest, operator}` with the manifest in `origin_source_record_id`; never deleted — a superseded file is retired (`status`) |
| 58 | `evidence.subject_memory` | running machine memory per case, institution or person | append-only; `subject_kind ∈ {opportunity, organization, person}`; `subject_id` carries NO FK (rebuildable projection rule); version ≥ 1; `memory` JSONB must be an object; unique `(subject_kind, subject_id, version)`; `origenlab_worker` insert+select, `origenlab_api` select; RLS enabled, not forced |

Domain events added: `product.document_recorded` / `product.document_retired` for a data sheet
(aggregate `product`) and `organization.price_list_recorded` / `organization.price_list_retired`
for a price list (aggregate `organization`).

### 7.9 The Cotizador's authored quotes — built 2026-10-15

Migration `20261016100000_slice7_quote_authoring.sql`. **No new table** (the inventory stays 54);
three tables gain columns, two triggers guard them, one CHECK gains keys and one gains two events.
Every column below is nullable or defaulted, so historical and imported rows carry none of them.

**`crm.quote_line` — what the engine needs** (#14):

| Column | Meaning |
|---|---|
| `item_type` | item lines only: `equipment`, `accessory`, `consumable`, `spare_part`, `service`, `other` — the product's kind, or chosen for a free line |
| `expense_method` | logistics and fee lines only: `dhl_calc`, `profile` or `manual` — where the amount came from |
| `calc_inputs` | JSON object: the inputs a `dhl_calc` amount was computed from, so it can be explained and re-run |
| `supplier_organization_id` | FK to `crm.organization`: the supplier the unit cost was quoted by, when known |
| `cost_observation_id` | FK to `catalog.supplier_product`: the observation the unit cost came from, when one was used (a cost typed at approval is recorded as a `negotiated` observation and linked here) |
| `line_note_es` | free Spanish note printed under the line; never blank |

**`crm.quote_revision` — printed conditions and pricing choices** (#13):

| Column | Meaning |
|---|---|
| `terms_extra` | JSON array of extra printed conditions, each `{label_es, text_es}`; default `[]` |
| `warranty_terms_es`, `delivery_place_es`, `installation_terms_es`, `client_notes_es` | the printed conditions (`delivery_terms` and `payment_terms` already existed) |
| `validity_days` | 1–365, or NULL (the `quote_default_validity_days` parameter applies, and 30 days when that is unset or not an integer from 1 to 365); `valid_until` is set at approval |
| `expense_method` | `dhl_calc` \| `profile` (default) \| `manual` — how import expenses were obtained |
| `expense_allocation_mode` | `principal` (default: every expense on the principal item; several marked principal items share them by cost) \| `proportional_cost` (spread by cost) |
| `principal_rule` | `highest_cost_imported_equipment` (default) \| `first_eur_equipment_over_threshold` \| `manual` |
| `fx_override_reasons` | JSON object keyed by currency, `{"EUR": {"reason": "…", "clp_per_unit": "1012.50"}}` (synthetic): why the operator replaced the Banco Central rate **and the rate itself**, so it survives a draft with no line in that currency. There is no per-revision FX table |

**Principal rules.** The principal is the item that carries the import expenses.
`highest_cost_imported_equipment` takes the equipment line with the highest unit cost in CLP among
the imported ones (ties go to the lower line number); `first_eur_equipment_over_threshold` takes
the first equipment line costed in EUR above the `principal_threshold_eur` parameter; `manual`
takes the line the operator marked `is_principal` (and is the only rule under which a line may be).

**Expense methods.** `profile` is the Plantilla's flat amounts, four lines taken from the
`profile_*` parameters (freight, customs agent, duties and customs, local transport). `dhl_calc`
computes them from weights and dimensions against the DHL Express Chile 2026 import card, per
supplier group, and falls back to the profile with a warning when an input is missing. `manual`
takes the operator's own lines. Profile and DHL expenses exist only when at least one line ships
from abroad.

**Two triggers** (both `SECURITY INVOKER`, so the database keeps these true whatever the code does):

- `crm.quote_line_authored_draft_only` — a line is inserted, changed or deleted only while its
  revision is an **authored draft**; a line never moves to another revision; and within one
  revision every line costed in the same currency carries the **same** `(fx_rate, fx_as_of,
  fx_source)` — one rate per currency. `origenlab_api` therefore has DELETE on lines (a save
  replaces them all), and a line can no longer be changed on an approved, sent, void or
  historical revision.
- `crm.quote_revision_authored_frozen` — once an authored revision is `approved`, `sent` or
  `void`, only these change: `status` approved → sent and approved | sent → void, the sending
  evidence once (on approved → sent), `pdf_sha256` once while approved, supersession once,
  `version` and `updated_at`. Every other column — totals, party snapshot, printed and pricing
  columns, recipient, validity — is frozen, and such a revision is never deleted. (The sent-evidence
  CHECK demands empty sending columns on a non-sent authored row, so an authored `sent` revision is
  answered by a new revision, not a void.)

**Events.** `quote_revision.opened` (a revision created, by `create-quote` or
`create-quote-revision`; payload names the quote, the revision number and, on a copy, its source)
and `quote_revision.draft_saved` (payload: item count and the **net** — the client-facing figure;
never a cost, price or margin). Approval and void write the existing `quote_revision.transitioned`,
approval's supersession the existing `quote_revision.superseded`, and each negotiated cost
`product.cost_recorded`.

**New `catalog.cost_parameter` keys** (seven; the CHECK lists them, `set-cost-parameter` sets them):
`quote_number_seed` (number; set by an admin only — any other role is refused 403
`role_may_not_set_numbering`) and the printed defaults `quote_default_delivery_terms`,
`quote_default_payment_terms`, `quote_default_warranty`, `quote_default_delivery_place`,
`quote_default_installation` (text, sent as `value_text`) and `quote_default_validity_days`
(number; an integer 1–365, else 30 days applies). The engine also reads keys that already existed (§7.5): the four
`profile_*_clp` amounts, `principal_threshold_eur`, the five `default_markup_*`, `margin_target_min` /
`margin_target_max`, `price_deviation_warn_pct`, `iva_rate` and the nine DHL parameters.

**Numbering.** There is no numbering table. A new quote's number is `NNNNN-YY` (five-digit serial,
Santiago two-digit year) where the serial is

    next = max(quote_number_seed, highest known serial + 1)

skipping every serial already known and **1500** (reserved, skipped — not refused). "Known" is every
`crm.quote` number, whatever its origin, plus the numbers the Gmail readings proposed from sent
mail — but a **mail-proposed number counts only within 200 of the highest CRM serial or the seed**
(whichever is higher): the proposals are regex hits on attachment file names of every captured
message, inbound too, so a supplier's «CN 90210» must not become the counter. Serials stop at
**99999**: past it the command is refused (`quote_numbering_exhausted`), and a seed that is not an
integer from 1 to 99999 is refused too. With no seed set, creating a quote is refused
(`quote_numbering_not_configured`). Minting takes a transaction-scoped advisory lock and the unique
key on `quote_number` is the backstop. Revision 1 prints the number itself; revision 2 is `…A`, up to
`…Z` (27).

### 7.10 Model aliases — built 2026-10-16

A quote line or an email names a model as it is printed («XQ100»), while the catalog may store the
maker's item number as `model_number` («30000001») or another spelling, so `model_key` equality
missed the link. Migration `20261016200000_slice7_catalog_product_model_alias.sql`.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 59 | `catalog.product_model_alias` | another name a product's model is printed under | `alias_key` is the `model_key` normalisation of `alias` (generated, same expression); at most one **active** alias per maker and key — two makers may share a printed code, one maker never maps one alias to two products; never equal to a `model_key` of the same maker; `source ∈ {import, operator}`, `import` ⇔ the manifest in `origin_source_record_id`; never deleted or rewritten — retired once (`retired_at`, `retired_by_operator_id`); trigger `product_model_alias_guard` (SECURITY INVOKER) under a per-(maker, key) advisory lock; `origenlab_api` select/insert/update (retirement columns only), `origenlab_worker` select |

**Reads.** Every read that links a line or a text to a product by model key also follows an active
alias (`origenlab_api/v2/catalog/aliases.py`): catalog search, a product's price history, costs and
kit suggestions, the Cotizador workspace's principal history and kits, data sheets matched by the
documents importer, and the mail triage's product candidates (worker). A key that names more than one
product through an alias (two makers, or the model of one and the alias of another) links to none of
them through it; a product's own `model_key` reads as before. `evidence.document_line.model_key` is
unchanged — the alias is resolved at read time.

Domain events added: `product.model_alias_added` and `product.model_alias_retired` (aggregate
`product`).

### 7.11 Licitaciones: preparar la oferta — built 2026-10-19

Owner 2026-10-19 (spec «Licitaciones con IA» §6.10): tenders live in their own space,
«Licitaciones», never in Oportunidades, the board, Hoy, follow-ups, the Cotizador list or
Rentabilidad. Underneath, a tender is a `crm.opportunity` with **`kind = 'tender'`** so it reuses the
institution, the Cotizador, case documents and Drive; every general read keeps to `kind = 'sale'`.
Migration `20261020100000_slice7_tender_bid_preparation.sql`.

- **`crm.opportunity`** gains `kind` (`sale` | `tender`; every earlier case is `sale`; never
  changed — trigger `opportunity_kind_fixed`, SECURITY INVOKER) and `tender_status` (`preparando`,
  `postulada`, `adjudicada`, `perdida`; set exactly when `kind = 'tender'`). The stage machine is
  unchanged. A partial index lists tenders by status.
- **`crm.opportunity_document`** (#56) also holds a tender's anexos: `kind = 'tender_annex'`, in Word
  and Excel (`.docx`, `.xlsx`, legacy `.doc`, `.xls`) as well as PDF and images. A zip is unpacked
  by the API, never stored.
  `kind = 'supplier_order'` is our order to the supplier, attached from Finanzas › OCs (same bucket,
  same commands; the case card lists the client's OC only).
- **`procurement.notice`** (#28): the API inserts the notice of a tender opened by hand and records
  what it read from it (`title`, `buyer_name`, `buyer_code`, `closes_at`, `source_status`,
  `published_at`, `head`, `head_history`, `last_seen_at`) and the promotion to the case. It also
  holds `relevance` (nullable jsonb, must be an object when non-null) — the worker's scoring of the
  notice against the catalog; written only by the worker (§7.12).
- **`catalog.product_document`** (#57): the worker reads it (the spec sheets that go into a bid).

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 60 | `crm.bidder_profile` | who bids in Mercado Público: a natural person today, a company later | `bidder_kind ∈ {natural_person, company}`; `rut` normalised (`^[0-9]{7,8}-[0-9K]$`, no dots); legal representative only for a company; bank account type `∈ {corriente, vista, ahorro, rut}`, ChileProveedores `∈ {habil, no_habil, no_inscrito}`; every save names who and why; **append-only** — the current profile is the newest row; `origenlab_api` select/insert, `origenlab_worker` select |
| 61 | `crm.bidder_document` | a standard document of the bidder (cédula, certificado de inscripción, declaración jurada, experiencia, otro) | bytes in `crm-documents` under `bidder/<sha256>.<pdf\|jpg\|png\|docx\|xlsx>`, ≤ 20 MiB; never deleted or rewritten — retired once (`retired_at`, who, reason; trigger `bidder_document_retire_once`); `origenlab_api` select/insert/update (the three retirement columns), `origenlab_worker` select |
| 62 | `evidence.bid_preparation` | the machine's preparation of a tender bid: `read` (summary, checklist, items) or `fill` (forms, offer, spec sheets, package) | `status ∈ {queued, running, ready, failed, budget_stopped}`; at least one anexo (`annex_document_ids`); a `fill` names the `read` it is based on, and only a `fill` names the offer's quote revision; `failure_code` only when failed or budget-stopped; at most one queued or running row per case and phase; a re-run is a new row, never deleted; `origenlab_api` select/insert, `origenlab_worker` select and update of the run columns (status, times, failure, result, outputs, models) |
| 63 | `platform.model_usage` | one model call: feature, model, step, tokens, cost | `feature ∈ {licitaciones}`, `step ∈ {read, match, fill}`; token counts and `usd_cost` never negative; **append-only**; the feature's monthly cap is checked against it before each call; `origenlab_worker` select/insert, `origenlab_api` select |

Domain events added: `bidder.profile_saved`, `bidder.document_added`, `bidder.document_retired`
(new aggregate `bidder`), `opportunity.bid_preparation_requested`, `opportunity.tender_status_set`
and `notice.promoted` (new aggregate `notice`). A `bidder.*` payload names the fields that changed,
never their values.

Counts by schema: `crm` 24, `comms` 4, `outbound` 9, `evidence` 6,
`catalog` 8, `procurement` 1, `platform` 7 — **59**.

### 7.12 Licitaciones: relevancia y revisión — built 2026-10-20

Migration `20261020180000_slice7_notice_relevance_review.sql`.

- **`procurement.notice`** (#28) gains `relevance` (nullable jsonb, must be an object when
  non-null): the worker's scoring of the notice against the catalog. Written only by the worker
  (table-level update grant); the API's update grant is column-scoped and does not include it.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 64 | `crm.notice_review` | an operator's verdict on a notice: `interesa` or `no_es_nuestro` | `verdict ∈ {interesa, no_es_nuestro}`; `reason` 1–500 characters (blank rejected, btrim'd before check); **append-only** via `platform.reject_mutation`; `origenlab_api` select/insert, `origenlab_worker` select |

Domain event added: `notice.reviewed` (aggregate `notice`, already present since §7.11).

### 7.13 Prospectos: hallazgos y revisión — built 2026-10-23

Migration `20261023100000_slice7_prospect_findings.sql`.

- **`evidence.source_record`** (#24) gains the kind `prospect_finding`: a prospect the worker
  found (a grant winner, a lab), with everything gathered about it in `payload` and its
  `contact_address`, `organization_name` and `affiliation` assertions. Written only by the
  worker; it reaches `crm.*` only through the operator's `contact-prospect` promotion (§5).
  Whether a finding is new, known or blocked is read at request time, never stored.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 65 | `crm.prospect_review` | an operator's verdict on a prospect finding: `contactar`, `mas_tarde`, `descartar` or `reabrir` | `verdict ∈ {contactar, mas_tarde, descartar, reabrir}`; `remind_on` set exactly when `mas_tarde`; `reason` 1–500 characters (blank rejected); **append-only** via `platform.reject_mutation` — the latest row is the current verdict; `origenlab_api` select/insert, `origenlab_worker` select |

Domain event added: `source_record.prospect_reviewed` (aggregate `source_record`).

Counts by schema: `crm` 26, `comms` 4, `outbound` 9, `evidence` 6,
`catalog` 8, `procurement` 1, `platform` 7 — **61**.

**Slice 7 — prospect corrections** (`20261025100000`, owner 2026-10-25: «let me edit everything — I
found the person's email»). A finding stays machine evidence and is never rewritten; a person's
correction is recorded beside it and every read — and `contact-prospect` — applies the corrections
in order over the payload.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 66 | `crm.prospect_edit` | a person's correction to a prospect finding: the fields they changed, a null clearing one | `changes` a non-empty JSON object whose keys are the editable finding fields (`prospect_edit_changes_keys`); **append-only** via `platform.reject_mutation` — the later correction wins per field; `origenlab_api` select/insert, `origenlab_worker` select |
| 67 | `evidence.prospect_search_run` | one ANID prospect search run — daily (cron 09:00 UTC ≈ 06:00 Santiago) or manual («Buscar ahora»); tracks status from `queued` through `running` to `done`/`failed` | `trigger` ∈ {`daily`,`manual`}; `requested_by_operator_id` is null iff daily (CHECK); partial unique index prevents two active runs; `counts` a jsonb object (added, skipped, no_email, low_fit, pool_left); **append-only** (`platform.reject_mutation`); `origenlab_api` select/insert (manual enqueue), `origenlab_worker` select/insert/update(status, times, counts, error) |

Domain events added: `source_record.prospect_search_requested` (manual «Buscar ahora» command),
`source_record.prospect_email_drafted` (aggregate `source_record`), payload `{draft_id, message_id, labels_applied, signature, subject}` — the Gmail draft and its message (the message id opens the draft in Gmail), whether the labels «Claude» and «Prospecto» were applied (they need `gmail.modify`) and whether contacto@'s Gmail signature was used. The recipient is the finding's email, not repeated here.
Domain event added earlier: `source_record.prospect_edited` (aggregate `source_record`), payload the names of
the changed fields, never their values.

`platform.model_usage` widened (same migration): feature `'prospectos'`, step `'prospect'` (one call per
candidate, writing «Por qué ahora» + «Equipos»), nullable FK `prospect_search_run_id`. Spend cap:
US$ 10/month under feature key `prospectos`.

### 7.14 «Pendientes» de Hoy — built 2026-10-27

The operators keep one shared list of loose to-dos on «Hoy»: a line of text, optionally urgent,
optionally dated (a Santiago day), optionally tied to a case, ordered by hand inside two groups
(urgent first). It is not `crm.task` (a case follow-up with a due instant) and never changes a
case's stage.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 68 | `crm.todo` | one line of the shared «Pendientes» list | `body` 1–500 characters after trimming; `position` a fractional order inside its group (smaller = higher); `status` ∈ {`open`,`done`,`deleted`} with `done` ⇔ `completed_at` set; `version` ≥ 1 (optimistic concurrency); optional `opportunity_id` and `due_on`; **never physically deleted** (`platform.reject_mutation` — a removed line is `status = 'deleted'`); `origenlab_api` select/insert/update, `origenlab_worker` no access |
| 69 | `crm.person_name` | another name a person is known by (from a message display name or signature, or typed by an operator) | `source` ∈ {`display_name`,`signature`,`operator`}; `confirmation` ∈ {`machine_proposed`,`confirmed`}; at most one live row per (`person_id`, `name_norm`); **never physically deleted** (soft-removed via `removed_at`); `origenlab_api` select/insert + UPDATE of `removed_at`/`removed_by_operator_id` and `confirmation` (`20261029110000`, «Confirmar» on the contact page) only, `origenlab_worker` select |

Domain events added: aggregate kind `todo` with `todo.created`, `todo.updated`, `todo.moved`,
`todo.completed`, `todo.reopened`, `todo.deleted`.

### 7.15 «Pagos» — built 2026-10-28

The sales documents of the SII «Registro de Ventas», and whether each was paid. There is no SII
API for the register: an operator downloads the month's CSV (sii.cl → Registro de Compras y
Ventas → VENTA → «Descargar Detalles») and uploads it on «Pagos». SII never knows whether a client
paid, so «Pagada» is an operator's act. Each document belongs to a case. The import finds the
client organization by RUT, else by an earlier document of that RUT, else by name, and attaches
the one case whose quote has the document's neto (authored, or read off the PDF), else the
client's only won case; otherwise a person attaches it. A document no person has touched is
guessed again on every later import.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 70 | `crm.invoice` | one SII sales document (factura 33, exenta 34, nota de débito 56, nota de crédito 61) | (`doc_type`, `folio`) unique — a re-uploaded month adds nothing; CLP amounts ≥ 0; a nota names the document it adjusts (`reference_doc_type`, `reference_folio`); `opportunity_id` set ⇔ `case_link` ∈ {`machine`,`operator`}; `paid_on` only on a 33/34; `version` ≥ 1; **never physically deleted** (`platform.reject_mutation`); `origenlab_api` select/insert/update, `origenlab_worker` no access |
| 71 | `crm.invoice_payment` | one payment (abono) recorded against a factura: `paid_on`, `amount` | `amount` > 0 (CLP); the factura's `paid_on` is set by the payment that leaves nothing owed, cleared when a removal takes the payments below it; a wrong payment is removed once (`removed_at` ⇔ `removed_by_operator_id`), **never physically deleted**; `origenlab_api` select/insert + UPDATE of the two removal columns, `origenlab_worker` no access |
| 72 | `crm.consent` | one explicit consent a person gave, per purpose (Ley 21.719): the address, the purpose, the version of the text shown, when it was accepted and where it came from | `purpose` ∈ {`quote_request`, `newsletter`}; `email` lower-cased, `text_version` and `source` not blank; `(email, purpose, text_version, source_record_id)` unique while `source_record_id` is set, so a replayed message records one row; `person_id` → `crm.person` is optional, `source_record_id` is a logical id with no foreign key; append-only — never updated, never deleted, a withdrawal is a new row (triggers `consent_never_updated`, `consent_never_deleted`); the API holds select and insert only, the worker nothing |

A payment is recorded by `invoice.paid` (payload: `amount`, `payment_id`, `fully_paid`) and removed
by `invoice.unpaid` (payload: `payment_id`) — no new event type.

A consent row (#72) is written by the mail rules when a web quote form arrives with its consent
checkbox (`purpose = quote_request`, `source = web-quote-form/v1`, `text_version` the version of the
text shown), and later by the newsletter sign-up. It writes no domain event of its own.

Two limits of that record, stated so nobody reads more into it:

- **Trust.** The form's notification is a self-sent mail `From: contacto@origenlab.cl` with the
  visitor in Reply-To and the `x-origenlab-origin` marker the triage worker saw. A consent is
  recorded on exactly the same trust as rule R7 opening a case from that mail: an own-domain
  sender, the marker and a Reply-To. Mail that spoofs `From: contacto@` with the marker would
  record a consent the visitor never gave, just as it would open a case; SPF/DKIM/DMARC at the
  mailbox are what stand between a forger and either. The row proves what the form mail said,
  not who sent it.
- **Person.** `person_id` is the person who held the address when the row was written, or null.
  Rows are immutable, so merging two people does **not** repoint it; a consent belongs to its
  address, and every lookup goes by `email` (lower-cased), never by `person_id`.

Domain events added: aggregate kind `invoice` with `invoice.imported`, `invoice.case_set`,
`invoice.paid`, `invoice.unpaid`.

Counts by schema: `crm` 32, `comms` 4, `outbound` 9, `evidence` 7,
`catalog` 8, `procurement` 1, `platform` 7 — **68**.

### 7.16 Where a case came from — `crm.opportunity.origin`, built 2026-11-09

No table. `crm.opportunity` gains one nullable text column, `origin`: the channel the case came
from, closed by `opportunity_origin_check` to nine values — `correo`, `web`, `whatsapp`, `campana`,
`mercado_publico`, `fabricante`, `recomendacion`, `llamada`, `ex_labdelivery`. Null means *not
recorded* (every case that exists today); there is no default and no `desconocido` value. It is
**not** `origin_source_record_id` (the one evidence record a case was promoted from): `origin` is a
channel an operator can set or correct. A partial index (`opportunity_origin_idx`, `origin IS NOT
NULL`) serves "cases by origin". The API's existing table-level select/insert/update and the
worker's select cover it, so no grant, policy or foreign key changes, and the column adds no domain
event. Migration `20261109100000_slice8_opportunity_origin.sql`.

Domain event added: `opportunity.origin_set` (aggregate kind `opportunity`, payload `from_origin`,
`to_origin` — either may be null — and `note`), written by the operator command `set-case-origin`
(an operator sets or corrects a case's origin; null clears it; compare-and-set on the case version).
Migration `20261109110000_slice8_opportunity_origin_event.sql` only rebuilds
`domain_event_type_check`. Counts are unchanged.

The API sets it **only when a case is created**, and says so in the `opportunity.created` payload
(`origin`): `open_commercial_case` takes it as an optional field; the mail rules pass `correo` (R7),
`web` (a web-form message) and, through `create_request_from_forward`, `ex_labdelivery` or `correo`
(R11); `open-tender-case` sets `mercado_publico`. Linking a message to an existing case never
changes it. The nine values live once in `apps/api/src/origenlab_api/v2/case_origin.py`.

**Deliberately absent.** A delivery-event table (attempt columns plus domain
events suffice); a recontact-override table (immutable recipient columns
suffice); a quote party-snapshot table (a validated snapshot column on the
revision suffices); an address history, provenance or geocoding table
(supersession rows and `origin_source_record_id` suffice); a generic
association or association-label table; a parse-failure table (the archive
holds them); per-aggregate event tables; any mart, mirror or projection table;
a party supertype over organization and person; a combined person / company /
address record; a lead table; a prospect table. **A
`commercial_case` table or any second case lifecycle** (the case is
`crm.opportunity`, §3.6); **a case-level audience, subscription or marketing
permission** (§3.6.4); **an inactivity, dormancy or auto-close state** (§3.4 —
inactivity is computed at read time, never stored). Adding any of these
reopens this decision.

### 7.17 A note as a call record — `crm.note.note_kind`, built 2026-11-10

No table and no `crm.activity` write path: logging a call reuses notes. `crm.note` gains three
nullable columns, written at insert and frozen afterwards (`crm.note_guard` refuses any change, for
every role, including the merge-people identity-repoint):

| column | values | rule |
|---|---|---|
| `note_kind` | `llamada` or null | null is an ordinary note; no default, no backfill — every earlier note stays ordinary |
| `call_outcome` | `contesto`, `no_contesto`, `buzon`, `numero_malo`, `reunion`, `whatsapp` (a WhatsApp sent, 2026-11-23), `volver_llamar`, `no_interesa`, `interesado` (phone prospecting, 2026-12-21) | required on a call record, forbidden otherwise; a column so calls can be counted by outcome |
| `call_next_step` | text, at most 500 characters | optional, only on a call record |

`note_call_shape` ties them: a call record is `note_kind = 'llamada'` with an outcome; anything else
has all three null. The API's existing table-level select/insert covers the columns; its column-level
UPDATE list is unchanged, so it cannot alter them afterwards, and no policy, foreign key or domain
event changes. Counts are unchanged. Migration `20261110100000_slice8_note_kind.sql`; pgTAP
`112_note_kind.sql`.

**Phone prospecting (2026-12-21).** Three more call-only columns, frozen the same way: `call_next_at`
(timestamptz; required when the outcome is `volver_llamar`), `call_reason` (`no_compra_equipos`,
`ya_tiene_proveedor`, `sin_presupuesto` or `otro`; required when `no_interesa`) and `qualification`
(a JSON object — `necesidad`, `presupuesto_ciclo`, `plazo`, `quien_decide`, each
`{"valor": "si"|"parcial"|"no"|"nose", "nota": …}`; the keys are the API's rule). The same migration lets
`crm.prospect_edit.changes` carry `phone_source_url`, adds the `prospectar` home filter, and indexes
prospect findings by payload `kind`, `is_lab`, `fit`, `segment` and has-phone. Migration
`20261221100000_slice9_prospeccion_telefono.sql`; pgTAP `135_prospeccion_telefono.sql`.
The caller's writer is `POST /v2/prospect-findings/log-call` (one transaction, one receipt): the first
call on an organisation finding promotes it as «Contactar» does (§5) and stores its phone as the
institution's `individual_owner_unknown` contact point, `machine_proposed` until a call reaches someone;
`numero_malo` deactivates it; `interesado` (contact, `necesidad` and `quien_decide` required) links the
institution's open case, or opens one at `lead` with origin `llamada`, the person as a participant.

### 7.18 «En pausa hasta…» as a state of the case — `crm.opportunity.paused_until`, built 2026-11-13

Owner decision 2026-11-10: a pause is a fact about the case, not a task. Until now it was an open
task titled «Retomar: <motivo>» due on the day the case should come back, which every read had to
reconstruct from task titles and which surfaced in Hoy as an anonymous overdue task. Two nullable
columns on `crm.opportunity`, both or neither (`opportunity_pause_check`):

| column | values | rule |
|---|---|---|
| `paused_until` | a Santiago calendar day | ahead of today = «En pausa»; today or earlier = «vuelve de pausa»: due in Hoy, still paused until a person resumes it |
| `pause_reason` | text, 1–200 characters | why the case waits (the operator's chip, with its detail) |

One writer: the `set-case-pause` command (a day and a reason, or both null to resume), which writes
one `opportunity.pause_set` event with the old and the new values and cancels any legacy open
«Retomar: …» task of the case (each with its `task.cancelled` event). The mail rules read the pause
from the case: only a pause still ahead holds R17/R19; a returned pause does not. A reminder task is
not a pause. The migration backfills the columns from the earliest open «Retomar» task of each open
case; the task stays open until the first `set-case-pause` on that case retires it. Migrations
`20261113100000_slice8_opportunity_pause.sql` and `20261113110000_slice8_opportunity_pause_event.sql`;
pgTAP `113_opportunity_pause.sql`.

**Payment terms (2026-12-04).** `crm.opportunity.payment_terms` (`factura_30`, `anticipo_50_factura_30` or `anticipo_50_entrega`; null = `factura_30`) and `expected_delivery_on` say when the client pays (50 % at the OC, the rest 30 days after the factura or on delivery); written only by `set-case-payment-terms` (`opportunity.payment_terms_set`) and read by Finanzas › Calendario (`GET /v2/workspace/finance/calendario`), migration `20261204100000_slice9_case_payment_terms.sql`.

**Sale shared out (2026-12-09).** `crm.opportunity.distributed_on` (date, null = not shared out yet; only a `won` case has one, taking the win back clears it) is the day the partners shared out the profit of a won sale, marked by hand: step 7 «Repartido» of the Ventas pipeline. Written only by `set-case-distributed` (`opportunity.distributed_set`: new and previous day, who, why), which refuses a sale the client has not paid in full or with no cost on record. `distributed_sebastian` / `distributed_tatiana` (bigint, null unless the day is set) keep what each partner took, computed by the command from the sale's ficha on its own transaction and never sent by the client, so a cost added later changes the ficha and not what was shared out. `crm.partner_rule.anticipo_min_net` (bigint > 0, default 1000000, set with the rule by `set-partner-rule`) is the net from which the contador's `ventas_sin_anticipo` control expects an advance. Migration `20261210100000_slice9_sale_distributed.sql`; pgTAP `126_sale_distributed.sql`.

**Advance received (2026-12-10).** `crm.opportunity.advance_received_on` (date) and `advance_received_clp` (bigint > 0, whole CLP with IVA) record the 50 % advance a client paid with the OC before any factura exists: both null or both set, and only a `won` case has one (taking the win back clears it). Written only by `set-case-advance-received`, one `opportunity.advance_received_set` event per change (new and previous values). Finanzas stops expecting that advance (Hoy, calendar, forecast) and the sale's `cobrado` is `max(sum of paid facturas, advance)`.

**Won amount (2026-12-07).** `crm.opportunity.won_net_override` (bigint > 0, null = the won revision's `tax_base`; only a `won` case has one, taking the win back clears it) is the net the client's OC says was sold, for a unit-price quote won with an OC for several units. The quote is never rewritten. Written only by `set-won-amount` (`opportunity.won_amount_set`: new and previous value, who, why); every Finanzas reader takes a won case's amount through `v2/finance/won_amount.py` (goal, calendario, ficha, hoy, reparto, resumen, margen), IVA at the revision's own rate. The quote's cost estimate is per the quoted quantity and scales by override ÷ quoted net when the OC is larger. Contador control `facturas_sobre_lo_ganado` flags invoiced net above the won net. A won case whose revision has no currency and no net (a historical import) is a CLP sale for every read once it has an override (IVA 19 %, real costs only, nothing estimated); without one it has no amount, the Ventas card says «Sin monto» and the contador control `ventas_sin_monto` lists it. Migration `20261209100000_slice9_won_amount_reclassify.sql`; pgTAP `125_won_amount_reclassify.sql`.

### 7.19 «IVA del mes» — the purchase register kept whole and the F29, built 2026-12-05

She invoices as a persona natural and pays each month's IVA by the F29: the IVA of her sales (débito, `crm.invoice.vat_amount`)
less the IVA of her purchases (crédito) less any credit left over (remanente), plus a PPM, due on the 20th of the next month.
The purchase-register import (§8) kept only operating rows, as `crm.expense`; the goods for resale, freight, customs declarations
and notas de crédito, which carry the biggest crédito, were dropped. Two tables fix that. **Real profit = (sale with IVA − purchase
with IVA) − (IVA venta − IVA compra)**, i.e. net − net: the IVA is not income.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 77 | `crm.purchase_document` | one SII purchase document of the «Registro de Compras» CSV: supplier RUT and name, folio, `issued_on`, exento / neto / IVA recuperable / IVA no recuperable / total (CLP), its `classification` (`gasto`, `mercaderia`, `flete`, `importacion`, `nota_credito`), the case it belongs to (`opportunity_id`, optional) and the operating expense created from it (`expense_id`, only a `gasto`) | (`doc_type`, `supplier_rut`, `folio`) unique — a re-uploaded file adds nothing; amounts ≥ 0 (a nota de crédito is stored positive with `doc_type` 61 and the reads subtract it); `expense_id` only on a `gasto`; `origenlab_api` select/insert only; **never physically deleted** (trigger) |
| 78 | `crm.tax_period` | one row per month (`period` = its first day): what the owner recorded of that month's F29 — PPM (`ppm_rate`, `ppm_amount`), `f29_total`, `paid_on` + `paid_amount`, `source` (`estimado` or `f29`), and the F29's own débito / crédito / remanente when typed | `period` unique and a first day; `paid_on` and `paid_amount` together; `ppm_rate` in [0, 1]; `version` ≥ 1; written only by `record-tax-period` (`tax_period.recorded`); the IVA estimate itself is computed on read, never stored |

`GET /v2/workspace/finance/iva` (`apps/api` `v2/finance/iva.py`) sums, per month of the year, `crm.invoice.vat_amount` (33/34/56 add, 61
subtracts) and `crm.purchase_document.vat_recoverable` (61 subtracts); a document counts in its `sii_period` (the register month, 2026-12-16) when known, else in the month of `issued_on`; the remanente of a month is the previous month's unused crédito,
chained from the first month on record (a typed `carried_credit` replaces it); `to_pay` = max(0, débito − crédito − remanente). The
import stores a document as `purchase_document.imported`; migration `20261205100000_slice9_purchase_register_tax_period.sql`; pgTAP
`122_purchase_register_tax_period.sql`.


### 7.20 «Importaciones» — which sale each import cost belongs to, built 2026-12-06

One shipment often serves several sales and its Chilean costs (the customs declaration DIN, courier, customs agency) arrive as
purchase documents (§7.19) that nothing tied to a case, so the sale's ficha used the quote's estimated import costs.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 79 | `crm.purchase_allocation` | the share (`share`, 0 < share ≤ 1) of one `crm.purchase_document` an operator assigned to one case (`opportunity_id`), who did it and when | one live row per (document, case); a document's live shares sum to at most 1 (checked by `allocate-purchase` under an advisory lock on the document, not by a trigger); never deleted — removed once (`removed_at`, `removed_by_operator_id`, `remove_reason`, all or none); the API holds select/insert and update of the three removal columns; events `purchase_allocation.added` / `.removed` |

`allocate-purchase` replaces a document's live allocations in one transaction; `remove-purchase-allocation` removes one with a reason. The sale's
ficha (`v2/finance/venta.py`) counts neto × share and IVA × share of each allocated document; a DIN's neto is not added when the case has a
supplier order (it restates goods already paid abroad), its IVA always is. `GET /v2/workspace/finance/importaciones` groups documents into
envíos (a DIN plus freight dated −10 to +20 days from it) and compares landing cost with the quotes' estimated import costs. Migration
`20261206100000_slice9_purchase_allocation.sql`; pgTAP `123_purchase_allocation.sql`.

### 7.21 «Giros del SII» — the tax bills the SII has issued, built 2026-12-08

«Pagar IVA / giros» showed an estimate per month; the SII holds the real giros. A local read-only robot posts them daily.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 80 | `crm.tax_giro` | one SII giro by `folio`: `period` (first day of the month), `form`, `issued_on`, `due_on`, `balance` (CLP > 0), `status` `vigente` / `cerrado`, `first_seen_on`, `last_seen_on`, `closed_seen_on` | unique folio; `closed_seen_on` is set exactly when `cerrado`; never deleted; the API holds select/insert and update of everything but `folio` and `first_seen_on`; events `tax_giro.recorded` / `.closed` |

`import-sii-giros` takes the full list of giros vigentes of a `read_on` day: it upserts each, closes every stored vigente giro missing from the
list (paid or annulled at the SII) and refuses a `read_on` older than the newest stored one. The SII is the truth for the past: `v2/finance/calendario.iva_movements`
lists each vigente giro on its real due date and balance and produces no estimate for any period up to the newest period ever read as a giro; later periods keep
their estimate. With no giro ever imported nothing changes. Migration `20261208100000_slice9_tax_giro.sql`; pgTAP `124_tax_giro.sql`.

**Convenio de pago (2026-12-09).** `crm.tax_giro.convenio` (text, null or 1–120 trimmed characters) holds the TGR resolution number(s) of the instalment plan that covers a giro; it is paid in cuotas at the TGR, not as one payment. `import-sii-giros` takes an optional `convenio` per giro: omitted = the read does not know, keep what is stored (the daily SII read omits it); empty string = not in a plan, store null; text = store it, trimmed. A change is recorded in the `tax_giro.recorded` payload. Finanzas › Hoy does not ask to pay a giro that has one and the `giros_vencidos` control ignores it; the cash calendar and the IVA page still list it in full. Migration `20261211100000_slice9_tax_giro_convenio.sql`; pgTAP `127_tax_giro_convenio.sql`.

**Reclassify a purchase document (2026-12-07).** `reclassify-purchase` corrects `crm.purchase_document.classification` (gasto, mercaderia, flete; `importacion` and `nota_credito` are not reclassifiable): leaving `gasto` soft-removes its expense (`expense.removed`), becoming `gasto` restores it or creates it as the importer does and is refused while the document has live allocations; event `purchase_document.reclassified`. The API holds a column-level UPDATE of `classification` and `expense_id` and an update policy (same migration).

### 7.22 «Finanzas desde cero» — what the partners hand over and take back, built 2026-12-15

Sebastián's money in the company (entregas), what it was spent on, what came back to him and what Tatiana withdrew, plus a document on any finance row.

| # | Schema.table | Unique responsibility | Key invariant |
|---|---|---|---|
| 81 | `crm.partner_transfer` | one movement between a partner (`partner_a` / `partner_b`) and the company: `direction` `in` (an entrega, or `paid_to` `proveedor` when the partner paid a supplier directly) or `out` («te volvió», a retiro), `transferred_on`, `amount_clp` (whole pesos > 0), who registered it and who confirmed it | confirmed by an operator other than the one who registered it; versioned; never deleted, removed with who, when and why and restorable; events `partner_transfer.registered` / `.updated` / `.confirmed` / `.removed` / `.restored` / `.allocated` |
| 82 | `crm.partner_transfer_allocation` | what an `in` transfer paid for: `amount_clp` pointing at exactly one of a supplier order, a purchase document, an expense, a case or a retiro (`is_retiro`) | the live amounts of a transfer never exceed its amount; a transfer holding live allocations is neither shrunk below them nor removed (`crm.partner_transfer_allocation_guard`); the API inserts and removes (removal columns only) |
| 83 | `crm.finance_document` | a PDF, JPEG or PNG on one finance row (`subject_kind` transfer, expense, supplier order, purchase document, invoice or giro + `subject_id`, no foreign key); bytes in `crm-documents` under `finance/<sha256>.<ext>` | one live copy of the same bytes per row; never rewritten or deleted, removed once; events `finance_document.attached` / `.removed` |
| 84 | `crm.supplier_order_document` | a person's link from one `crm.purchase_document` to one `crm.supplier_order`: `kind` `factura` (its invoice), `aduana` (the customs document that cleared it) or `distinta` (they are NOT the same purchase); many to many | a pair is live once; never deleted or rewritten: an unlink sets removed_at, removed_by and a reason together and bumps `version`; events `supplier_order_document.linked` / `.unlinked` |
| 85 | `crm.row_payment` | one payment against one finance row (`subject_kind` supplier order, expense or purchase document + `subject_id`): `paid_on`, `amount` (CLP), `paid_by`, an optional `finance_document_id`; one transfer that pays several rows shares a `payment_group`; a row is paid in full when its live payments reach its total; removed with a reason, never deleted. Commands `add-row-payment`, `remove-row-payment`; migration `20261215140000_slice9_finance_payments.sql` (also supplier-order removal columns, `crm.purchase_document.paid_on` / `paid_by`, text comprobantes); pgTAP `132_row_payment.sql` |
| 86 | `crm.invoice_cession` | a sales invoice ceded to a factoring company: `ceded_on`, `factor_name`, `factor_rut`, `amount_ceded` (<= the invoice total); one live cession per invoice; the debtor pays the factor, so the invoice's own client payments stop counting. Commands `cede-invoice`, `undo-invoice-cession`; migration `20261215150000_slice9_invoice_cession.sql`; pgTAP `133_invoice_cession.sql` |
| 87 | `crm.invoice_cession_payout` | what the factor paid the seller: a `payout` (`amount_received`, `retained_amount` kept until the debtor pays) or a `release` of a retention; the discount is the amount ceded less payouts and retention, a cost of the sale. Commands `record-cession-payout`, `record-cession-release`, `remove-cession-payout` |
| 88 | `crm.supplier_payee` | the bank data to pay one supplier, typed once («Datos para pagar»): `supplier_key` (lower-case supplier part of `crm.supplier_order.supplier_name`, the text before « — »; `nosotros` = the company's own account) and `details` | one row per key; edited at the version read (`upsert-supplier-payee`); never deleted |
| 89 | `crm.bank_balance` | the balance of the company bank account as a person read it on a day: `read_on`, `account` (a label, or `todas` for the sum), `amount_clp` (>= 0), `note` (where it was read from); one live reading per account per day | never deleted: removal sets `removed_at`, who and a reason together; undone by typing it again. Commands `record-bank-balance`, `remove-bank-balance`; events `bank_balance.recorded` / `.removed`; migration `20261228100000_slice9_finance_facts.sql`; pgTAP `137_finance_facts.sql` |
| 90 | `crm.tgr_agreement` | a Tesorería (TGR) convenio de pago: `resolution`, `agreed_on`, `giro_folios` (logical ids of `crm.tax_giro.folio`, no foreign key), `total_clp`, `has_condonacion`; one live agreement per resolution | never deleted: removal sets `removed_at`, who and a reason together, and is refused while an instalment is marked paid. Commands `record-tgr-agreement`, `remove-tgr-agreement`; events `tgr_agreement.recorded` / `.removed` |
| 91 | `crm.tgr_agreement_instalment` | one instalment of an agreement: `number` (unique within it), `due_on`, `amount_clp`, and when paid `paid_on`, `paid_amount_clp`, who and when (set and cleared together) | edited at its `version`; goes with its agreement, never deleted. Commands `record-tgr-instalment-payment`, `remove-tgr-instalment-payment`; events `tgr_agreement.instalment_paid` / `.instalment_unpaid` |

The same migration adds to `crm.invoice_cession` `client_due_on` (the day the client must pay the factoring company) and `client_paid_on` with who and when (`set-cession-client-due`, `record-cession-client-payment`, `remove-cession-client-payment`; events `invoice_cession.client_due_set` / `.client_paid` / `.client_paid_undone`), and to `crm.supplier_order` `assumed_pay_on` (a person's assumed pay day, only for the calendar; `set-assumed-pay-on`, event `supplier_order.updated`) and `import_estimate_clp` + `import_estimate_by_operator_id` + `import_estimate_at` (a person's estimate of the freight, customs and clearance of the order's whole shipment, whole CLP neto, set and cleared together; `set-import-estimate`, event `supplier_order.updated`; the real DIN / freight documents replace it).

`crm.supplier_order.paid_by` (`empresa`, `partner_a`, `partner_b`) says who paid an order, as `crm.expense.paid_by` does. Commands `upsert-partner-transfer`,
`confirm-partner-transfer`, `remove-partner-transfer`, `restore-partner-transfer`, `allocate-partner-transfer` (replaces the whole split in one transaction, the old rows
stay removed «reasignada»), `set-paid-by`, `attach-finance-document`, `remove-finance-document`; reads `mi-plata`, `gastos`, `compras`, `registro`, `export.xlsx` under
`/v2/workspace/finance/`. «Te volvió» is the sum of `out` transfers to partner_b; the estimate of what is still owed to him comes from the one `reparto()` rule
(`v2/finance/reparto.py`), never a second profit formula. Migration `20261215100000_slice9_finance_transfers.sql`; pgTAP `129_partner_transfer.sql`.

`link-order-document` / `unlink-order-document` settle once what the cost of a sale used to guess by supplier name and totals (`v2/finance/venta.py::_cost`): a linked factura replaces its order's goods with its own amounts, a linked customs document replaces the goods of exactly the orders linked to it (what was paid to the supplier stays in `capital_puesto`), `distinta` stops the guess; unlinked rows keep the guess and its «revisar» warning, whose payload (`reviews`) carries the order and document ids. Migration `20261215100000_slice9_finance_transfers.sql`; pgTAP `130_supplier_order_document.sql`.
