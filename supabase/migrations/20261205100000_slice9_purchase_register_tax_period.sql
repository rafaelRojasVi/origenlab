-- Slice 9 — «IVA del mes»: the SII purchase register kept whole, and one row per month for the F29.
--
-- Owner request 2026-12-04: she invoices as a persona natural and pays the monthly IVA by the F29
-- (IVA débito of the sales − IVA crédito of the purchases, a surplus carried forward as «remanente»,
-- plus a PPM). Nobody keeps the books, so the dashboard must show each month's IVA. The purchase-register
-- import (#960) kept only the operating rows, as crm.expense, and dropped goods for resale, freight, customs
-- declarations and credit notes: the rows with the biggest IVA crédito.
--
--   * #77 crm.purchase_document — one SII purchase document (doc_type + supplier RUT + folio, unique),
--     the four CLP amounts, its classification (gasto, mercaderia, flete, importacion, nota_credito),
--     the case it belongs to (opportunity_id, optional) and the operating expense created from it
--     (expense_id, only for a gasto). A nota de crédito is stored with positive amounts and doc_type 61:
--     the reads subtract it. Never physically deleted. The API holds select/insert; the worker nothing.
--   * #78 crm.tax_period — one row per month (period = its first day, unique): what the owner recorded of
--     that month's F29 (PPM, total, the day and amount paid) and, when she typed them, the F29's own
--     débito/crédito/remanente. Written only by record-tax-period; the estimate is computed on read.
--   * crm.domain_event: aggregate kinds 'purchase_document' and 'tax_period' (also taught to
--     crm.domain_event_is_valid) and the events purchase_document.imported and tax_period.recorded. Full
--     lists as left by 20261204100000_slice9_case_payment_terms.sql (types) and 20261122100000 (kinds
--     and the helper), plus the new values.

set role origenlab_owner;

create table crm.purchase_document (
  id uuid primary key default gen_random_uuid(),
  doc_type integer not null,
  supplier_rut text not null,
  supplier_name text not null,
  folio bigint not null,
  issued_on date not null,
  exempt_amount bigint not null default 0,
  net_amount bigint not null default 0,
  vat_recoverable bigint not null default 0,
  vat_non_recoverable bigint not null default 0,
  total_amount bigint not null,
  classification text not null,
  opportunity_id uuid references crm.opportunity (id),
  expense_id uuid references crm.expense (id),
  source_file_sha256 text not null,
  created_at timestamptz not null default now(),
  imported_by_operator_id uuid references platform.operator (id),
  constraint purchase_document_key unique (doc_type, supplier_rut, folio),
  constraint purchase_document_folio_positive check (folio > 0),
  constraint purchase_document_rut_nonblank check (length(btrim(supplier_rut)) > 0),
  constraint purchase_document_amounts_nonnegative check (
    exempt_amount >= 0 and net_amount >= 0 and vat_recoverable >= 0
    and vat_non_recoverable >= 0 and total_amount >= 0),
  constraint purchase_document_classification_check check (
    classification in ('gasto', 'mercaderia', 'flete', 'importacion', 'nota_credito')),
  -- Only a gasto becomes an expense.
  constraint purchase_document_expense_only_gasto check (expense_id is null or classification = 'gasto')
);

comment on table crm.purchase_document is
  'DOMAIN.md §8 #77 — one SII purchase document (doc_type + supplier RUT + folio, unique) from the «Registro de Compras» CSV: CLP amounts including IVA recuperable, its classification (gasto, mercaderia, flete, importacion, nota_credito), the case it belongs to and the operating expense created from it. A nota de crédito is stored positive (doc_type 61); reads subtract it. Never physically deleted.';

create index purchase_document_issued_idx on crm.purchase_document (issued_on);
create index purchase_document_opportunity_idx on crm.purchase_document (opportunity_id) where opportunity_id is not null;
create index purchase_document_expense_idx on crm.purchase_document (expense_id) where expense_id is not null;
create index purchase_document_imported_by_idx on crm.purchase_document (imported_by_operator_id) where imported_by_operator_id is not null;

create trigger purchase_document_never_deleted
  before delete on crm.purchase_document
  for each row execute function platform.reject_mutation('never deleted (an SII document stays on record)');

revoke all on crm.purchase_document from public, anon, authenticated, service_role;
grant select, insert on crm.purchase_document to origenlab_api;

alter table crm.purchase_document enable row level security;

create policy origenlab_api_select on crm.purchase_document for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.purchase_document for insert to origenlab_api with check (true);

create table crm.tax_period (
  id uuid primary key default gen_random_uuid(),
  period date not null,
  vat_debit bigint,
  vat_credit bigint,
  carried_credit bigint,
  ppm_rate numeric(6,5),
  ppm_amount bigint,
  f29_total bigint,
  paid_on date,
  paid_amount bigint,
  source text not null default 'estimado',
  notes text,
  version integer not null default 1,
  set_by_operator_id uuid references platform.operator (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tax_period_period_key unique (period),
  constraint tax_period_first_day check (extract(day from period) = 1),
  constraint tax_period_source_check check (source in ('estimado', 'f29')),
  constraint tax_period_ppm_rate_range check (ppm_rate is null or ppm_rate between 0 and 1),
  constraint tax_period_amounts_nonnegative check (
    coalesce(vat_debit, 0) >= 0 and coalesce(vat_credit, 0) >= 0 and coalesce(carried_credit, 0) >= 0
    and coalesce(ppm_amount, 0) >= 0 and coalesce(f29_total, 0) >= 0 and coalesce(paid_amount, 0) >= 0),
  -- A payment is a day and an amount together.
  constraint tax_period_paid_together check ((paid_on is null) = (paid_amount is null)),
  constraint tax_period_version_positive check (version >= 1)
);

comment on table crm.tax_period is
  'DOMAIN.md §8 #78 — one row per month (period = first day): the owner''s record of that month''s F29 (PPM, total, the day and amount paid; source estimado | f29, and the F29''s own débito/crédito/remanente when typed). Written only by record-tax-period; the IVA estimate is computed on read from crm.invoice and crm.purchase_document.';

create index tax_period_set_by_idx on crm.tax_period (set_by_operator_id) where set_by_operator_id is not null;

revoke all on crm.tax_period from public, anon, authenticated, service_role;
grant select, insert, update on crm.tax_period to origenlab_api;

alter table crm.tax_period enable row level security;

create policy origenlab_api_select on crm.tax_period for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.tax_period for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.tax_period for update to origenlab_api using (true) with check (true);

create or replace function crm.domain_event_is_valid(
  p_aggregate_kind text, p_event_type text, p_payload_version smallint, p_payload jsonb
) returns boolean
language sql immutable set search_path = pg_catalog
as $$
  select p_payload is not null
     and jsonb_typeof(p_payload) = 'object'
     and p_payload_version = 1
     and split_part(p_event_type, '.', 1) = case p_aggregate_kind
           when 'organization'              then 'organization'
           when 'person'                    then 'person'
           when 'affiliation'               then 'affiliation'
           when 'address'                   then 'address'
           when 'contact_point'             then 'contact_point'
           when 'organization_relationship' then 'relationship'
           when 'opportunity'               then 'opportunity'
           when 'opportunity_participant'   then 'participant'
           when 'opportunity_organization'  then 'case_organization'
           when 'opportunity_interest'      then 'case_interest'
           when 'opportunity_evidence'      then 'case_evidence'
           when 'task'                      then 'task'
           when 'activity'                  then 'activity'
           when 'quote'                     then 'quote'
           when 'quote_revision'            then 'quote_revision'
           when 'campaign'                  then 'campaign'
           when 'campaign_block'            then 'campaign_block'
           when 'send_attempt'              then 'send_attempt'
           when 'contact_control'           then 'contact_control'
           when 'send_control'              then 'send_control'
           when 'operator'                  then 'operator'
           when 'assertion'                 then 'assertion'
           when 'source_record'             then 'source_record'
           when 'product'                   then 'product'
           when 'note'                      then 'note'
           when 'fx_rate'                   then 'fx_rate'
           when 'cost_parameter'            then 'cost_parameter'
           when 'bidder'                    then 'bidder'
           when 'notice'                    then 'notice'
           when 'todo'                      then 'todo'
           when 'invoice'                   then 'invoice'
           when 'expense'                   then 'expense'
           when 'supplier_order'            then 'supplier_order'
           when 'monthly_target'            then 'monthly_target'
           when 'partner_rule'              then 'partner_rule'
           when 'purchase_document'         then 'purchase_document'
           when 'tax_period'                then 'tax_period'
         end;
$$;
comment on function crm.domain_event_is_valid(text, text, smallint, jsonb) is
  'CHECK helper for crm.domain_event: payload is an object, payload_version is defined, event_type family matches aggregate_kind — including the three commercial-case families (DOMAIN.md §3.6), campaign_block (§7 #37), note (§7 #44), fx_rate (§7 #52), cost_parameter (§7 #53), bidder (§7 #60–#61), notice (§7 #28), todo (§7 #68), invoice (§7 #70) and the four Finanzas aggregates expense, supplier_order, monthly_target, partner_rule (§8 #73–#76), purchase_document and tax_period (§8 #77–#78). SECURITY INVOKER.';

alter table crm.domain_event drop constraint domain_event_aggregate_kind_check;
alter table crm.domain_event add constraint domain_event_aggregate_kind_check check (aggregate_kind in (
  'organization', 'person', 'affiliation', 'address', 'contact_point', 'organization_relationship',
  'opportunity', 'opportunity_participant', 'opportunity_organization', 'opportunity_interest',
  'opportunity_evidence', 'task', 'activity', 'quote', 'quote_revision',
  'campaign', 'campaign_block', 'send_attempt', 'contact_control', 'send_control', 'operator',
  'assertion', 'source_record', 'product', 'note',
  'fx_rate', 'cost_parameter',
  'bidder', 'notice', 'todo', 'invoice',
  'expense', 'supplier_order', 'monthly_target', 'partner_rule',
  'purchase_document', 'tax_period'
));

alter table crm.domain_event drop constraint domain_event_type_check;
alter table crm.domain_event add constraint domain_event_type_check check (event_type in (
  'organization.created', 'organization.confirmed', 'organization.merged', 'organization.updated',
  'organization.archived', 'organization.restored', 'organization.identifier_added',
  'organization.identifier_removed', 'organization.domain_added', 'organization.domain_removed',
  'organization.domain_restored', 'organization.product_line_linked',
  'organization.product_line_unlinked', 'person.created', 'person.confirmed', 'person.merged',
  'person.updated', 'person.archived', 'person.restored', 'affiliation.opened',
  'affiliation.closed', 'address.added', 'address.superseded', 'contact_point.created',
  'contact_point.confirmed', 'contact_point.updated', 'contact_point.deactivated',
  'relationship.changed', 'opportunity.created', 'opportunity.staged',
  'opportunity.organization_set', 'opportunity.closed', 'opportunity.stage_corrected',
  'participant.added', 'participant.linked', 'participant.primary_changed', 'participant.ended',
  'case_organization.added', 'case_organization.role_confirmed', 'case_organization.ended',
  'case_interest.added', 'case_evidence.linked', 'case_evidence.unlinked', 'task.created',
  'task.completed', 'task.cancelled', 'activity.linked', 'quote.created',
  'quote_revision.transitioned', 'quote_revision.superseded', 'quote_revision.historical_recorded',
  'campaign.transitioned', 'campaign.approved', 'campaign.override_granted',
  'campaign.dry_run_recorded', 'campaign.draft_created', 'campaign.draft_content_saved',
  'campaign.audience_frozen', 'campaign.planning_set', 'campaign.planning_cleared',
  'campaign_block.placed', 'campaign_block.lifted', 'send_attempt.submission_changed',
  'send_attempt.delivery_changed', 'contact_control.added', 'contact_control.revoked',
  'contact_control.evidence_linked', 'send_control.changed', 'operator.changed',
  'assertion.promoted', 'assertion.unsubscribe_review_opened',
  'assertion.unsubscribe_review_dismissed', 'assertion.supplier_candidate_confirmed',
  'assertion.supplier_candidate_rejected', 'source_record.quarantined',
  'source_record.migration_manifest_recorded', 'source_record.review_noted', 'note.created',
  'note.revised', 'note.archived', 'product.created', 'product.updated',
  'product.content_confirmed', 'product.image_added', 'product.image_updated',
  'product.cost_recorded', 'organization.supplier_terms_set', 'fx_rate.recorded',
  'cost_parameter.set', 'source_record.document_line_reviewed', 'assertion.triage_reviewed',
  'opportunity.document_attached', 'opportunity.document_removed', 'product.document_recorded',
  'product.document_retired', 'organization.price_list_recorded', 'organization.price_list_retired',
  'product.merged',
  'quote_revision.opened', 'quote_revision.draft_saved',
  'product.model_alias_added', 'product.model_alias_retired',
  'bidder.profile_saved', 'bidder.document_added', 'bidder.document_retired',
  'opportunity.bid_preparation_requested', 'opportunity.tender_status_set', 'notice.promoted',
  'notice.reviewed',
  'source_record.prospect_reviewed', 'source_record.prospect_edited',
  'source_record.prospect_search_requested', 'source_record.prospect_email_drafted',
  'todo.created', 'todo.updated', 'todo.moved', 'todo.completed', 'todo.reopened', 'todo.deleted',
  'invoice.imported', 'invoice.case_set', 'invoice.paid', 'invoice.unpaid',
  'opportunity.origin_set',
  'opportunity.pause_set',
  'opportunity.follow_up_set',
  'expense.created', 'expense.updated', 'supplier_order.created', 'supplier_order.updated',
  'monthly_target.set', 'partner_rule.set',
  'quote_revision.supersession_cleared',
  'expense.removed',
  'opportunity.payment_terms_set',
  'purchase_document.imported',
  'tax_period.recorded'
));

reset role;
