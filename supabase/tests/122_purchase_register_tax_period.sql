-- Slice 9 — «IVA del mes» (20261205100000): crm.purchase_document (§8 #77) and crm.tax_period (§8 #78).
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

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

select has_table('crm', 'purchase_document', 'crm.purchase_document exists (#77)');
select has_table('crm', 'tax_period', 'crm.tax_period exists (#78)');

select is(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_document
  (doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, total_amount, classification, source_file_sha256)
  values (33, '76543210-K', 'Proveedor Ficticio SpA', 501, date '2026-11-10', 1000, 190, 1190, 'mercaderia', repeat('0', 64)) $$),
  'ok', 'purchase document: the API inserts one');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_document
  (doc_type, supplier_rut, supplier_name, folio, issued_on, total_amount, classification, source_file_sha256)
  values (33, '76543210-K', 'Proveedor Ficticio SpA', 501, date '2026-11-10', 1190, 'gasto', repeat('0', 64)) $$), 5),
  '23505', 'purchase document: the same document twice is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_document
  (doc_type, supplier_rut, supplier_name, folio, issued_on, total_amount, classification, source_file_sha256)
  values (33, '76543210-K', 'Proveedor Ficticio SpA', 502, date '2026-11-10', 1190, 'regalo', repeat('0', 64)) $$), 5),
  '23514', 'purchase document: an unknown classification is refused');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.purchase_document
  (doc_type, supplier_rut, supplier_name, folio, issued_on, total_amount, classification, source_file_sha256)
  values (61, '76543210-K', 'Tienda Ficticia SpA', 503, date '2026-11-10', 1190, 'personal', repeat('0', 64)) $$),
  'ok', 'purchase document: a personal one (a partner''s own purchase) is allowed');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.purchase_document $$), 5),
  '42501', 'purchase document: the API holds no DELETE privilege');
select is(left(pg_temp.run_as('origenlab_worker', $$ select 1 from crm.purchase_document $$), 5),
  '42501', 'purchase document: the worker has no access');
set local role origenlab_owner;
select throws_ok($$ delete from crm.purchase_document $$, null, null, 'purchase document: never deleted, not even by the owner');
reset role;

select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_period (period, ppm_rate, ppm_amount, f29_total, paid_on, paid_amount, source)
  values (date '2026-11-01', 0.00250, 2500, 52500, date '2026-12-18', 52500, 'f29') $$),
  'ok', 'tax period: the API records a month');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_period (period) values (date '2026-11-01') $$), 5),
  '23505', 'tax period: one row per month');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_period (period) values (date '2026-10-15') $$), 5),
  '23514', 'tax period: the period is a first day');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_period (period, paid_on) values (date '2026-10-01', date '2026-11-18') $$), 5),
  '23514', 'tax period: a payment is a day and an amount together');

set local role origenlab_owner;
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('tax_period', '99000000-0000-4000-8000-0000000000c1', 1, 'tax_period.recorded', 1, '{}'::jsonb, 'migrator'),
         ('purchase_document', '99000000-0000-4000-8000-0000000000c2', 1, 'purchase_document.imported', 1, '{}'::jsonb, 'migrator') $$,
  'events: both new event types are accepted on their aggregate kinds');

reset role;
select * from finish();
rollback;
