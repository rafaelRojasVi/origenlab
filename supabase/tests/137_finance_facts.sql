-- Slice 9 (20261228100000): crm.bank_balance (#89), crm.tgr_agreement (#90), crm.tgr_agreement_instalment (#91), the client-pays-the-factor
-- columns on crm.invoice_cession and crm.supplier_order.assumed_pay_on / import_estimate_*. Fictitious fixtures only; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(73);

grant origenlab_api to session_user with set true, inherit false;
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
  values ('99000000-0000-4000-8000-0000000000e0', gen_random_uuid(), 'uno@example.test', 'Operadora Uno', 'admin', 'active');
insert into crm.invoice (id, doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount)
  values ('99000000-0000-4000-8000-0000000000e1', 33, 9302, date '2026-11-05', '76000000-1', 'CLIENTE FICTICIO SPA', 1000000, 190000, 1190000);
insert into crm.invoice_cession (id, invoice_id, ceded_on, factor_name, amount_ceded, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e2', '99000000-0000-4000-8000-0000000000e1', date '2026-11-06', 'Factoring Ficticio', 1190000, '99000000-0000-4000-8000-0000000000e0');
insert into crm.supplier_order (id, supplier_name, ordered_on, amount_original, currency)
  values ('99000000-0000-4000-8000-0000000000e3', 'Proveedor Ficticio', date '2026-11-01', 1000, 'USD');
insert into crm.tax_giro (id, folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on)
  values ('99000000-0000-4000-8000-0000000000e7', 1111111, date '2026-05-01', 21, date '2026-06-08', date '2026-08-20', 240000, date '2026-12-11', date '2026-12-11');
reset role;

-- shape
select has_table('crm', 'bank_balance', 'crm.bank_balance exists (#89)');
select has_table('crm', 'tgr_agreement', 'crm.tgr_agreement exists (#90)');
select has_table('crm', 'tgr_agreement_instalment', 'crm.tgr_agreement_instalment exists (#91)');
select has_column('crm', 'invoice_cession', 'client_due_on', 'a cession carries the day the client must pay the factor');
select has_column('crm', 'invoice_cession', 'client_paid_on', 'and the day the client paid it');
select has_column('crm', 'supplier_order', 'assumed_pay_on', 'a supplier order carries an assumed payment day');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'crm' and c.relname in ('bank_balance', 'tgr_agreement', 'tgr_agreement_instalment') and c.relrowsecurity),
  3, 'row level security is on for the three new tables');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'crm' and table_name in ('bank_balance', 'tgr_agreement', 'tgr_agreement_instalment')
              and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC', 'origenlab_worker')),
  0, 'no other role holds a privilege on them');
select is(left(pg_temp.run_as('origenlab_worker', $$ select 1 from crm.bank_balance $$), 5), '42501', 'the worker cannot read a bank balance');

-- bank_balance
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.bank_balance (id, read_on, account, amount_clp, note, recorded_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e4', date '2026-12-24', 'Banco Ficticio 0001', 1000, 'cartola', '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'the API records a bank balance');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.bank_balance (read_on, account, amount_clp, recorded_by_operator_id)
  values (date '2026-12-24', 'BANCO ficticio 0001', 5, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23505', 'one live balance per account per day, whatever the case');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.bank_balance (read_on, account, amount_clp, recorded_by_operator_id)
  values (date '2026-12-24', 'todas', 0, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'another account the same day, and a balance of zero, are fine');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.bank_balance (read_on, amount_clp, recorded_by_operator_id)
  values (date '2026-12-25', -1, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'a negative balance is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.bank_balance (read_on, account, amount_clp, recorded_by_operator_id)
  values (date '2026-12-25', '  ', 1, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'a blank account is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.bank_balance set removed_at = now() $$), 5), '23514', 'a removal without who and why is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.bank_balance set amount_clp = 9 $$), 5), '42501', 'a balance amount is never edited');
select is(pg_temp.run_as('origenlab_api', $$ update crm.bank_balance set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000e0', remove_reason = 'mal leído' where id = '99000000-0000-4000-8000-0000000000e4' $$), 'ok', 'a balance is removed with its reason');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.bank_balance (read_on, account, amount_clp, recorded_by_operator_id)
  values (date '2026-12-24', 'Banco Ficticio 0001', 2000, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'and the day can be typed again');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.bank_balance $$), 5), '42501', 'a balance is never deleted');

-- tgr_agreement and its instalments
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement (id, resolution, agreed_on, giro_folios, total_clp, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 'RES-FICTICIA-1', date '2026-11-02', array[1111111, 2222222], 240000, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'the API records an agreement');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement (resolution, agreed_on, giro_folios, total_clp, created_by_operator_id)
  values ('RES-FICTICIA-1', date '2026-11-03', array[3333333], 1, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23505', 'one live agreement per resolution');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement (resolution, agreed_on, giro_folios, total_clp, created_by_operator_id)
  values ('RES-FICTICIA-2', date '2026-11-03', array[]::bigint[], 1, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'an agreement covers at least one giro');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement (resolution, agreed_on, giro_folios, total_clp, created_by_operator_id)
  values ('RES-FICTICIA-2', date '2026-11-03', array[3333333], 0, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'an agreement total of zero is refused');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement_instalment (id, agreement_id, number, due_on, amount_clp, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e6', '99000000-0000-4000-8000-0000000000e5', 1, date '2026-11-30', 10000, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'the API records an instalment');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement_instalment (agreement_id, number, due_on, amount_clp, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 1, date '2026-12-31', 10000, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23505', 'an instalment number is unique within its agreement');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement_instalment (agreement_id, number, due_on, amount_clp, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 2, date '2026-12-31', 0, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23514', 'an instalment of zero is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement_instalment (agreement_id, number, amount_clp, created_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e5', 2, 10000, '99000000-0000-4000-8000-0000000000e0') $$), 5), '23502', 'an instalment needs its due date');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tgr_agreement_instalment set paid_on = date '2026-11-30' $$), 5), '23514', 'a payment needs its amount, who and when');
select is(pg_temp.run_as('origenlab_api', $$ update crm.tgr_agreement_instalment set paid_on = date '2026-11-30', paid_amount_clp = 10000,
  paid_recorded_by_operator_id = '99000000-0000-4000-8000-0000000000e0', paid_recorded_at = now(), version = version + 1 $$), 'ok', 'an instalment is marked paid');
select is(pg_temp.run_as('origenlab_api', $$ update crm.tgr_agreement_instalment set paid_on = null, paid_amount_clp = null,
  paid_recorded_by_operator_id = null, paid_recorded_at = null, version = version + 1 $$), 'ok', 'and the payment is undone');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tgr_agreement_instalment set amount_clp = 1 $$), 5), '42501', 'the plan itself is never edited');
select is(left(pg_temp.run_as('origenlab_api', $$ delete from crm.tgr_agreement_instalment $$), 5), '42501', 'an instalment is never deleted');
select is(pg_temp.run_as('origenlab_api', $$ update crm.tgr_agreement set removed_at = now(), removed_by_operator_id = '99000000-0000-4000-8000-0000000000e0', remove_reason = 'mal copiado' $$), 'ok', 'an agreement is removed with its reason');

-- a second agreement may cover a giro that another live agreement already covers (Tesorería lists both)
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement (resolution, agreed_on, giro_folios, total_clp, created_by_operator_id)
  values ('RES-FICTICIA-3', date '2026-11-10', array[1111111], 200000, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'two live agreements may cover the same giro');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tgr_agreement (resolution, agreed_on, giro_folios, total_clp, created_by_operator_id)
  values ('RES-FICTICIA-4', date '2026-11-11', array[1111111], 200000, '99000000-0000-4000-8000-0000000000e0') $$), 'ok', 'and a third one');

-- giro: Tesorería's total with surcharges and the day it was read
select has_column('crm', 'tax_giro', 'tgr_total_clp', 'a giro carries Tesorería''s total with surcharges');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set tgr_total_clp = 270000 $$), 5), '23514', 'the total needs the day it was read');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set tgr_total_clp = 0, tgr_read_on = date '2026-12-24' $$), 5), '23514', 'a total of zero is refused');
select is(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set tgr_total_clp = 270000, tgr_read_on = date '2026-12-24' where folio = 1111111 $$), 'ok', 'the API records the total with surcharges');

-- cession: when the client must pay the factor, and that it did
select is(pg_temp.run_as('origenlab_api', $$ update crm.invoice_cession set client_due_on = date '2027-01-10', version = version + 1 $$), 'ok', 'the API sets the day the client must pay the factor');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.invoice_cession set client_paid_on = date '2027-01-09' $$), 5), '23514', 'the client''s payment needs who and when');
select is(pg_temp.run_as('origenlab_api', $$ update crm.invoice_cession set client_paid_on = date '2027-01-09',
  client_paid_recorded_by_operator_id = '99000000-0000-4000-8000-0000000000e0', client_paid_recorded_at = now(), version = version + 1 $$), 'ok', 'the client''s payment to the factor is recorded');
select is(pg_temp.run_as('origenlab_api', $$ update crm.invoice_cession set client_paid_on = null, client_paid_recorded_by_operator_id = null,
  client_paid_recorded_at = null, version = version + 1 $$), 'ok', 'and undone');

-- supplier order: the assumed day
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set assumed_pay_on = date '2027-01-13' where id = '99000000-0000-4000-8000-0000000000e3' $$), 'ok', 'the API sets an assumed payment day on a supplier order');

select has_column('crm', 'supplier_order', 'import_estimate_clp', 'a supplier order carries a hand-set import estimate');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set import_estimate_clp = 500000 where id = '99000000-0000-4000-8000-0000000000e3' $$), 5), '23514', 'an estimate needs who and when');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set import_estimate_clp = -1, import_estimate_by_operator_id = '99000000-0000-4000-8000-0000000000e0',
  import_estimate_at = now() where id = '99000000-0000-4000-8000-0000000000e3' $$), 5), '23514', 'a negative estimate is refused');
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set import_estimate_clp = 500000, import_estimate_by_operator_id = '99000000-0000-4000-8000-0000000000e0',
  import_estimate_at = now(), version = version + 1 where id = '99000000-0000-4000-8000-0000000000e3' $$), 'ok', 'the API records an import estimate');
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set import_estimate_clp = null, import_estimate_by_operator_id = null,
  import_estimate_at = null, version = version + 1 where id = '99000000-0000-4000-8000-0000000000e3' $$), 'ok', 'and clears it');

select has_column('crm', 'supplier_order', 'import_estimate_by_operator_id', 'an estimate carries who typed it');
select has_column('crm', 'supplier_order', 'import_estimate_at', 'and when');
select has_column('crm', 'supplier_order', 'is_estimate', 'a supplier order says whether it is only a cost taken from a quote');
select col_type_is('crm', 'supplier_order', 'is_estimate', 'boolean', 'the flag is a boolean');
select col_not_null('crm', 'supplier_order', 'is_estimate', 'and never null');
select col_default_is('crm', 'supplier_order', 'is_estimate', 'false', 'and a new order is a real one unless it says otherwise');
select is(pg_temp.run_as('origenlab_api', $$ update crm.supplier_order set is_estimate = true, version = version + 1 where id = '99000000-0000-4000-8000-0000000000e3' $$), 'ok', 'the API flags an order as an estimate (and a save clears it)');

-- expenses: honorarios withholding and «sin IVA»
select has_column('crm', 'expense', 'retencion_clp', 'an expense carries the withholding of a boleta de honorarios');
select has_column('crm', 'expense', 'sin_iva', 'and whether it carries no IVA');
select col_not_null('crm', 'expense', 'sin_iva', 'the «sin IVA» flag is never null');
select col_default_is('crm', 'expense', 'sin_iva', 'false', 'and an expense carries IVA unless it says otherwise');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.expense (month, category, amount_clp, source, retencion_clp, sin_iva) values (date '2026-12-01', 'honorarios', 100000, 'manual', 15250, true) $$), 'ok', 'the API records a fee with its withholding');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.expense (month, category, amount_clp, source, retencion_clp) values (date '2026-12-01', 'honorarios', 100000, 'manual', 100001) $$), 5), '23514', 'a withholding above the amount is refused');

-- domain events
set local role origenlab_owner;  -- the validity function is the owner's: the test session may not execute it
select ok(crm.domain_event_is_valid('bank_balance', 'bank_balance.recorded', 1::smallint, '{}'::jsonb)
      and crm.domain_event_is_valid('tgr_agreement', 'tgr_agreement.instalment_paid', 1::smallint, '{}'::jsonb)
      and not crm.domain_event_is_valid('tgr_agreement', 'bank_balance.recorded', 1::smallint, '{}'::jsonb),
  'domain_event accepts the two new aggregate families and keeps the family match');
select ok(crm.domain_event_is_valid('tax_giro', 'tax_giro.tgr_total_read', 1::smallint, '{}'::jsonb)
      and not crm.domain_event_is_valid('tgr_agreement', 'tax_giro.tgr_total_read', 1::smallint, '{}'::jsonb),
  'domain_event accepts the Tesorería total read of a giro, only on a giro');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'domain_event_type_check' and conrelid = 'crm.domain_event'::regclass)
      like all (array['%invoice_cession.client_paid_undone%', '%tgr_agreement.instalment_unpaid%', '%bank_balance.removed%', '%supplier_payee.saved%']),
  'the new event types are listed and the older ones kept');
reset role;

-- row_payment: the entrega a payment with Sebastián's money recorded
set local role origenlab_owner;
insert into crm.partner_transfer (id, partner, direction, transferred_on, amount_clp, paid_to, registered_by_operator_id)
  values ('99000000-0000-4000-8000-0000000000e8', 'partner_b', 'in', date '2026-12-10', 119000, 'proveedor', '99000000-0000-4000-8000-0000000000e0');
reset role;
select has_column('crm', 'row_payment', 'partner_transfer_id', 'a payment remembers the entrega it recorded');
select has_column('crm', 'row_payment', 'partner_entrega_clp', 'and how many pesos of it');
select ok(exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
                   where i.indrelid = 'crm.row_payment'::regclass and a.attname = 'partner_transfer_id'), 'the foreign key is indexed');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, recorded_by_operator_id, partner_transfer_id, partner_entrega_clp)
  values (gen_random_uuid(), 'expense', gen_random_uuid(), date '2026-12-10', 119000, 'partner_b', '99000000-0000-4000-8000-0000000000e0', '99000000-0000-4000-8000-0000000000e8', 119000) $$), 'ok',
  'the API records a payment with its entrega');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, recorded_by_operator_id, partner_transfer_id)
  values (gen_random_uuid(), 'expense', gen_random_uuid(), date '2026-12-10', 1, 'partner_b', '99000000-0000-4000-8000-0000000000e0', '99000000-0000-4000-8000-0000000000e8') $$), 5), '23514', 'the transfer and its pesos go together');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, recorded_by_operator_id, partner_transfer_id, partner_entrega_clp)
  values (gen_random_uuid(), 'expense', gen_random_uuid(), date '2026-12-10', 1, 'partner_b', '99000000-0000-4000-8000-0000000000e0', '99000000-0000-4000-8000-0000000000e8', 0) $$), 5), '23514', 'an entrega of zero pesos is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ insert into crm.row_payment (payment_group, subject_kind, subject_id, paid_on, amount, paid_by, recorded_by_operator_id, partner_transfer_id, partner_entrega_clp)
  values (gen_random_uuid(), 'expense', gen_random_uuid(), date '2026-12-10', 1, 'partner_b', '99000000-0000-4000-8000-0000000000e0', gen_random_uuid(), 1) $$), 5), '23503', 'the transfer must exist');

-- a month''s F29 noted by mistake is removed with its own event
set local role origenlab_owner;
select ok(crm.domain_event_is_valid('tax_period', 'tax_period.removed', 1::smallint, '{}'::jsonb)
      and not crm.domain_event_is_valid('expense', 'tax_period.removed', 1::smallint, '{}'::jsonb),
  'domain_event accepts «tax_period.removed», only on a tax period');
reset role;

select * from finish();
rollback;
