import type { CallOutcome } from "./callOutcome";
import type { SupplierCandidate } from "./supplierCandidates";
import type { AudienceInterest } from "./marketing/marketingTypes";

/**
 * Types for `GET /v2/workspace/*` (apps/api `v2/crm_workspace.py`).
 *
 * Two sources travel side by side and are never merged: the CRM (durable truth) and the Drive
 * archive ledgers (`source: "archive_ledger"`), which say where a quotation PDF is in Drive.
 */

export type Provenance = "imported" | "partial" | "not_imported" | "no_write_path";

export interface EntityCount {
  key: string;
  count: number;
  provenance: Provenance;
  note: string;
}

export interface WorkspaceOverview {
  entities: EntityCount[];
  opportunities_by_stage: Record<string, number>;
  organizations_by_confirmation: Record<string, number>;
  contact_points_linked: { organization: number; person: number };
  assertions: { kind: string; resolution: string; count: number }[];
  drive_archive: {
    configured: boolean;
    documents: number;
    revisions_with_drive_file: number;
    revisions_total: number;
  };
}

export interface DriveLinkRef {
  source: "archive_ledger";
  ledger: string;
  document_sha256: string;
  file_id: string;
  file_url: string;
  folder_id: string | null;
  folder_url: string | null;
  case_key: string | null;
  quote_number: string | null;
  revision: number | null;
  original_filename: string | null;
  archive_status: string | null;
}

export interface GmailRef {
  source_record_id: string | null;
  message_id: string;
  thread_id: string | null;
  url: string;
  subject: string | null;
}

export interface RevisionCard {
  revision_id: string;
  revision_no: number;
  status: string;
  origin: string | null;
  sent_at: string | null;
  superseded_by_revision_no: number | null;
  is_active: boolean;
  document: { sha256: string; filename: string | null } | null;
  gmail: GmailRef | null;
  drive: DriveLinkRef | null;
  /** No Drive copy yet, but the archiver holds the original email and will file it. */
  drive_pending?: boolean;
  quote_number: string;
  /** What the PDF itself says, when it was read (quote-history import or a later reader); null
   * when nobody read it yet. Amounts are decimal strings. Absent from an older API. */
  contents?: QuoteContents | null;
}

export interface QuoteLine {
  line_no: number;
  item: string | null;
  parent_item: string | null;
  kind: string | null;
  brand: string | null;
  model: string | null;
  description: string | null;
  qty: string | null;
  unit_price: string | null;
  line_total: string | null;
  optional: boolean;
  check_status: string;
}

export interface QuoteContents {
  currency: string | null;
  net_total: string | null;
  /**
   * «document»: printed on the PDF; «lines»: the sum of its non-optional lines; «none»: unknown;
   * «cotizador»: the Cotizador's own totals (its lines are in the Cotizador, `lines` is empty).
   */
  net_source: "document" | "lines" | "none" | "cotizador";
  /** The printed neto adds the optional lines in (quote reader v2): shown as printed, with a note. */
  net_includes_optional?: boolean;
  /** IVA and total: only for CLP. */
  tax_total: string | null;
  gross_total: string | null;
  lines: QuoteLine[];
}

/** The neto of a case's vigente revisions per currency; `unread` counts revisions never read. */
/** The case's amount: the neto of its LAST SENT vigente quotation, never a sum (owner
 *  2026-10-12). `currency` is "unread" (net_total "1") when that quotation's PDF was not read. */
export interface CaseMoney {
  currency: string;
  net_total: string;
  quote_number?: string | null;
  revision_no?: number | null;
  sent_at?: string | null;
  /** How many vigente quotations the case has; only the last one is the amount. */
  quote_count?: number;
}

/** A document a person attached to the case (`crm.opportunity_document`): today its purchase order. */
export interface CaseDocument {
  document_id: string;
  quote_revision_id: string | null;
  kind: "purchase_order" | "supplier_order";
  document_number: string | null;
  original_filename: string;
  content_type: string;
  byte_size: number;
  source: "upload" | "email";
  attached_at: string;
  attached_by: string | null;
}

/** `GET /v2/workspace/opportunities/{id}/mail-documents` — what «Registrar cotización» picks from. */
export interface CaseMailDocument {
  sha256: string;
  filename: string | null;
  /** The capture's quote-number readings of the file name: a hint, never a recorded number. */
  cn_tokens: string[];
  /** Already a quote revision (anywhere: one document is one revision), or null. */
  recorded: { quote_number: string; revision_no: number; on_this_case: boolean } | null;
}

export interface CaseMailMessage {
  source_record_id: string;
  subject: string | null;
  sent_at: string | null;
  documents: CaseMailDocument[];
}

export interface CaseMailDocumentsResponse {
  opportunity_id: string;
  messages: CaseMailMessage[];
}

/** A cross-thread match is ONLY a suggestion until an operator links the evidence. */
export interface CrossThreadQuoteCandidate {
  source_record_id: string;
  subject: string | null;
  sent_at: string;
  quote_token: string;
  filename: string;
  document_sha256: string;
  gmail_url: string;
  reason: string;
  recorded_elsewhere: boolean;
  other_cases_on_quote_thread: { opportunity_id: string; title: string }[];
}

export interface CaseQuoteCandidatesResponse {
  opportunity_id: string;
  candidates: CrossThreadQuoteCandidate[];
}

/** Read-only PO suggestion, matched conservatively against a quotation's recipient. */
export interface CasePurchaseOrderCandidate {
  source_record_id: string;
  gmail_url: string;
  subject: string | null;
  sent_at: string | null;
  filename: string;
  document_sha256: string;
  purchase_order_number: string | null;
  reason: string;
}

export interface CasePurchaseOrderCandidatesResponse {
  opportunity_id: string;
  candidates: CasePurchaseOrderCandidate[];
}

/** One email on a case's thread, as «último contacto» shows it. */
export interface MailTouch {
  /** Display header evidence; not a confirmed CRM person. Never a mailbox address. */
  sender_name?: string | null;
  at: string;
  subject: string | null;
  url: string | null;
  /** Inbound only: mail rule R18 read it as needing no answer («gracias, te aviso»); «Quitar» clears it. */
  no_reply?: boolean;
  /**
   * Outbound only: every email OrigenLab sent on the case's threads, oldest first (the newest 30).
   * The rhythm step counts the follow-ups among them (`followUpsSent`). Absent from an older API.
   */
  sent_times?: string[];
  /** Outbound only: an opaque ref of the client we wrote to (never the address); joins two cases for one person. */
  to_ref?: string;
}

export interface QuoteCard {
  quote_id: string;
  quote_number: string;
  number_origin: string | null;
  /** Once the case is won: the quotation it was won with, or one of the alternatives not chosen. */
  outcome?: QuoteOutcome | null;
  revisions: RevisionCard[];
}

export type QuoteOutcome = "won" | "not_chosen";

export interface Attention {
  code: string;
  label: string;
  blocking: boolean;
  /**
   * Who clears it: `person` (only these make a case «Pendiente»), `system` (the worker, by itself)
   * or `info` (a fact about the record, nothing to do). Absent from an older API.
   */
  owner?: "person" | "system" | "info";
}

export interface OpportunityCardData {
  opportunity_id: string;
  title: string;
  stage: string;
  /** The case version a case command compares against. Absent from an older API. */
  version?: number | null;
  created_at: string | null;
  /**
   * When the client asked: the origin email's `sent_at` when the case came from one, else
   * `created_at` (Hoy's «Solicitud → cotización»). Absent from an older API — read `created_at`.
   */
  requested_at?: string | null;
  updated_at: string | null;
  closed_at: string | null;
  close_reason: string | null;
  /** The channel the case came from (`caseOrigin.ts`); null = nobody classified it. Absent from an older API. */
  origin?: string | null;
  /** «En pausa hasta…» as a state (2026-11-13): a Santiago day and a reason, both or neither. */
  paused_until?: string | null;
  pause_reason?: string | null;
  /** «Condición de pago» (`paymentTerms.ts`); null = 100 % a 30 días de la factura. */
  payment_terms?: string | null;
  /** «Entrega estimada», a calendar day; null = unknown. */
  expected_delivery_on?: string | null;
  organization: {
    organization_id: string;
    name: string | null;
    confirmation: string | null;
    /** The organization version «Confirmar institución» compares against. */
    version?: number | null;
  } | null;
  /** Human confirmation of the requesting-institution role on THIS case.
   * Undefined only for an older API response; null means no current role.
   * This is independent of organization.confirmation.
   */
  requesting_institution_confirmation?: string | null;
  /** Machine-suggested 'mentioned' relationships, not a confirmed requester.
   * Each row ID allows an operator to make a recorded case-role decision.
   */
  /** What the AI read in the client's email (the institution named in it) and the domain they
   *  wrote from, while the case has no institution. A suggestion, never an institution by itself. */
  requester_suggestion?: { name: string | null; domain: string | null } | null;
  pending_institution_mentions?: {
    opportunity_organization_id: string;
    organization_id: string;
    name: string;
  }[];
  other_organizations: { organization_id: string; name: string; role: string }[];
  contact: {
    source: "crm_participant" | "gmail_recipient" | "web_form";
    name: string | null;
    address: string | null;
    others: number;
    /** The CRM person, when the contact is one (`crm_participant`); opens «Personas». */
    person_id?: string | null;
    /** Fingerprint of the bare address; joins the card to its equipment interests when masked. */
    address_ref?: string | null;
    /** «Ventas › Seguimiento»: the person's phone (a confirmed one first); null when the CRM has none. Absent from an older API. */
    phone?: string | null;
    phone_confirmed?: boolean | null;
  } | null;
  quotes: QuoteCard[];
  quote_numbers: string[];
  revision_count: number;
  /** Absent from an older API. */
  money?: CaseMoney[];
  /** Documents attached to the case (its purchase order), newest first. */
  documents?: CaseDocument[];
  latest_revision: RevisionCard | null;
  drive_folder: { source: "archive_ledger"; folder_id: string; url: string } | null;
  /**
   * «Último contacto»: the newest email OrigenLab sent and the newest it received on the case's
   * Gmail threads. Optional so an older API (and old test fixtures) still parse.
   */
  last_contact?: { outbound: MailTouch | null; inbound: MailTouch | null };
  attention: Attention[];
  status: "blocked" | "pending" | "ok";
  /** Open `crm.task` rows (W11), earliest due first. Absent from an older API. */
  open_tasks?: OpenTask[];
  /**
   * The newest active note on the case (`crm.note`): when it was written, by whom, its first
   * words. «Hoy» counts a note written after the client's last email as the operator's answer.
   * Absent from an older API.
   */
  last_note?: { created_at: string; body: string; author: string | null } | null;
  /**
   * The newest active «Llamada» note on the case that reached the client (outcome `contesto` or
   * `reunion`): a follow-up touch like an email of ours (owner ruling 2026-11-08). `at` is when the
   * call was first logged. Absent from an older API; then only emails count.
   */
  last_call?: { at: string; outcome: string } | null;
  /** «Ventas › Seguimiento»: the encargado (an operator) and the next channel; nulls when unset. Absent from an older API. */
  follow_up?: { operator_id: string | null; operator_name: string | null; channel: "llamada" | "correo" | "whatsapp" | null };
  /** Calls on the case: all of them, and today's (Santiago day). Absent from an older API. */
  call_counts?: { total: number; today: number };
  /** The newest call whatever its outcome; `last_call` only keeps those that reached the client. */
  last_call_any?: { at: string; outcome: string; author_name: string | null } | null;
  /** «Seguimiento»: the three newest live notes and calls, newest first (`kind` "llamada" for a call). */
  recent_notes?: { at: string; body: string; kind: string | null; outcome: string | null; author: string | null }[];
  /** The earliest open task (`source: "task"`), or a deterministic suggestion. */
  next_action: { text: string; source: "suggested" | "task"; due_at: string | null };
}

export interface OpenTask {
  task_id: string;
  title: string;
  /** ISO 8601, UTC. */
  due_at: string;
  version: number;
  owner: string | null;
  /** ISO 8601, UTC: when the task was scheduled. Absent from an older API. */
  created_at?: string | null;
}

export interface PipelineResponse {
  items: OpportunityCardData[];
  total: number;
  drive_configured: boolean;
  /** The Drive «Casos» folder, for «Hoy»'s header; null when the API has no folder configured. */
  drive_casos_url?: string | null;
  /** Tenders that close tomorrow (Hoy's only tender signal); absent from an older API. */
  tenders_closing?: { id: string; code: string | null; title: string; closes_at: string | null }[];
  /** The team's live calls per Santiago day and outcome, the last 35 days (Hoy's «Alcance»); absent from an older API. */
  calls?: CallDay[];
  /** Today's calls (Santiago day) per operator, for «Ventas › Seguimiento»; absent from an older API. */
  calls_by_operator?: { operator_id: string; operator_name: string; today: number }[];
}

/** One day's calls with one outcome: `day` is `YYYY-MM-DD` in Santiago. */
export interface CallDay {
  day: string;
  outcome: CallOutcome;
  count: number;
}

export interface SupplierDirectoryEntry {
  brand_id: string;
  name: string;
  page_url: string | null;
  family: { id: string; name: string; color: string | null };
  model_count: number;
  crm_organizations: { organization_id: string; name: string; confirmation: string | null; roles: string[]; cases: number }[];
  /** Machine candidates whose domain or trade name names the brand. A hint, never a promotion. */
  candidate_hints: SupplierCandidate[];
}

export interface ProvidersResponse {
  /** The six catalogue brands, curated by the website — not detected. Older APIs omit it. */
  directory?: SupplierDirectoryEntry[];
  on_cases: { organization_id: string; name: string; confirmation: string; role: string; cases: number }[];
  /** Machine candidates in `review.state` form (see supplierCandidates.ts). Never promoted here. */
  candidates: SupplierCandidate[];
}

export interface CampaignSummary {
  campaign_id: string;
  name: string;
  status: string;
  subject: string | null;
  preheader?: string | null;
  /** Whether the stored campaign has HTML content. False means it was never imported. */
  has_html?: boolean;
  /** Per-campaign html_state from the archive read, included in the marketing list when available. */
  html_state?: "archived_verified" | "not_archived" | "not_frozen" | "no_html" | "fingerprint_mismatch" | "sent_html_archived" | "historical_draft" | "not_recovered" | "ambiguous_attribution";
  version?: number;
  approved_at: string | null;
  created_at: string | null;
  updated_at?: string | null;
  first_sent_at: string | null;
  last_sent_at: string | null;
  recipients_by_state: Record<string, number>;
  send_attempts: { submission_state: string; delivery_state: string; count: number }[];
  /** Accepted attempts grouped by the day (America/Santiago) they were accepted on. */
  send_batches?: SendBatch[];
  /** Attempts with no acceptance date (rejected, never submitted). */
  attempts_without_date?: number;
  /** Internal planning only; schedules nothing. A Santiago calendar day. */
  planned_for_date?: string | null;
  /** The planned instant in UTC, when a time was chosen. */
  planned_for_at?: string | null;
  planning_version?: number;
  audience_frozen_at?: string | null;
  content_frozen_at?: string | null;
  content_sha256?: string | null;
  /** `imported_v1`: loaded from the V1 send ledger. `native_v2`: written in this CRM. */
  origin?: "imported_v1" | "native_v2";
  sender_address?: string | null;
  sender_name?: string | null;
  equipment_lines?: { family_id: string; source: "audience_criteria" | "name_or_subject"; matched_term: string | null }[];
  /** Recipient totals, one predicate each — the same the recipient list filters by. */
  totals?: CampaignTotals | null;
  attempt_totals?: AttemptTotals | null;
  replies?: RepliesState;
  subject_state?: ContentState;
  /** Campaign safety blocks (WORKFLOWS.md §W13): whether anything refuses this campaign now. */
  hold?: { held: boolean; refusals: { code: string; label: string }[] };
}

export type TotalKey = "audience" | "included" | "sent" | "excluded" | "blocked" | "unsent" | "rejected" | "bounced" | "responses";
export type CampaignTotals = Record<TotalKey, number>;
export type ContentState = "recorded" | "not_imported" | "not_set";

/** Send attempts — not recipients. `accepted` is Gmail's acceptance, not a delivery. */
export interface AttemptTotals {
  attempts: number;
  accepted: number;
  rejected: number;
  other: number;
  delivery_confirmed: number;
  delivery_pending: number;
  delivery_bounced: number;
  rejected_undated: number;
  with_provider_id: number;
  first_accepted_at: string | null;
  last_accepted_at: string | null;
}

/** `not_synced`: nothing was ever stored, so there is no count to show — never a zero. */
export interface RepliesState {
  state: "not_synced" | "partial";
  label: string;
  count: number | null;
}

export interface SendBatch {
  day: string;
  accepted: number;
  first_accepted_at: string;
  last_accepted_at: string;
}

/** A campaign being sent through the V1 systemd lane, declared in apps/api v1_lane_campaigns.json. */
export interface V1LaneCampaign {
  key: string;
  name: string;
  channel: "v1";
  send_days: string[];
  send_time: string;
  promo_until: string;
  /** Clients planned per send day (the runner's wave sizes), same order as `send_days`. */
  clients_per_day?: number[] | null;
  total_clients?: number | null;
  audience_rule?: string | null;
  /** The email as sent, when the API has it (kept outside the repository). */
  html?: string | null;
  subject?: string | null;
  /** Its sends are already in the CRM: the campaign row is the campaign, the plan feeds the calendar. */
  imported?: boolean;
}

export interface MarketingResponse {
  campaigns: CampaignSummary[];
  contact_controls: { kind: string; scope: string; count: number }[];
  /** Where campaigns (and drafts) are stored, as the API reports it. */
  storage?: { table: string; database: string };
  authoring?: { drafts_enabled: boolean; freeze_enabled?: boolean; recontact_review_enabled?: boolean; planning_enabled?: boolean };
  time_zone?: string;
  /** Campaigns running through the old V1 systemd lane, not yet in the V2 database. */
  v1_lane_campaigns?: V1LaneCampaign[];
  test_send?: { enabled: boolean; per_hour: number; per_day: number; sender: string };
}

export interface DriveDocument extends DriveLinkRef {
  gmail_url: string | null;
  in_crm: boolean;
  crm: {
    revision_no: number;
    quote_number: string;
    opportunity_id: string;
    opportunity_title: string;
    organization_name: string | null;
  } | null;
  ledger_crm_status: string | null;
}

export interface DriveFolder {
  folder_id: string | null;
  folder_url: string | null;
  case_key: string | null;
  documents: DriveDocument[];
  quote_numbers: string[];
  in_crm: number;
  organization_name: string | null;
}

export interface DriveArchiveResponse {
  configured: boolean;
  source: "archive_ledger";
  ledgers: string[];
  folders: DriveFolder[];
  totals: { folders: number; documents: number; in_crm: number; not_in_crm: number };
  crm_revisions_without_drive_file: { sha256: string; quote_number: string; revision_no: number }[];
}

export interface ReviewResponse {
  archived_not_in_crm: (DriveLinkRef & { ledger_crm_status: string | null; gmail_url: string | null })[];
  open_assertions: { kind: string; resolution: string; count: number }[];
  ambiguous_organizations: {
    assertion_id: string;
    value_norm: string;
    ambiguity_note: string | null;
    source_record_id: string;
  }[];
  drive_configured: boolean;
}

export interface WorkQueueItem {
  kind: string;
  reason: string;
  next_action: string;
  subject_ids: Record<string, string>;
  age_days: number | null;
  label: string | null;
}

export interface WorkQueueResponse {
  items: WorkQueueItem[];
  total: number;
  /** Items per kind across the whole queue, not just this page. */
  counts?: Record<string, number>;
  limit: number;
  offset: number;
}

/**
 * One entry of `GET /v2/cockpit/opportunities/{id}/timeline` — a case's domain event or a
 * synthetic «cotización enviada». `payload` holds only the stage/origin/close keys
 * (`TIMELINE_PAYLOAD_KEYS` in apps/api); `actor_display_name` is null for a worker or migrator
 * event and for synthetic entries.
 */
export interface TimelineEntry {
  entry_kind: "domain_event" | "quotation_sent";
  occurred_at: string;
  event_type: string | null;
  aggregate_kind: string | null;
  aggregate_id: string | null;
  actor_operator_id: string | null;
  actor_display_name: string | null;
  payload: {
    from_stage?: string;
    to_stage?: string;
    stage?: string;
    close_reason?: string | null;
    reopened?: boolean;
    from?: string | null;
    to?: string | null;
    from_origin?: string | null;
    to_origin?: string | null;
    /** opportunity.pause_set (2026-11-13). */
    from_paused_until?: string | null;
    from_reason?: string | null;
    to_paused_until?: string | null;
    to_reason?: string | null;
  } | null;
  quote_id: string | null;
  quote_number: string | null;
  revision_no: number | null;
  pdf_sha256: string | null;
}

/** `GET /v2/cockpit/opportunities/{id}/timeline` — oldest first. */
export interface TimelineResponse {
  opportunity_id: string;
  entries: TimelineEntry[];
}

/** `GET /v2/workspace/mail-sync` — whether the Gmail capture is running (Phase 4a). */
/** One quote number the captured Gmail shows (`/v2/workspace/mail-quote-numbers`). No client data. */
export interface MailQuoteNumber {
  /** As the capture proposed it from an attachment name, e.g. «CN01247» (no year). */
  quote_number: string;
  first_seen_at: string;
  messages: number;
}

export interface MailQuoteNumbersResponse {
  items: MailQuoteNumber[];
}

export interface MailSyncStatus {
  state: "ok" | "late" | "stopped" | "not_started" | "not_configured";
  authorization_state: string | null;
  last_synced_at: string | null;
  minutes_since_sync: number | null;
  late_after_minutes: number;
}

/** One equipment line: a taxonomy family (one brand each), the same six Marketing filters on. */
export interface EquipmentLine {
  family_id: string;
  name: string;
  color: string | null;
  brand_ids: string[];
  crm_people: number;
  address_only: number;
  institutions: number;
}

export interface InterestPerson {
  key: string;
  address: string;
  address_ref: string;
  contact_point_id: string | null;
  person_id: string | null;
  display_name: string | null;
  organization_ids: string[];
  /** A person the CRM records, or only an address seen in historical evidence. */
  link: "crm_person" | "address_only";
  interests: AudienceInterest[];
}

export interface InterestInstitution {
  organization_id: string;
  name: string | null;
  interests: AudienceInterest[];
}

export interface EquipmentInterestsResponse {
  lines: EquipmentLine[];
  persons: InterestPerson[];
  institutions: InterestInstitution[];
}

/** `GET /v2/workspace/history` — «Historial»: decisions in plain Spanish, newest first. */
export interface HistoryItem {
  receipt_id: string;
  at: string;
  operator: string;
  action: string;
  case: { opportunity_id: string; title: string } | null;
  organization: { organization_id: string; name: string } | null;
  /** Only automatic mail actions can be undone from here. */
  undo: { kind: "mail_rule"; receipt_id: string } | null;
  undone_at: string | null;
}

export interface HistoryResponse {
  items: HistoryItem[];
}


/** A «¿Es …?» guess about who wrote an email: `question_es` is the sentence to show. */
export interface PersonGuess {
  guess_id: string;
  address: string;
  person_id: string;
  person_name: string;
  organization_name: string | null;
  reasons: string[];
  question_es: string;
}

export interface CaseThreadMessage {
  message_id: string | null;
  sent_at: string | null;
  direction: "inbound" | "outbound" | string;
  /** Display name, else the sender's domain; never the full address. */
  from: string | null;
  subject: string | null;
  has_pdf: boolean;
  url: string | null;
  /** Guesses about the sender; absent from an older API. */
  person_guesses?: PersonGuess[];
}

export interface CaseThread {
  thread_id: string;
  subject: string | null;
  kind: "cliente" | "proveedor" | "interno";
  count: number;
  last_at: string | null;
  url: string | null;
  /** Newest first. */
  messages: CaseThreadMessage[];
}

/** `GET /v2/workspace/opportunities/{id}/threads`: the case's emails as Gmail cadenas. */
export interface CaseThreadsResponse {
  opportunity_id: string;
  threads: CaseThread[];
}

/**
 * `GET /v2/workspace/opportunities/{id}/messages/{message_id}`: one case email as plain text.
 * People by display name, else domain; `quoted` is the earlier conversation the email carries.
 */
export interface CaseMessage {
  message_id: string;
  subject: string | null;
  from: string | null;
  to: string[];
  cc: string[];
  sent_at: string | null;
  text: string;
  quoted: string | null;
  /** The body was longer than the reader shows: the rest is in Gmail. */
  truncated: boolean;
  attachments: { filename: string; size: number | null }[];
}

/** `GET /v2/workspace/quote-readings`: the quote PDFs the quote reader refused. */
export interface QuoteReading {
  quote_number: string | null;
  revision_no: number | null;
  sent_at: string | null;
  code:
    | "not_origenlab_quote" | "too_many_disputed" | "net_mismatch" | "model_refused" | "unreadable"
    | "no_text_layer" | "request_failed" | "write_failed" | "hash_mismatch" | "attachment_not_in_eml"
    | "footer_copied" | "other";
  reader_version: string | null;
  recorded_at: string | null;
  opportunity_id: string | null;
  case_title: string | null;
}

export interface QuoteReadingsResponse {
  items: QuoteReading[];
}
