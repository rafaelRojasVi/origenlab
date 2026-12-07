-- Slice 9 — «Giros del SII» (20261208100000): crm.tax_giro (§8 #80).
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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

select has_table('crm', 'tax_giro', 'crm.tax_giro exists (#80)');

select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_giro
  (folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on)
  values (900001, date '2026-10-01', 29, date '2026-11-02', date '2026-11-20', 123456, date '2026-11-03', date '2026-11-03') $$),
  'ok', 'giro: the API inserts one');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_giro
  (folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on)
  values (900001, date '2026-10-01', 29, date '2026-11-02', date '2026-11-20', 1, date '2026-11-03', date '2026-11-03') $$), 5),
  '23505', 'giro: one row per folio');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_giro
  (folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on)
  values (900002, date '2026-10-01', 29, date '2026-11-02', date '2026-11-20', 0, date '2026-11-03', date '2026-11-03') $$), 5),
  '23514', 'giro: a zero balance is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_giro
  (folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on)
  values (900003, date '2026-10-15', 29, date '2026-11-02', date '2026-11-20', 10, date '2026-11-03', date '2026-11-03') $$), 5),
  '23514', 'giro: the period is the first day of a month');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set status = 'cerrado' $$), 5),
  '23514', 'giro: closing needs closed_seen_on');
select is(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro
  set status = 'cerrado', closed_seen_on = date '2026-11-10', last_seen_on = date '2026-11-10' $$),
  'ok', 'giro: the API closes one with the day it stopped being listed');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set folio = 1 $$), 5),
  '42501', 'giro: the folio cannot be changed');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.tax_giro $$), 5),
  '42501', 'giro: the API holds no DELETE privilege');
select is(left(pg_temp.run_as('origenlab_worker', $$ select 1 from crm.tax_giro $$), 5),
  '42501', 'giro: the worker has no access');
set local role origenlab_owner;
select throws_ok($$ delete from crm.tax_giro $$, null, null, 'giro: never deleted, not even by the owner');
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('tax_giro', '99000000-0000-4000-8000-0000000000e1', 1, 'tax_giro.recorded', 1, '{}'::jsonb, 'migrator'),
         ('tax_giro', '99000000-0000-4000-8000-0000000000e1', 2, 'tax_giro.closed', 1, '{}'::jsonb, 'migrator') $$,
  'events: both new event types are accepted on the new aggregate kind');
select throws_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('tax_giro', '99000000-0000-4000-8000-0000000000e2', 1, 'tax_period.recorded', 1, '{}'::jsonb, 'migrator') $$,
  null, null, 'events: another family on the new aggregate kind is refused');
reset role;

select * from finish();
rollback;
