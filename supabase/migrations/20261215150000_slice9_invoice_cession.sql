-- Slice 9 — factoring: a sales invoice ceded to a factoring company (2026-12-15, round 7).
--
--   * #86 crm.invoice_cession — one live cession per invoice: the day it was ceded (the SII «Registro de transferencia de
--     crédito» notice), the factoring company (name, optional RUT) and the amount ceded (<= the invoice total). The debtor pays the
--     factor, never the seller. Never deleted; undone with a removal (removed_at, removed_by_operator_id, remove_reason together).
--   * #87 crm.invoice_cession_payout — what the factor paid the seller: a `payout` (amount received on a day, plus what it retains
--     until the debtor pays) or a `release` of a retention later. The discount («diferencia de precio») is what remains of the amount
--     ceded after the payouts and the retention. Never deleted; removed with a reason.
--   * crm.finance_document accepts subject_kind invoice_cession (the SII notice as text, the settlement PDF).
--   * crm.domain_event: aggregate kind invoice_cession and the events ceded, undone, payout_recorded, payout_removed, release_recorded.

set role origenlab_owner;

create table crm.invoice_cession (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references crm.invoice (id),
  ceded_on date not null,
  factor_name text not null,
  factor_rut text,
  amount_ceded bigint not null,
  version integer not null default 1,
  created_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint invoice_cession_amount_positive check (amount_ceded > 0),
  constraint invoice_cession_factor_nonblank check (length(btrim(factor_name)) > 0),
  constraint invoice_cession_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null and remove_reason is not null and btrim(remove_reason) <> ''))
);
comment on table crm.invoice_cession is
  'DOMAIN.md §8 #86 — one sales invoice (crm.invoice) ceded to a factoring company: ceded_on, factor_name, factor_rut, amount_ceded (<= the invoice total). One live cession per invoice. The debtor pays the factor, so the client payment rows of a ceded invoice do not count. Never deleted; undone with removed_at, removed_by_operator_id and remove_reason together.';
create unique index invoice_cession_one_live on crm.invoice_cession (invoice_id) where removed_at is null;
create index invoice_cession_created_by_idx on crm.invoice_cession (created_by_operator_id);
create index invoice_cession_removed_by_idx on crm.invoice_cession (removed_by_operator_id);
create index invoice_cession_invoice_idx on crm.invoice_cession (invoice_id);

create table crm.invoice_cession_payout (
  id uuid primary key default gen_random_uuid(),
  cession_id uuid not null references crm.invoice_cession (id),
  kind text not null,
  paid_on date not null,
  amount_received bigint not null,
  retained_amount bigint not null default 0,
  finance_document_id uuid references crm.finance_document (id),
  recorded_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint invoice_cession_payout_kind_check check (kind in ('payout', 'release')),
  constraint invoice_cession_payout_received_positive check (amount_received > 0),
  constraint invoice_cession_payout_retained_check check (retained_amount >= 0 and (kind = 'payout' or retained_amount = 0)),
  constraint invoice_cession_payout_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null and remove_reason is not null and btrim(remove_reason) <> ''))
);
comment on table crm.invoice_cession_payout is
  'DOMAIN.md §8 #87 — what the factoring company paid the seller for a cession: a payout (amount_received on paid_on, retained_amount kept until the debtor pays) or a release of a retention later. The discount is amount_ceded minus the payouts'' amount_received and retained_amount. Never deleted; removed with a reason.';
create index invoice_cession_payout_cession_idx on crm.invoice_cession_payout (cession_id);
create index invoice_cession_payout_document_idx on crm.invoice_cession_payout (finance_document_id);
create index invoice_cession_payout_recorded_by_idx on crm.invoice_cession_payout (recorded_by_operator_id);
create index invoice_cession_payout_removed_by_idx on crm.invoice_cession_payout (removed_by_operator_id);

create trigger invoice_cession_never_deleted before delete on crm.invoice_cession
  for each row execute function platform.reject_mutation('never deleted (undo a cession via removed_at)');
create trigger invoice_cession_payout_never_deleted before delete on crm.invoice_cession_payout
  for each row execute function platform.reject_mutation('never deleted (remove a payout via removed_at)');

revoke all on crm.invoice_cession, crm.invoice_cession_payout from public, anon, authenticated, service_role;
grant select, insert on crm.invoice_cession, crm.invoice_cession_payout to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason, version) on crm.invoice_cession to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason) on crm.invoice_cession_payout to origenlab_api;

alter table crm.invoice_cession enable row level security;
alter table crm.invoice_cession_payout enable row level security;
create policy origenlab_api_select on crm.invoice_cession for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.invoice_cession for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.invoice_cession for update to origenlab_api using (true) with check (true);
create policy origenlab_api_select on crm.invoice_cession_payout for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.invoice_cession_payout for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.invoice_cession_payout for update to origenlab_api using (true) with check (true);

alter table crm.finance_document
  drop constraint finance_document_subject_kind_check,
  add constraint finance_document_subject_kind_check check (subject_kind in (
    'partner_transfer', 'expense', 'supplier_order', 'purchase_document', 'invoice', 'tax_giro', 'invoice_cession'));

do $$
declare
  def text;
  prev text;
begin
  select pg_get_functiondef('crm.domain_event_is_valid(text, text, smallint, jsonb)'::regprocedure) into def;
  prev := def;
  def := replace(def, '''row_payment''              then ''row_payment''',
                 '''row_payment''              then ''row_payment''' || chr(10) || '           when ''invoice_cession''          then ''invoice_cession''');
  if def = prev then raise exception 'slice9: domain_event_is_valid was not changed (invoice_cession)'; end if;
  execute def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_aggregate_kind_check' and conrelid = 'crm.domain_event'::regclass;
  prev := def;
  def := replace(def, '''row_payment''', '''row_payment'', ''invoice_cession''');
  if def = prev then raise exception 'slice9: domain_event_aggregate_kind_check was not changed (invoice_cession)'; end if;
  alter table crm.domain_event drop constraint domain_event_aggregate_kind_check;
  execute 'alter table crm.domain_event add constraint domain_event_aggregate_kind_check ' || def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_type_check' and conrelid = 'crm.domain_event'::regclass;
  prev := def;
  def := replace(def, '''row_payment.removed''::text', '''row_payment.removed''::text, ''invoice_cession.ceded''::text, ''invoice_cession.undone''::text, ''invoice_cession.payout_recorded''::text, ''invoice_cession.payout_removed''::text, ''invoice_cession.release_recorded''::text');
  if def = prev then raise exception 'slice9: domain_event_type_check was not changed (invoice_cession events)'; end if;
  alter table crm.domain_event drop constraint domain_event_type_check;
  execute 'alter table crm.domain_event add constraint domain_event_type_check ' || def;
end $$;

reset role;
