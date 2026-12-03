-- Slice 9 — an expense is removed, never deleted (20261203200000): the all-or-none columns and the event type.
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to origenlab_owner;
set role origenlab_owner;
select plan(4);

insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000a2', gen_random_uuid(), 'admin2@ficticio.invalid', 'Admin Ficticio', 'admin', 'active');
insert into crm.expense (id, month, category, amount_clp)
  values ('99000000-0000-4000-8000-0000000000e1', '2026-11-01', 'otros', 1000);

select throws_ok($$ update crm.expense set removed_at = now() where id = '99000000-0000-4000-8000-0000000000e1' $$,
  '23514', null, 'removal: a half-filled removal is refused');
select throws_ok($$ update crm.expense set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000a2', remove_reason = '  '
  where id = '99000000-0000-4000-8000-0000000000e1' $$, '23514', null, 'removal: a blank reason is refused');
select lives_ok($$ update crm.expense set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000a2', remove_reason = 'Mercadería para reventa'
  where id = '99000000-0000-4000-8000-0000000000e1' $$, 'removal: who, when and why together are accepted');
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('expense', '99000000-0000-4000-8000-0000000000e1', 1, 'expense.removed', 1, '{}'::jsonb, 'migrator') $$,
  'expense.removed is accepted on aggregate kind expense');

select * from finish();
rollback;
