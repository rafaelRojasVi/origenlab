-- Slice 9 (20261215140000): crm.row_payment (#85), supplier order removal columns, purchase document paid_on/paid_by and text comprobantes.
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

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
  values ('99000000-0000-4000-8000-0000000000e0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active');
insert into crm.supplier_order (id, supplier_name, ordered_on, amount_original, amount_clp)
  values ('99000000-0000-4000-8000-0000000000e1', 'Proveedor Ficticio', date '2026-11-02', 100000, 100000);
reset role;

select has_table('crm', 'row_payment', 'crm.row_payment exists (#85)');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, recorded_by_operator_id)
  values (gen_random_uuid(), 'supplier_order', '99000000-0000-4000-8000-0000000000e1', date '2026-11-05', 2589, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'the API records a payment');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, recorded_by_operator_id)
  values (gen_random_uuid(), 'supplier_order', '99000000-0000-4000-8000-0000000000e1', date '2026-11-05', 0, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'an amount of zero is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, recorded_by_operator_id)
  values (gen_random_uuid(), 'supplier_order', '99000000-0000-4000-8000-0000000000e1', date '2026-11-05', 5, 'empresa', '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'paid_by is a partner or nobody');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.row_payment set removed_at = now() $$), 5), '23514', 'a removal without who and why is refused');
select is(pg_temp.run_as('origenlab_api', $$ update crm.row_payment set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000e0', remove_reason = 'mal anotado' $$), 'ok', 'a payment is removed with its reason');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.row_payment $$), 5), '42501', 'a payment is never deleted');
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000e0', remove_reason = 'duplicado' $$), 'ok', 'a supplier order is removed with its reason');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.finance_document (subject_kind, subject_id, kind, storage_path, sha256, content_type, byte_size, original_filename, attached_by_operator_id)
  values ('supplier_order', '99000000-0000-4000-8000-0000000000e1', 'factura', 'finance/' || repeat('a', 64) || '.txt', repeat('a', 64), 'text/plain', 10, 'x.txt', '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'a text file is only a comprobante');

select * from finish();
rollback;
