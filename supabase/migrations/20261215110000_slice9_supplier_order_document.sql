-- Slice 9 — the explicit link between a supplier order and the purchase document that invoices it or clears it
-- through customs (owner decision 2026-12-15: the cost of a sale used to GUESS it by supplier name and totals).
--
--   * #84 crm.supplier_order_document — one link: `supplier_order_id` + `purchase_document_id` + `kind`
--     (`factura`: the document is the order's invoice; `aduana`: the customs document that cleared it;
--     `distinta`: a person decided they are NOT the same purchase, so the «revisar» warning stops). Many to many: a
--     partial delivery has several invoices for one order, one customs document may clear several orders. Both ends
--     are durable (an order and an SII document); no foreign key into a rebuildable projection. Never deleted,
--     never rewritten: the API inserts and, to unlink, sets the removal columns together with who and why
--     (and bumps `version`). A pair is live once.
--   * crm.domain_event: aggregate kind 'supplier_order_document' (also taught to crm.domain_event_is_valid) and the
--     events supplier_order_document.linked / .unlinked. Full lists as left by 20261215100000_slice9_partner_transfer.sql
--     plus the new values.

set role origenlab_owner;

create table crm.supplier_order_document (
  id uuid primary key default gen_random_uuid(),
  supplier_order_id uuid not null references crm.supplier_order (id),
  purchase_document_id uuid not null references crm.purchase_document (id),
  kind text not null,
  linked_by_operator_id uuid not null references platform.operator (id),
  linked_at timestamptz not null default now(),
  version integer not null default 1,
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint supplier_order_document_kind_check check (kind in ('factura', 'aduana', 'distinta')),
  constraint supplier_order_document_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null
        and remove_reason is not null and btrim(remove_reason) <> '')
  )
);

comment on table crm.supplier_order_document is
  'DOMAIN.md §8 #84 — the explicit link from a purchase document to a supplier order it invoices (factura) or clears through customs (aduana), or the decision that they are NOT the same purchase (distinta). Many to many; a pair is live once. Never deleted or rewritten: an unlink sets removed_at, removed_by_operator_id and remove_reason together and bumps version.';

create unique index supplier_order_document_one_live_pair
  on crm.supplier_order_document (supplier_order_id, purchase_document_id) where removed_at is null;
create index supplier_order_document_supplier_order_idx on crm.supplier_order_document (supplier_order_id);
create index supplier_order_document_purchase_document_idx on crm.supplier_order_document (purchase_document_id);
create index supplier_order_document_linked_by_idx on crm.supplier_order_document (linked_by_operator_id);
create index supplier_order_document_removed_by_idx on crm.supplier_order_document (removed_by_operator_id);

create trigger supplier_order_document_never_deleted
  before delete on crm.supplier_order_document
  for each row execute function platform.reject_mutation('never deleted (unlink via removed_at)');

revoke all on crm.supplier_order_document from public, anon, authenticated, service_role;
grant select, insert on crm.supplier_order_document to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason, version) on crm.supplier_order_document to origenlab_api;

alter table crm.supplier_order_document enable row level security;

create policy origenlab_api_select on crm.supplier_order_document for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.supplier_order_document for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.supplier_order_document for update to origenlab_api using (true) with check (true);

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
           when 'partner_transfer'          then 'partner_transfer'
           when 'finance_document'          then 'finance_document'
           when 'supplier_order_document'   then 'supplier_order_document'
         end;
$$;
comment on function crm.domain_event_is_valid(text, text, smallint, jsonb) is
  'CHECK helper for crm.domain_event: payload is an object, payload_version is defined, event_type family matches aggregate_kind — including the three commercial-case families (DOMAIN.md §3.6), campaign_block (§7 #37), note (§7 #44), fx_rate (§7 #52), cost_parameter (§7 #53), bidder (§7 #60–#61), notice (§7 #28), todo (§7 #68), invoice (§7 #70) and the four Finanzas aggregates expense, supplier_order, monthly_target, partner_rule (§8 #73–#76), purchase_document and tax_period (§8 #77–#78), purchase_allocation (§8 #79), tax_giro (§8 #80), partner_transfer (§8 #81) and finance_document (§8 #83). SECURITY INVOKER.';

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
  'purchase_document', 'tax_period', 'purchase_allocation', 'tax_giro',
  'partner_transfer', 'finance_document', 'supplier_order_document'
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
  'tax_giro.recorded', 'tax_giro.closed',
  'opportunity.won_amount_set', 'purchase_document.reclassified',
  'opportunity.distributed_set',
  'opportunity.advance_received_set',
  'partner_transfer.registered', 'partner_transfer.updated', 'partner_transfer.confirmed',
  'partner_transfer.removed', 'partner_transfer.restored', 'partner_transfer.allocated',
  'finance_document.attached', 'finance_document.removed',
  'supplier_order_document.linked', 'supplier_order_document.unlinked'
));

reset role;
