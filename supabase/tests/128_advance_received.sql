-- Slice 9 — «Anticipo recibido» (20261212100000): crm.opportunity.advance_received_on / _clp.
-- Fictitious fixtures only; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to origenlab_owner;
select plan(8);

set role origenlab_owner;
insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'admin@ficticio.invalid', 'Admin Ficticio', 'admin', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-8000-0000000000b1', 'Caso ficticio', 'lead', '99000000-0000-4000-8000-0000000000a1');
reset role;

select has_column('crm', 'opportunity', 'advance_received_clp', 'advance: the column exists');
select ok(has_column_privilege('origenlab_api', 'crm.opportunity', 'advance_received_on', 'update'), 'advance: the API may write the column');
select is((select advance_received_on from crm.opportunity where id = '99000000-0000-4000-8000-0000000000b1'), null, 'advance: null = none recorded');
set role origenlab_owner;
select throws_ok($$ update crm.opportunity set advance_received_on = date '2026-12-01', advance_received_clp = 500000
  where id = '99000000-0000-4000-8000-0000000000b1' $$, '23514', null, 'advance: only a won case has one');
update crm.opportunity set stage = 'won' where id = '99000000-0000-4000-8000-0000000000b1';
select lives_ok($$ update crm.opportunity set advance_received_on = date '2026-12-01', advance_received_clp = 500000
  where id = '99000000-0000-4000-8000-0000000000b1' $$, 'advance: a day with an amount is accepted');
select throws_ok($$ update crm.opportunity set advance_received_clp = null where id = '99000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'advance: no day without an amount');
select throws_ok($$ update crm.opportunity set advance_received_clp = 0 where id = '99000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'advance: the amount is positive');
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('opportunity', '99000000-0000-4000-8000-0000000000b1', 1, 'opportunity.advance_received_set', 1, '{}'::jsonb, 'worker') $$,
  'events: the new event type is accepted on the opportunity aggregate');
reset role;

select * from finish();
rollback;
