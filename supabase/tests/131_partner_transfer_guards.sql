-- Slice 9 (20261215120000): the guards of crm.partner_transfer and its allocations after the adversarial review.
-- Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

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
  values ('99000000-0000-4000-8000-0000000000d0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active'),
         ('99000000-0000-4000-8000-0000000000d1', gen_random_uuid(), 'dos@example.test', 'Operador Dos', 'admin', 'active');
insert into crm.expense (id, month, category, amount_clp) values ('99000000-0000-4000-8000-0000000000d3', date '2026-11-01', 'otros', 500000);
insert into crm.partner_transfer (id, partner, direction, transferred_on, amount_clp, registered_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d5', 'partner_b', 'in', date '2026-11-10', 100000, '99000000-0000-4000-8000-0000000000d0'),
         ('99000000-0000-4000-8000-0000000000d6', 'partner_b', 'out', date '2026-11-10', 100000, '99000000-0000-4000-8000-0000000000d0');
-- A removed allocation of 60000, a live one of 60000: the transfer (100000) holds only the live one.
insert into crm.partner_transfer_allocation (id, transfer_id, amount_clp, expense_id, created_by_operator_id, removed_at, removed_by_operator_id, remove_reason)
  values ('99000000-0000-4000-8000-0000000000d7', '99000000-0000-4000-8000-0000000000d5', 60000, '99000000-0000-4000-8000-0000000000d3',
          '99000000-0000-4000-8000-0000000000d0', now(), '99000000-0000-4000-8000-0000000000d1', 'reasignada');
insert into crm.partner_transfer_allocation (id, transfer_id, amount_clp, expense_id, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d8', '99000000-0000-4000-8000-0000000000d5', 60000, '99000000-0000-4000-8000-0000000000d3',
          '99000000-0000-4000-8000-0000000000d0');
reset role;

select has_column('crm', 'partner_transfer', 'updated_by_operator_id', 'transfer: it records who last edited it');

-- column privileges
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1,
  registered_by_operator_id = '99000000-0000-4000-8000-0000000000d1' $$), 5), '42501', 'transfer: the API cannot rewrite who registered it');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, created_at = now() - interval '9 days' $$), 5),
  '42501', 'transfer: the API cannot rewrite created_at');

-- version, confirmation, dates
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set amount_clp = 90000
  where id = '99000000-0000-4000-8000-0000000000d6' $$), 5), '23514', 'transfer: the amount does not change without a version bump');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, confirmed_by_operator_id = '99000000-0000-4000-8000-0000000000d1',
  confirmed_at = now() - interval '30 days' where id = '99000000-0000-4000-8000-0000000000d6' $$), 'ok', 'transfer: a different operator confirms it');
select ok((select confirmed_at > now() - interval '5 minutes' from crm.partner_transfer where id = '99000000-0000-4000-8000-0000000000d6'),
  'transfer: confirmed_at is the database''s now, never a back-dated value');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, confirmed_at = now() - interval '9 days'
  where id = '99000000-0000-4000-8000-0000000000d6' $$), 5), '23514', 'transfer: confirmed_at does not move without its confirmer');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, notes = 'editada', updated_by_operator_id = '99000000-0000-4000-8000-0000000000d1'
  where id = '99000000-0000-4000-8000-0000000000d6' $$), 'ok', 'transfer: the confirmer edits it');
select ok((select confirmed_at is null and confirmed_by_operator_id is null from crm.partner_transfer where id = '99000000-0000-4000-8000-0000000000d6'),
  'transfer: any edit clears the confirmation');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, confirmed_by_operator_id = '99000000-0000-4000-8000-0000000000d1',
  confirmed_at = now() where id = '99000000-0000-4000-8000-0000000000d6' $$), 5), '23514', 'transfer: nobody confirms what they last edited');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, transferred_on = current_date + 3
  where id = '99000000-0000-4000-8000-0000000000d6' $$), 5), '23514', 'transfer: a date in the future is refused');

-- allocations
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer_allocation set removed_at = null, removed_by_operator_id = null, remove_reason = null
  where id = '99000000-0000-4000-8000-0000000000d7' $$), 5), '23514', 'allocation: un-removing one cannot push the live amounts above the transfer');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.partner_transfer_allocation (transfer_id, amount_clp, is_retiro, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000d6', 10, true, '99000000-0000-4000-8000-0000000000d0') $$), 5), '23514', 'allocation: only an entrega (direction in) is split');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, partner = 'partner_a'
  where id = '99000000-0000-4000-8000-0000000000d5' $$), 5), '23514', 'transfer: a transfer holding allocations keeps its partner');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer set version = version + 1, direction = 'out'
  where id = '99000000-0000-4000-8000-0000000000d5' $$), 5), '23514', 'transfer: a transfer holding allocations keeps its direction');
select is(pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer_allocation set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000d1',
  remove_reason = 'reasignada' where id = '99000000-0000-4000-8000-0000000000d8' $$)
  || pg_temp.run_as('origenlab_api', $$ update crm.partner_transfer_allocation set removed_at = null, removed_by_operator_id = null, remove_reason = null
  where id = '99000000-0000-4000-8000-0000000000d7' $$), 'okok', 'allocation: swapping which one is live stays within the transfer');

-- paid_by: nobody chose, and no company payer
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.expense (month, category, amount_clp, paid_by) values (date '2026-11-01', 'otros', 5, 'empresa') $$), 5), '23514', 'expense.paid_by: empresa is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order (supplier_name, ordered_on, amount_original, amount_clp, paid_by) values ('Proveedor Ficticio', date '2026-11-02', 11, 11, 'empresa') $$), 5), '23514', 'supplier_order.paid_by: empresa is refused');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.expense (month, category, amount_clp, paid_by) values (date '2026-11-01', 'otros', 5, null) $$),
  'ok', 'expense.paid_by: nobody chose is representable');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.supplier_order (supplier_name, ordered_on, amount_original, amount_clp)
  values ('Proveedor Ficticio', date '2026-11-02', 10, 10) $$), 'ok', 'supplier_order.paid_by: no default any more');
select is((select paid_by from crm.supplier_order where supplier_name = 'Proveedor Ficticio' and amount_original = 10), null, 'supplier_order.paid_by: null until someone chooses');

-- every removal has an undo event; an expense says the day it was paid
select ok((select bool_and(pg_get_constraintdef(oid) like '%' || t || '%') from pg_constraint, unnest(array['expense.restored', 'finance_document.restored', 'purchase_allocation.restored']) t
            where conname = 'domain_event_type_check'), 'domain_event accepts the three restore events');
select has_column('crm', 'expense', 'paid_on', 'crm.expense.paid_on: the day someone said it was paid');

select * from finish();
rollback;
