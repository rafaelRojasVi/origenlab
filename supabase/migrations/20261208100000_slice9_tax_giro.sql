-- Slice 9 — «Giros del SII» (owner request 2026-12-07): the tax bills the SII has actually issued.
--
-- «Pagar IVA / giros» showed an estimate per month; the SII holds the real giros (folio, due date, balance).
-- A local read-only robot reads them daily and posts the full list of giros vigentes.
--
--   * #80 crm.tax_giro — one row per SII giro folio: period, form, issued_on, due_on, balance (CLP > 0),
--     status vigente | cerrado, first/last seen, closed_seen_on (set exactly when cerrado). A machine fact,
--     never deleted; the API inserts, and updates only what a later read can change.
--   * crm.domain_event: aggregate kind 'tax_giro' (also taught to crm.domain_event_is_valid) and the events
--     tax_giro.recorded / .closed. Full lists as left by 20261206100000_slice9_purchase_allocation.sql,
--     plus the new values.

set role origenlab_owner;

create table crm.tax_giro (
  id uuid primary key default gen_random_uuid(),
  folio bigint not null,
  period date not null,
  form smallint not null,
  issued_on date not null,
  due_on date not null,
  balance bigint not null,
  status text not null default 'vigente',
  first_seen_on date not null,
  last_seen_on date not null,
  closed_seen_on date,
  constraint tax_giro_folio_key unique (folio),
  constraint tax_giro_period_first_day check (period = date_trunc('month', period)::date),
  constraint tax_giro_balance_positive check (balance > 0),
  constraint tax_giro_status_check check (status in ('vigente', 'cerrado')),
  constraint tax_giro_closed_shape check ((status = 'cerrado') = (closed_seen_on is not null))
);

comment on table crm.tax_giro is
  'DOMAIN.md §8 #80 — one SII giro (tax bill) by folio, as read by the local robot: period (first day of the month), form, issued_on, due_on, balance (CLP > 0), status vigente | cerrado (closed_seen_on: the read on which it stopped being listed, paid or annulled at the SII). Never deleted.';

create trigger tax_giro_never_deleted
  before delete on crm.tax_giro
  for each row execute function platform.reject_mutation('never deleted (a giro that left the SII list is closed)');

revoke all on crm.tax_giro from public, anon, authenticated, service_role;
grant select, insert on crm.tax_giro to origenlab_api;
grant update (period, form, issued_on, due_on, balance, status, last_seen_on, closed_seen_on) on crm.tax_giro to origenlab_api;

alter table crm.tax_giro enable row level security;

create policy origenlab_api_select on crm.tax_giro for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.tax_giro for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.tax_giro for update to origenlab_api using (true) with check (true);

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
           when 'purchase_allocation'       then 'purchase_allocation'
         when 'tax_giro'                  then 'tax_giro'
         end;
$$;
comment on function crm.domain_event_is_valid(text, text, smallint, jsonb) is
  'CHECK helper for crm.domain_event: payload is an object, payload_version is defined, event_type family matches aggregate_kind — including the three commercial-case families (DOMAIN.md §3.6), campaign_block (§7 #37), note (§7 #44), fx_rate (§7 #52), cost_parameter (§7 #53), bidder (§7 #60–#61), notice (§7 #28), todo (§7 #68), invoice (§7 #70) and the four Finanzas aggregates expense, supplier_order, monthly_target, partner_rule (§8 #73–#76), purchase_document and tax_period (§8 #77–#78), purchase_allocation (§8 #79) and tax_giro (§8 #80). SECURITY INVOKER.';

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
  'purchase_document', 'tax_period', 'purchase_allocation', 'tax_giro'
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
  'tax_period.recorded',
  'purchase_allocation.added', 'purchase_allocation.removed',
  'tax_giro.recorded', 'tax_giro.closed'
));

reset role;
