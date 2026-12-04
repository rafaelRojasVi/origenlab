-- Slice 9 — «Calendario de cobros» (20261204100000): payment terms and estimated delivery on a case.
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to origenlab_owner;
set role origenlab_owner;
select plan(5);

insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'admin@ficticio.invalid', 'Admin Ficticio', 'admin', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-8000-0000000000b1', 'Caso ficticio', 'lead', '99000000-0000-4000-8000-0000000000a1');

select is((select payment_terms from crm.opportunity where id = '99000000-0000-4000-8000-0000000000b1'), null,
  'payment terms: null = the default rule');
select lives_ok($$ update crm.opportunity set payment_terms = 'anticipo_50_entrega', expected_delivery_on = date '2027-01-15'
  where id = '99000000-0000-4000-8000-0000000000b1' $$, 'payment terms: a known term and a delivery day are accepted');
select throws_ok($$ update crm.opportunity set payment_terms = 'pago_a_90' where id = '99000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'payment terms: an unknown term is refused');
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('opportunity', '99000000-0000-4000-8000-0000000000b1', 1, 'opportunity.payment_terms_set', 1, '{}'::jsonb, 'worker') $$,
  'payment terms: the event type is accepted');
select ok(has_column_privilege('origenlab_api', 'crm.opportunity', 'payment_terms', 'update'), 'payment terms: the API may write the column');

select * from finish();
rollback;
