-- Slice 9 — «Marcar repartida» (20261210100000): crm.opportunity.distributed_on. Fictitious fixtures only; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to origenlab_owner;
select plan(5);

set role origenlab_owner;
insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'admin@ficticio.invalid', 'Admin Ficticio', 'admin', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-8000-0000000000b1', 'Caso ficticio', 'lead', '99000000-0000-4000-8000-0000000000a1');
reset role;

select has_column('crm', 'opportunity', 'distributed_on', 'distributed: the column exists');
select ok(has_column_privilege('origenlab_api', 'crm.opportunity', 'distributed_on', 'update'), 'distributed: the API may write the column');
select is((select distributed_on from crm.opportunity where id = '99000000-0000-4000-8000-0000000000b1'), null, 'distributed: null = not shared out yet');
set role origenlab_owner;
select throws_ok($$ update crm.opportunity set distributed_on = date '2026-12-01' where id = '99000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'distributed: only a won case has one');
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('opportunity', '99000000-0000-4000-8000-0000000000b1', 1, 'opportunity.distributed_set', 1, '{}'::jsonb, 'worker') $$,
  'events: the new event type is accepted on the opportunity aggregate');
reset role;

select * from finish();
rollback;
