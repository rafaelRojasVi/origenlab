-- Slice 9 — «Monto según la OC» and reclassify a purchase (20261209100000): crm.opportunity.won_net_override and the
-- API's column-level UPDATE on crm.purchase_document. Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
grant usage on schema extensions to origenlab_owner;
select plan(11);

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

set role origenlab_owner;
insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'admin@ficticio.invalid', 'Admin Ficticio', 'admin', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-8000-0000000000b1', 'Caso ficticio', 'lead', '99000000-0000-4000-8000-0000000000a1');
reset role;

select ok(has_column_privilege('origenlab_api', 'crm.opportunity', 'won_net_override', 'update'), 'won amount: the API may write the column');
select is((select won_net_override from crm.opportunity where id = '99000000-0000-4000-8000-0000000000b1'), null, 'won amount: null = the won revision''s net');
set role origenlab_owner;
select throws_ok($$ update crm.opportunity set won_net_override = 3000000 where id = '99000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'won amount: only a won case has one');
select throws_ok($$ update crm.opportunity set won_net_override = 0 where id = '99000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'won amount: a positive amount');
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('opportunity', '99000000-0000-4000-8000-0000000000b1', 1, 'opportunity.won_amount_set', 1, '{}'::jsonb, 'worker'),
         ('purchase_document', '99000000-0000-4000-8000-0000000000c1', 1, 'purchase_document.reclassified', 1, '{}'::jsonb, 'worker') $$,
  'events: both new event types are accepted on their aggregate kinds');

insert into crm.purchase_document (id, doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, total_amount, classification, source_file_sha256)
  values ('99000000-0000-4000-8000-0000000000c1', 33, '76543210-K', 'Proveedor Ficticio SpA', 701, date '2026-11-10', 1000, 190, 1190, 'gasto', repeat('0', 64));
reset role;

select is(pg_temp.run_as('origenlab_api', $$ update crm.purchase_document set classification = 'mercaderia'
  where id = '99000000-0000-4000-8000-0000000000c1' $$), 'ok', 'reclassify: the API updates the classification');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.purchase_document set classification = 'regalo'
  where id = '99000000-0000-4000-8000-0000000000c1' $$), 5), '23514', 'reclassify: an unknown class is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.purchase_document set classification = 'gasto',
  expense_id = gen_random_uuid() where id = '99000000-0000-4000-8000-0000000000c1' $$), 5), '23503', 'reclassify: an expense that does not exist is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.purchase_document set total_amount = 1
  where id = '99000000-0000-4000-8000-0000000000c1' $$), 5), '42501', 'reclassify: no other column is updatable');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.purchase_document $$), 5), '42501', 'reclassify: still no DELETE');
select is(left(pg_temp.run_as('origenlab_worker', $$ update crm.purchase_document set classification = 'flete' $$), 5), '42501',
  'reclassify: the worker has no access');

select * from finish();
rollback;
