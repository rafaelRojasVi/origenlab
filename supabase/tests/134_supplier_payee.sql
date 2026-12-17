-- Slice 9 (20261216100000): crm.supplier_payee (#88), the bank data to pay one supplier.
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
  values ('99000000-0000-4000-8000-0000000000f0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active');
reset role;

select has_table('crm', 'supplier_payee', 'crm.supplier_payee exists (#88)');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_payee (supplier_key, details, created_by_operator_id)
  values ('proveedor ficticio', 'Banco Ficticio · cuenta 0000', '99000000-0000-4000-8000-0000000000f0') $$), 'ok', 'the API stores a supplier''s bank data');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_payee (supplier_key, details, created_by_operator_id)
  values (' Otro Proveedor', 'x', '99000000-0000-4000-8000-0000000000f0') $$), 5), '23514', 'the key is lower-case and trimmed');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_payee (supplier_key, details, created_by_operator_id)
  values ('proveedor ficticio', 'otra cuenta', '99000000-0000-4000-8000-0000000000f0') $$), 5), '23505', 'one row per supplier');
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_payee set details = 'Banco Ficticio · cuenta 1111', version = version + 1 $$), 'ok', 'the API edits the details');
select is((select details || ' · v' || version from crm.supplier_payee where supplier_key = 'proveedor ficticio'),
  'Banco Ficticio · cuenta 1111 · v2', 'and the edit is stored (an UPDATE that touches no row also says ok)');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.supplier_payee set supplier_key = 'otro' $$), 5), '42501', 'the key is never edited');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.supplier_payee $$), 5), '42501', 'bank data is never deleted');

select * from finish();
rollback;
