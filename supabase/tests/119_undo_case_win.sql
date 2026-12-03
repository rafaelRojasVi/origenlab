-- Slice 9 — an admin undoes a person's win (20261203100000): the stage guard's one new exception.
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to origenlab_owner;
set role origenlab_owner;
select plan(5);

insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'admin@ficticio.invalid', 'Admin Ficticio', 'admin', 'active');
insert into crm.organization (id, kind, name, confirmation)
  values ('99000000-0000-4000-8000-000000000001', 'company', 'Instituto Ficticio', 'confirmed');
insert into crm.opportunity (id, title, stage, owner_operator_id, organization_id)
  values ('99000000-0000-4000-8000-0000000000b1', 'Caso ganado por una persona', 'lead', '99000000-0000-4000-8000-0000000000a1', '99000000-0000-4000-8000-000000000001');
update crm.opportunity set stage = 'qualifying' where id = '99000000-0000-4000-8000-0000000000b1';
update crm.opportunity set stage = 'qualified' where id = '99000000-0000-4000-8000-0000000000b1';
update crm.opportunity set stage = 'quoting' where id = '99000000-0000-4000-8000-0000000000b1';
update crm.opportunity set stage = 'negotiating' where id = '99000000-0000-4000-8000-0000000000b1';
insert into crm.quote (id, opportunity_id, quote_number) values ('99000000-0000-4000-8000-0000000000c1', '99000000-0000-4000-8000-0000000000b1', 'CN09876');
insert into crm.quote_revision (id, quote_id, revision_no, status, quote_currency, price_decimals)
  values ('99000000-0000-4000-8000-0000000000d1', '99000000-0000-4000-8000-0000000000c1', 1, 'draft', 'CLP', 0);
update crm.opportunity set stage = 'won', won_quote_id = '99000000-0000-4000-8000-0000000000c1', won_revision_no = 1, closed_at = now()
 where id = '99000000-0000-4000-8000-0000000000b1';
insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind, actor_operator_id)
  values ('opportunity', '99000000-0000-4000-8000-0000000000b1', 1, 'opportunity.staged', 1,
          '{"from_stage": "negotiating", "to_stage": "won"}'::jsonb, 'operator', '99000000-0000-4000-8000-0000000000a1');

select throws_ok($$ update crm.opportunity set stage = 'negotiating', closed_at = null, won_quote_id = null, won_revision_no = null
  where id = '99000000-0000-4000-8000-0000000000b1' $$, 'P0001', null, 'undo: a won case does not leave without the declared undo');
select set_config('origenlab.case_win_undo', '99000000-0000-4000-8000-0000000000b1', true);
select throws_ok($$ update crm.opportunity set stage = 'quoting', closed_at = null, won_quote_id = null, won_revision_no = null
  where id = '99000000-0000-4000-8000-0000000000b1' $$, 'P0001', null, 'undo: refused to any stage but the one the win came from');
select throws_ok($$ update crm.opportunity set stage = 'lost', close_reason = 'x' where id = '99000000-0000-4000-8000-0000000000b1' $$,
  'P0001', null, 'undo: a won case never becomes lost');
select lives_ok($$ update crm.opportunity set stage = 'negotiating', closed_at = null, won_quote_id = null, won_revision_no = null
  where id = '99000000-0000-4000-8000-0000000000b1' $$, 'undo: with the declaration, a person''s win returns to the stage it came from');
select is((select stage from crm.opportunity where id = '99000000-0000-4000-8000-0000000000b1'), 'negotiating', 'undo: the case is open again');

select * from finish();
rollback;
