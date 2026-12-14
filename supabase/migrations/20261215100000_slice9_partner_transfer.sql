-- Slice 9 — «Finanzas desde cero»: what the partners hand over and take back, split into what it paid for,
-- and a document on any finance row (owner design 2026-12-14).
--
--   * #81 crm.partner_transfer — one money movement between a partner and the company: `partner` (partner_a,
--     partner_b), `direction` (in = the partner hands money over, out = the company pays the partner),
--     `transferred_on`, `amount_clp` (whole pesos > 0), `paid_to` (empresa, or proveedor when the partner paid a
--     supplier directly: an entrega already separated). Registered by one operator and confirmed by ANOTHER
--     (`confirmed_by_operator_id <> registered_by_operator_id`). Versioned. Never deleted: removed with who, when
--     and why, and restorable (the three removal columns return to null together).
--   * #82 crm.partner_transfer_allocation — what an `in` transfer paid for: one amount pointing at exactly one of a
--     supplier order, a purchase document, an expense, a case or a «retiro». Live amounts never exceed the
--     transfer's, and a transfer cannot shrink below, or be removed while it holds, live allocations: one INVOKER
--     trigger guard on both tables. The API inserts and removes (removal columns only), never rewrites.
--   * #83 crm.finance_document — a PDF, JPEG or PNG attached to any finance row (`subject_kind` + `subject_id`,
--     no foreign key: the subject lives in six tables and none of them is ever deleted). Bytes in the private
--     bucket crm-documents under finance/<sha256>.<ext>. Never rewritten; removed once.
--   * crm.supplier_order.paid_by (empresa, partner_a, partner_b): who paid the order, as crm.expense already says.
--   * crm.domain_event: aggregate kinds 'partner_transfer' and 'finance_document' (also taught to
--     crm.domain_event_is_valid) and the events partner_transfer.registered / .updated / .confirmed / .removed /
--     .restored / .allocated and finance_document.attached / .removed. Full lists as left by
--     20261212100000_slice9_advance_received.sql (types) and 20261208100000_slice9_tax_giro.sql (kinds, helper),
--     plus the new values.

set role origenlab_owner;

-- ── #81 crm.partner_transfer ──────────────────────────────────────────────────────────────────
create table crm.partner_transfer (
  id uuid primary key default gen_random_uuid(),
  partner text not null,
  direction text not null,
  transferred_on date not null,
  amount_clp bigint not null,
  paid_to text not null default 'empresa',
  notes text,
  registered_by_operator_id uuid not null references platform.operator (id),
  confirmed_at timestamptz,
  confirmed_by_operator_id uuid references platform.operator (id),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint partner_transfer_partner_check check (partner in ('partner_a', 'partner_b')),
  constraint partner_transfer_direction_check check (direction in ('in', 'out')),
  constraint partner_transfer_amount_positive check (amount_clp > 0),
  constraint partner_transfer_paid_to_check check (paid_to in ('empresa', 'proveedor')),
  constraint partner_transfer_confirmed_all_or_none check ((confirmed_at is null) = (confirmed_by_operator_id is null)),
  constraint partner_transfer_confirmed_by_another check (
    confirmed_by_operator_id is null or confirmed_by_operator_id <> registered_by_operator_id),
  constraint partner_transfer_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null
        and remove_reason is not null and btrim(remove_reason) <> '')
  )
);

comment on table crm.partner_transfer is
  'DOMAIN.md §8 #81 — one movement of money between a partner (partner_a, partner_b) and the company: direction in (the partner hands money over: an entrega, or a payment straight to a supplier with paid_to proveedor) or out (the company pays the partner: «te volvió», a retiro). amount_clp is whole pesos > 0. Registered by one operator, confirmed by a different one. Versioned; never deleted, removed with who, when and why and restorable.';

create index partner_transfer_registered_by_idx on crm.partner_transfer (registered_by_operator_id);
create index partner_transfer_confirmed_by_idx on crm.partner_transfer (confirmed_by_operator_id);
create index partner_transfer_removed_by_idx on crm.partner_transfer (removed_by_operator_id);

create trigger partner_transfer_never_deleted
  before delete on crm.partner_transfer
  for each row execute function platform.reject_mutation('never deleted (remove a transfer via removed_at)');

revoke all on crm.partner_transfer from public, anon, authenticated, service_role;
grant select, insert, update on crm.partner_transfer to origenlab_api;

alter table crm.partner_transfer enable row level security;

create policy origenlab_api_select on crm.partner_transfer for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.partner_transfer for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.partner_transfer for update to origenlab_api using (true) with check (true);

-- ── #82 crm.partner_transfer_allocation ───────────────────────────────────────────────────────
create table crm.partner_transfer_allocation (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references crm.partner_transfer (id),
  amount_clp bigint not null,
  supplier_order_id uuid references crm.supplier_order (id),
  purchase_document_id uuid references crm.purchase_document (id),
  expense_id uuid references crm.expense (id),
  opportunity_id uuid references crm.opportunity (id),
  is_retiro boolean not null default false,
  note text,
  created_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint partner_transfer_allocation_amount_positive check (amount_clp > 0),
  constraint partner_transfer_allocation_one_target check (
    num_nonnulls(supplier_order_id, purchase_document_id, expense_id, opportunity_id)
      + case when is_retiro then 1 else 0 end = 1),
  constraint partner_transfer_allocation_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null
        and remove_reason is not null and btrim(remove_reason) <> '')
  )
);

comment on table crm.partner_transfer_allocation is
  'DOMAIN.md §8 #82 — what an entrega paid for: amount_clp (whole pesos > 0) pointing at exactly one of a supplier order, a purchase document, an expense, a case or a retiro (is_retiro). The live amounts of a transfer never exceed its amount (guard trigger). Never rewritten or deleted: removed once (removed_at, removed_by_operator_id, remove_reason).';

create index partner_transfer_allocation_transfer_idx on crm.partner_transfer_allocation (transfer_id);
create index partner_transfer_allocation_supplier_order_idx on crm.partner_transfer_allocation (supplier_order_id);
create index partner_transfer_allocation_purchase_document_idx on crm.partner_transfer_allocation (purchase_document_id);
create index partner_transfer_allocation_expense_idx on crm.partner_transfer_allocation (expense_id);
create index partner_transfer_allocation_opportunity_idx on crm.partner_transfer_allocation (opportunity_id);
create index partner_transfer_allocation_created_by_idx on crm.partner_transfer_allocation (created_by_operator_id);
create index partner_transfer_allocation_removed_by_idx on crm.partner_transfer_allocation (removed_by_operator_id);

create trigger partner_transfer_allocation_never_deleted
  before delete on crm.partner_transfer_allocation
  for each row execute function platform.reject_mutation('never deleted (remove an allocation via removed_at)');

-- One guard for both tables: a live allocation set never exceeds its transfer, and a transfer holding live
-- allocations is neither shrunk below them nor removed. The transfer row is locked so two writers queue.
create function crm.partner_transfer_allocation_guard() returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  v_amount bigint;
  v_removed timestamptz;
  v_live bigint;
begin
  if tg_table_name = 'partner_transfer_allocation' then
    select t.amount_clp, t.removed_at into v_amount, v_removed
      from crm.partner_transfer t where t.id = new.transfer_id for update;
    if v_removed is not null then
      raise exception 'crm.partner_transfer_allocation: a removed transfer takes no allocation' using errcode = '23514';
    end if;
    select coalesce(sum(a.amount_clp), 0) into v_live
      from crm.partner_transfer_allocation a where a.transfer_id = new.transfer_id and a.removed_at is null;
    if v_live + new.amount_clp > v_amount then
      raise exception 'crm.partner_transfer_allocation: the allocations (%) would exceed the transfer (%)',
        v_live + new.amount_clp, v_amount using errcode = '23514';
    end if;
  else
    select coalesce(sum(a.amount_clp), 0) into v_live
      from crm.partner_transfer_allocation a where a.transfer_id = new.id and a.removed_at is null;
    if new.removed_at is not null and v_live > 0 then
      raise exception 'crm.partner_transfer: a transfer holding allocations cannot be removed' using errcode = '23514';
    end if;
    if new.amount_clp < v_live then
      raise exception 'crm.partner_transfer: the amount (%) is below what is allocated (%)', new.amount_clp, v_live
        using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

create trigger partner_transfer_allocation_within_transfer
  before insert on crm.partner_transfer_allocation
  for each row execute function crm.partner_transfer_allocation_guard();
create trigger partner_transfer_covers_allocations
  before update of amount_clp, removed_at on crm.partner_transfer
  for each row execute function crm.partner_transfer_allocation_guard();

revoke all on crm.partner_transfer_allocation from public, anon, authenticated, service_role;
grant select, insert on crm.partner_transfer_allocation to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason) on crm.partner_transfer_allocation to origenlab_api;

alter table crm.partner_transfer_allocation enable row level security;

create policy origenlab_api_select on crm.partner_transfer_allocation for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.partner_transfer_allocation for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.partner_transfer_allocation for update to origenlab_api using (true) with check (true);

-- ── #83 crm.finance_document ──────────────────────────────────────────────────────────────────
create table crm.finance_document (
  id uuid primary key default gen_random_uuid(),
  subject_kind text not null,
  subject_id uuid not null,
  kind text not null,
  storage_bucket text not null default 'crm-documents',
  storage_path text not null,
  sha256 text not null,
  content_type text not null,
  byte_size integer not null,
  original_filename text not null,
  attached_by_operator_id uuid not null references platform.operator (id),
  attached_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint finance_document_subject_kind_check check (subject_kind in (
    'partner_transfer', 'expense', 'supplier_order', 'purchase_document', 'invoice', 'tax_giro')),
  constraint finance_document_kind_check check (kind in ('factura', 'boleta', 'comprobante', 'oc', 'aduana', 'otro')),
  constraint finance_document_bucket_check check (storage_bucket = 'crm-documents'),
  constraint finance_document_path_shape check (storage_path ~ '^finance/[0-9a-f]{64}[.](pdf|jpg|png)$'),
  constraint finance_document_sha256_shape check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint finance_document_content_type_check check (content_type in ('application/pdf', 'image/jpeg', 'image/png')),
  constraint finance_document_size_check check (byte_size between 1 and 20971520),
  constraint finance_document_filename_shape check (length(btrim(original_filename)) between 1 and 255),
  constraint finance_document_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null
        and remove_reason is not null and btrim(remove_reason) <> '')
  )
);

comment on table crm.finance_document is
  'DOMAIN.md §8 #83 — a PDF, JPEG or PNG a person attached to any finance row (subject_kind + subject_id: a transfer, expense, supplier order, purchase document, invoice or giro; no foreign key, the six tables are never deleted). Bytes in the private bucket crm-documents under finance/<sha256>.<ext>. Never rewritten or deleted: removed once with who and why.';

create unique index finance_document_one_live_copy
  on crm.finance_document (subject_kind, subject_id, sha256) where removed_at is null;
create index finance_document_subject_idx on crm.finance_document (subject_kind, subject_id);
create index finance_document_attached_by_idx on crm.finance_document (attached_by_operator_id);
create index finance_document_removed_by_idx on crm.finance_document (removed_by_operator_id);

create trigger finance_document_never_deleted
  before delete on crm.finance_document
  for each row execute function platform.reject_mutation('never deleted (remove a document via removed_at)');

revoke all on crm.finance_document from public, anon, authenticated, service_role;
grant select, insert on crm.finance_document to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason) on crm.finance_document to origenlab_api;

alter table crm.finance_document enable row level security;

create policy origenlab_api_select on crm.finance_document for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.finance_document for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.finance_document for update to origenlab_api using (true) with check (true);

-- ── crm.supplier_order.paid_by ────────────────────────────────────────────────────────────────
alter table crm.supplier_order
  add column paid_by text not null default 'empresa',
  add constraint supplier_order_paid_by_check check (paid_by in ('empresa', 'partner_a', 'partner_b'));
comment on column crm.supplier_order.paid_by is 'Who paid the order: the company or a partner, as crm.expense.paid_by.';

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
  'partner_transfer', 'finance_document'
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
  'finance_document.attached', 'finance_document.removed'
));

reset role;
