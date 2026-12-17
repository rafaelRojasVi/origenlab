-- Slice 9 — where to pay a supplier (2026-12-16).
--
--   * #88 crm.supplier_payee — the bank data to pay one supplier («Datos para pagar»), typed once and shown on every unpaid order of that
--     supplier in «Mi plata → Hay que pagar ahora» and in the text for Sebastián. supplier_key is the supplier part of
--     crm.supplier_order.supplier_name (the text before « — »), lower-case; the key «nosotros» holds the company's own account (where a
--     partner transfers money). Edited at the version read; never deleted.
--   * crm.domain_event accepts the aggregate kind supplier_payee and the event supplier_payee.saved.

set role origenlab_owner;

create table crm.supplier_payee (
  id uuid primary key default gen_random_uuid(),
  supplier_key text not null,
  details text not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by_operator_id uuid not null references platform.operator (id),
  updated_by_operator_id uuid references platform.operator (id),
  constraint supplier_payee_key_unique unique (supplier_key),
  constraint supplier_payee_key_shape check (supplier_key = lower(btrim(supplier_key)) and length(supplier_key) between 1 and 120),
  constraint supplier_payee_details_shape check (length(btrim(details)) between 1 and 2000)
);

comment on table crm.supplier_payee is
  'DOMAIN.md §8 #88 — the bank data to pay one supplier, typed once (details: a nombre de, banco, SWIFT/ABA, cuenta, referencia). supplier_key = lower(text before « — » of crm.supplier_order.supplier_name); «nosotros» = the company''s own account. Edited at the version read; never deleted.';

create index supplier_payee_created_by_idx on crm.supplier_payee (created_by_operator_id);
create index supplier_payee_updated_by_idx on crm.supplier_payee (updated_by_operator_id);

create trigger supplier_payee_never_deleted
  before delete on crm.supplier_payee
  for each row execute function platform.reject_mutation('never deleted (edit the details instead)');

revoke all on crm.supplier_payee from public, anon, authenticated, service_role;
grant select, insert on crm.supplier_payee to origenlab_api;
grant update (details, version, updated_at, updated_by_operator_id) on crm.supplier_payee to origenlab_api;

alter table crm.supplier_payee enable row level security;

create policy origenlab_api_select on crm.supplier_payee for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.supplier_payee for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.supplier_payee for update to origenlab_api using (true) with check (true);

-- One rewrite of the three lists (function, aggregate kinds, event types); each replace must really change the text.
do $$
declare
  def text;
  prev text;
begin
  select pg_get_functiondef('crm.domain_event_is_valid(text, text, smallint, jsonb)'::regprocedure) into def;
  prev := def;
  def := replace(def, '''invoice_cession''          then ''invoice_cession''',
                 '''invoice_cession''          then ''invoice_cession''' || chr(10) || '           when ''supplier_payee''           then ''supplier_payee''');
  if def = prev then raise exception 'slice9: domain_event_is_valid was not changed (supplier_payee)'; end if;
  execute def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_aggregate_kind_check' and conrelid = 'crm.domain_event'::regclass;
  prev := def;
  def := replace(def, '''invoice_cession''', '''invoice_cession'', ''supplier_payee''');
  if def = prev then raise exception 'slice9: domain_event_aggregate_kind_check was not changed (supplier_payee)'; end if;
  alter table crm.domain_event drop constraint domain_event_aggregate_kind_check;
  execute 'alter table crm.domain_event add constraint domain_event_aggregate_kind_check ' || def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_type_check' and conrelid = 'crm.domain_event'::regclass;
  prev := def;
  def := replace(def, '''invoice_cession.release_recorded''::text', '''invoice_cession.release_recorded''::text, ''supplier_payee.saved''::text');
  if def = prev then raise exception 'slice9: domain_event_type_check was not changed (supplier_payee.saved)'; end if;
  alter table crm.domain_event drop constraint domain_event_type_check;
  execute 'alter table crm.domain_event add constraint domain_event_type_check ' || def;
end $$;

reset role;
