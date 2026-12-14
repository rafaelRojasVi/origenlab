-- Slice 9 (20261215150000): crm.invoice_cession (#86) and crm.invoice_cession_payout (#87), the factoring of a sales invoice.
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

grant origenlab_api to session_user with set true, inherit false;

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
  values ('99000000-0000-4000-8000-0000000000d0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active');
insert into crm.invoice (id, doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount)
  values ('99000000-0000-4000-8000-0000000000d1', 33, 9301, date '2026-11-05', '76000000-1', 'CLIENTE FICTICIO SPA', 1000000, 190000, 1190000);
reset role;

select is(pg_temp.run_as('origenlab_api', $$ insert into crm.invoice_cession (id, invoice_id, ceded_on, factor_name, amount_ceded, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d2', '99000000-0000-4000-8000-0000000000d1', date '2026-11-06', 'Factoring Ficticio', 1190000, '99000000-0000-4000-8000-0000000000d0') $$), 'ok', 'the API records a cession');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.invoice_cession (invoice_id, ceded_on, factor_name, amount_ceded, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d1', date '2026-11-07', 'Otro', 100, '99000000-0000-4000-8000-0000000000d0') $$), 5), '23505', 'an invoice has one live cession');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.invoice_cession_payout (cession_id, kind, paid_on, amount_received, recorded_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d2', 'payout', date '2026-11-20', 0, '99000000-0000-4000-8000-0000000000d0') $$), 5), '23514', 'a payout of zero is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.invoice_cession_payout (cession_id, kind, paid_on, amount_received, retained_amount, recorded_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d2', 'release', date '2026-11-20', 5, 5, '99000000-0000-4000-8000-0000000000d0') $$), 5), '23514', 'a release retains nothing');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.invoice_cession_payout (id, cession_id, kind, paid_on, amount_received, retained_amount, recorded_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d3', '99000000-0000-4000-8000-0000000000d2', 'payout', date '2026-11-20', 1000000, 100000, '99000000-0000-4000-8000-0000000000d0') $$), 'ok', 'the API records a payout');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.invoice_cession_payout set removed_at = now() $$), 5), '23514', 'a removal without who and why is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.invoice_cession $$), 5), '42501', 'a cession is never deleted');
select is(pg_temp.run_as('origenlab_api', $$ update crm.invoice_cession_payout set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000d0', remove_reason = 'mal' $$), 'ok', 'a payout is removed with its reason');

select * from finish();
rollback;
