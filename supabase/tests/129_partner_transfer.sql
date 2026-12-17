-- Slice 9 — «Finanzas desde cero» (20261215100000): crm.partner_transfer (#81), crm.partner_transfer_allocation (#82),
-- crm.finance_document (#83), crm.supplier_order.paid_by. Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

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
  values ('99000000-0000-4000-8000-0000000000e0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active'),
         ('99000000-0000-4000-8000-0000000000e1', gen_random_uuid(), 'dos@example.test', 'Operador Dos', 'admin', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-8000-0000000000e2', 'Caso ficticio', 'lead', '99000000-0000-4000-8000-0000000000e0');
insert into crm.expense (id, month, category, amount_clp) values ('99000000-0000-4000-8000-0000000000e3', date '2026-11-01', 'otros', 50000);
insert into crm.supplier_order (id, supplier_name, ordered_on, amount_original, amount_clp) values ('99000000-0000-4000-8000-0000000000e4', 'Proveedor Ficticio', date '2026-11-02', 100000, 100000);
insert into crm.partner_transfer (id, partner, direction, transferred_on, amount_clp, registered_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 'partner_b', 'in', date '2026-11-10', 100000, '99000000-0000-4000-8000-0000000000e0');
reset role;

select has_table('crm', 'partner_transfer', 'crm.partner_transfer exists (#81)');
select has_table('crm', 'partner_transfer_allocation', 'crm.partner_transfer_allocation exists (#82)');
select has_table('crm', 'finance_document', 'crm.finance_document exists (#83)');
select has_column('crm', 'supplier_order', 'paid_by', 'supplier_order.paid_by exists');

-- partner_transfer
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer (partner, direction, transferred_on, amount_clp, registered_by_operator_id)
  values ('partner_a', 'out', date '2026-11-11', 25000, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'transfer: the API inserts one, either direction');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer (partner, direction, transferred_on, amount_clp, registered_by_operator_id)
  values ('partner_b', 'in', date '2026-11-11', 0, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'transfer: an amount of 0 is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer (partner, direction, transferred_on, amount_clp, registered_by_operator_id)
  values ('partner_b', 'sideways', date '2026-11-11', 10, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'transfer: a direction must be in or out');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, confirmed_at = now(), confirmed_by_operator_id = registered_by_operator_id
  where id = '99000000-0000-4000-8000-0000000000e5' $$), 5), '23514', 'transfer: the person who registered it cannot confirm it');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, confirmed_at = now(), confirmed_by_operator_id = '99000000-0000-4000-8000-0000000000e1'
  where id = '99000000-0000-4000-8000-0000000000e5' $$), 'ok', 'transfer: a different operator confirms it');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, removed_at = now() where id = '99000000-0000-4000-8000-0000000000e5' $$), 5),
  '23514', 'transfer: a removal needs who and why together');

-- allocation
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, expense_id, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 40000, '99000000-0000-4000-8000-0000000000e3', '99000000-0000-4000-8000-0000000000e0') $$),
  'ok', 'allocation: an amount to an expense');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 10, '99000000-0000-4000-8000-0000000000e0') $$), 5),
  '23514', 'allocation: no target is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, expense_id, opportunity_id, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 10, '99000000-0000-4000-8000-0000000000e3', '99000000-0000-4000-8000-0000000000e2', '99000000-0000-4000-8000-0000000000e0') $$), 5),
  '23514', 'allocation: two targets are refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, expense_id, is_retiro, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 10, '99000000-0000-4000-8000-0000000000e3', true, '99000000-0000-4000-8000-0000000000e0') $$), 5),
  '23514', 'allocation: a target plus «retiro» is refused');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, is_retiro, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 10000, true, '99000000-0000-4000-8000-0000000000e0') $$),
  'ok', 'allocation: «retiro» alone is one target');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, supplier_order_id, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 50000, '99000000-0000-4000-8000-0000000000e4', '99000000-0000-4000-8000-0000000000e0') $$),
  'ok', 'allocation: the live amounts may reach the transfer exactly');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, opportunity_id, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 1, '99000000-0000-4000-8000-0000000000e2', '99000000-0000-4000-8000-0000000000e0') $$), 5),
  '23514', 'allocation: one peso above the transfer is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, amount_clp = 99999 where id = '99000000-0000-4000-8000-0000000000e5' $$), 5),
  '23514', 'transfer: it cannot shrink below what is allocated');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, removed_at = now(),
  removed_by_operator_id = '99000000-0000-4000-8000-0000000000e1', remove_reason = 'duplicada' where id = '99000000-0000-4000-8000-0000000000e5' $$), 5),
  '23514', 'transfer: it cannot be removed while it holds allocations');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer_allocation set removed_at = now(),
  removed_by_operator_id = '99000000-0000-4000-8000-0000000000e1', remove_reason = 'reasignada' where transfer_id = '99000000-0000-4000-8000-0000000000e5' $$),
  'ok', 'allocation: the API removes them with who, when and why');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, removed_at = now(),
  removed_by_operator_id = '99000000-0000-4000-8000-0000000000e1', remove_reason = 'duplicada' where id = '99000000-0000-4000-8000-0000000000e5' $$),
  'ok', 'transfer: with nothing allocated it can be removed');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, is_retiro, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 1, true, '99000000-0000-4000-8000-0000000000e0') $$), 5),
  '23514', 'allocation: a removed transfer takes none');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, removed_at = null, removed_by_operator_id = null, remove_reason = null
  where id = '99000000-0000-4000-8000-0000000000e5' $$), 'ok', 'transfer: a removal is reverted by clearing the three columns');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer_allocation set amount_clp = 1 $$), 5),
  '42501', 'allocation: the API may update only the removal columns');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.partner_transfer $$), 5), '42501', 'transfer: the API holds no DELETE privilege');
select is(left(pg_temp.run_as('origenlab_worker', $$ select 1 from crm.partner_transfer $$), 5), '42501', 'transfer: the worker has no access');
set local role origenlab_owner;
select throws_ok($$ delete from crm.partner_transfer_allocation $$, null, null, 'allocation: never deleted, not even by the owner');
reset role;

-- finance_document
select is(pg_temp.run_as('origenlab_api', format($$ insert into crm.finance_document (subject_kind, subject_id, kind, storage_path, sha256, content_type, byte_size, original_filename, attached_by_operator_id)
  values ('expense', '99000000-0000-4000-8000-0000000000e3', 'factura', 'finance/%s.pdf', '%s', 'application/pdf', 10, 'f.pdf', '99000000-0000-4000-8000-0000000000e0') $$, repeat('a', 64), repeat('a', 64))),
  'ok', 'document: the API attaches one to a finance row');
select is(left(pg_temp.run_as('origenlab_api', format($$ insert into crm.finance_document (subject_kind, subject_id, kind, storage_path, sha256, content_type, byte_size, original_filename, attached_by_operator_id)
  values ('expense', '99000000-0000-4000-8000-0000000000e3', 'factura', 'finance/%s.pdf', '%s', 'application/pdf', 10, 'f.pdf', '99000000-0000-4000-8000-0000000000e0') $$, repeat('a', 64), repeat('a', 64))), 5),
  '23505', 'document: one live copy of the same bytes per row');
select is(left(pg_temp.run_as('origenlab_api', format($$ insert into crm.finance_document (subject_kind, subject_id, kind, storage_path, sha256, content_type, byte_size, original_filename, attached_by_operator_id)
  values ('case', '99000000-0000-4000-8000-0000000000e3', 'factura', 'finance/%s.pdf', '%s', 'application/pdf', 10, 'f.pdf', '99000000-0000-4000-8000-0000000000e0') $$, repeat('b', 64), repeat('b', 64))), 5),
  '23514', 'document: only the six finance subject kinds');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.finance_document set sha256 = repeat('c', 64) $$), 5), '42501', 'document: the API may update only the removal columns');

-- supplier_order.paid_by and events
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set paid_by = 'nadie' $$), 5), '23514', 'supplier_order.paid_by: partner_a, partner_b or null (no empresa)');
set local role origenlab_owner;
select lives_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('partner_transfer', '99000000-0000-4000-8000-0000000000e6', 1, 'partner_transfer.registered', 1, '{}'::jsonb, 'migrator'),
         ('finance_document', '99000000-0000-4000-8000-0000000000e7', 1, 'finance_document.attached', 1, '{}'::jsonb, 'migrator') $$,
  'events: the new kinds take their families');
select throws_ok($$ insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('partner_transfer', '99000000-0000-4000-8000-0000000000e8', 1, 'finance_document.attached', 1, '{}'::jsonb, 'migrator') $$,
  null, null, 'events: another family on the new aggregate kind is refused');
reset role;

-- before_start (20261215160000)
select has_column('crm', 'partner_transfer', 'before_start', 'partner_transfer.before_start exists');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, before_start = true
  where id = '99000000-0000-4000-8000-0000000000e5' $$), 'ok', 'transfer: the API can mark one as from before the start');

select * from finish();
rollback;
