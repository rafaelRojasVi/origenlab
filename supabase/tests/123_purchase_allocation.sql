-- Slice 9 — «Importaciones» (20261206100000): crm.purchase_allocation (§8 #79).
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

grant origenlab_api    to session_user with set true, inherit false;
grant origenlab_worker to session_user with set true, inherit false;

create function pg_temp.run_as(p_role text, p_sql text) returns text
language plpgsql as $f$
begin
  execute format('set role %I', p_role);
  execute p_sql;
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate || ': ' || sqlerrm;
end
$f$;

set local role origenlab_owner;
insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000d0', gen_random_uuid(), 'alloc@example.test', 'Operadora Ficticia', 'admin', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-8000-0000000000d1', 'Caso ficticio uno', 'lead', '99000000-0000-4000-8000-0000000000d0'),
         ('99000000-0000-4000-8000-0000000000d2', 'Caso ficticio dos', 'lead', '99000000-0000-4000-8000-0000000000d0');
insert into crm.purchase_document (id, doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, total_amount, classification, source_file_sha256)
  values ('99000000-0000-4000-8000-0000000000d3', 33, '76543210-K', 'Courier Ficticio SpA', 601, date '2026-11-10', 1000, 190, 1190, 'flete', repeat('0', 64));
reset role;

select has_table('crm', 'purchase_allocation', 'crm.purchase_allocation exists (#79)');

select is(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_allocation
  (purchase_document_id, opportunity_id, share, allocated_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d3', '99000000-0000-4000-8000-0000000000d1', 0.5, '99000000-0000-4000-8000-0000000000d0') $$),
  'ok', 'allocation: the API inserts one');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_allocation
  (purchase_document_id, opportunity_id, share, allocated_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d3', '99000000-0000-4000-8000-0000000000d1', 0.25, '99000000-0000-4000-8000-0000000000d0') $$), 5),
  '23505', 'allocation: one live row per document and case');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_allocation
  (purchase_document_id, opportunity_id, share, allocated_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d3', '99000000-0000-4000-8000-0000000000d2', 0, '99000000-0000-4000-8000-0000000000d0') $$), 5),
  '23514', 'allocation: a share of 0 is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_allocation
  (purchase_document_id, opportunity_id, share, allocated_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d3', '99000000-0000-4000-8000-0000000000d2', 1.5, '99000000-0000-4000-8000-0000000000d0') $$), 5),
  '23514', 'allocation: a share above 1 is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.purchase_allocation set removed_at = now() $$), 5),
  '23514', 'allocation: a removal needs who and why together');
select is(pg_temp.run_as('origenlab_api', $$ update crm.purchase_allocation
  set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000d0', remove_reason = 'reasignada' $$),
  'ok', 'allocation: the API removes one with who, when and why');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_allocation
  (purchase_document_id, opportunity_id, share, allocated_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d3', '99000000-0000-4000-8000-0000000000d1', 0.25, '99000000-0000-4000-8000-0000000000d0') $$),
  'ok', 'allocation: after a removal the same case can be allocated again');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.purchase_allocation set share = 1 $$), 5),
  '42501', 'allocation: the API may update only the removal columns, not the share');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.purchase_allocation $$), 5),
  '42501', 'allocation: the API holds no DELETE privilege');
select is(left(pg_temp.run_as('origenlab_worker', $$ select 1 from crm.purchase_allocation $$), 5),
  '42501', 'allocation: the worker has no access');
set local role origenlab_owner;
select throws_ok($$ delete from crm.purchase_allocation $$, null, null, 'allocation: never deleted, not even by the owner');

select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('purchase_allocation', '99000000-0000-4000-8000-0000000000d4', 1, 'purchase_allocation.added', 1, '{}'::jsonb, 'migrator'),
         ('purchase_allocation', '99000000-0000-4000-8000-0000000000d4', 2, 'purchase_allocation.removed', 1, '{}'::jsonb, 'migrator') $$,
  'events: both new event types are accepted on the new aggregate kind');
select throws_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('purchase_allocation', '99000000-0000-4000-8000-0000000000d5', 1, 'tax_period.recorded', 1, '{}'::jsonb, 'migrator') $$,
  null, null, 'events: another family on the new aggregate kind is refused');
reset role;

select is((select count(*)::int from pg_indexes where schemaname = 'crm' and tablename = 'purchase_allocation'), 6,
  'allocation: primary key, the live-unique index and four foreign-key indexes');
select is((select relrowsecurity from pg_class where oid = 'crm.purchase_allocation'::regclass), true, 'allocation: row-level security is on');

select * from finish();
rollback;
