-- Slice 9 (20261215110000): crm.supplier_order_document (#84), the explicit link from a purchase document to the
-- supplier order(s) it invoices or clears through customs. Fictitious fixtures only; everything is rolled back.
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

set local role origenlab_owner;
insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-8000-0000000000f0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active');
insert into crm.supplier_order (id, supplier_name, ordered_on, amount_original, amount_clp)
  values ('99000000-0000-4000-8000-0000000000f1', 'Proveedor Ficticio', date '2026-11-02', 100000, 100000),
         ('99000000-0000-4000-8000-0000000000f2', 'Proveedor Ficticio', date '2026-11-03', 50000, 50000);
insert into crm.purchase_document (id, doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, total_amount, classification, source_file_sha256)
  values ('99000000-0000-4000-8000-0000000000f3', 33, '76111111-1', 'Proveedor Ficticio', 9001, date '2026-11-05', 126050, 23950, 150000, 'mercaderia', repeat('0', 64));
reset role;

select has_table('crm', 'supplier_order_document', 'crm.supplier_order_document exists (#84)');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order_document (supplier_order_id, purchase_document_id, kind, linked_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000f1', '99000000-0000-4000-8000-0000000000f3', 'factura', '99000000-0000-4000-8000-0000000000f0') $$),
  'ok', 'link: the API links an invoice to an order');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order_document (supplier_order_id, purchase_document_id, kind, linked_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000f2', '99000000-0000-4000-8000-0000000000f3', 'factura', '99000000-0000-4000-8000-0000000000f0') $$),
  'ok', 'link: one document may be linked to several orders (many to many)');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order_document (supplier_order_id, purchase_document_id, kind, linked_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000f1', '99000000-0000-4000-8000-0000000000f3', 'aduana', '99000000-0000-4000-8000-0000000000f0') $$), 5),
  '23505', 'link: the same pair is live once');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order_document (supplier_order_id, purchase_document_id, kind, linked_by_operator_id)
  values (gen_random_uuid(), '99000000-0000-4000-8000-0000000000f3', 'factura', '99000000-0000-4000-8000-0000000000f0') $$), 5),
  '23503', 'link: the order must exist');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order_document set kind = 'sideways'
  where purchase_document_id = '99000000-0000-4000-8000-0000000000f3' $$), 5), '42501', 'link: the API cannot rewrite the kind');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order_document set removed_at = now()
  where supplier_order_id = '99000000-0000-4000-8000-0000000000f2' $$), 5), '23514', 'link: an unlink needs who and why together');
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order_document set removed_at = now(),
  removed_by_operator_id = '99000000-0000-4000-8000-0000000000f0', remove_reason = 'eran compras distintas', version = version + 1
  where supplier_order_id = '99000000-0000-4000-8000-0000000000f2' $$), 'ok', 'link: an unlink with who and why');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order_document (supplier_order_id, purchase_document_id, kind, linked_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000f2', '99000000-0000-4000-8000-0000000000f3', 'distinta', '99000000-0000-4000-8000-0000000000f0') $$),
  'ok', 'link: after an unlink the pair can be linked again, or decided «not the same»');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.supplier_order_document $$), 5), '42501', 'link: the API cannot delete');
select is(left(pg_temp.run_as('origenlab_worker', $$ select * from crm.supplier_order_document $$), 5), '42501', 'link: the worker has no access');
select is((select relrowsecurity from pg_class where oid = 'crm.supplier_order_document'::regclass), true, 'link: RLS is on');
select is((select count(*)::int from pg_policies where schemaname = 'crm' and tablename = 'supplier_order_document'), 3, 'link: three policies');

select * from finish();
rollback;
