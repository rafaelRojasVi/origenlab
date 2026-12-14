-- Slice 9 — every finance removal has an undo, and an expense says the day it was paid (2026-12-15).
--
--   * crm.domain_event accepts expense.restored, finance_document.restored and purchase_allocation.restored (the events of
--     restore-expense, restore-finance-document and restore-purchase-allocation; the rows were already removed softly).
--   * crm.expense.paid_on: the day someone said the expense was paid (null = not said). It is not spent_on (the day it was
--     incurred) and has no month constraint: an SII purchase of October may be paid in November.
--
-- No table, policy or grant on a new table: origenlab_api already holds table-level UPDATE on crm.expense and the removal
-- columns of crm.finance_document and crm.purchase_allocation, which is all a restore sets.

set role origenlab_owner;

alter table crm.expense add column paid_on date;
comment on column crm.expense.paid_on is 'The day the expense was paid, when someone said it; null = not said. Set by set-paid-on.';

do $$
declare
  def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_type_check' and conrelid = 'crm.domain_event'::regclass;
  def := replace(def, '''expense.removed''::text', '''expense.removed''::text, ''expense.restored''::text');
  def := replace(def, '''finance_document.removed''::text', '''finance_document.removed''::text, ''finance_document.restored''::text');
  def := replace(def, '''purchase_allocation.removed''::text', '''purchase_allocation.removed''::text, ''purchase_allocation.restored''::text');
  alter table crm.domain_event drop constraint domain_event_type_check;
  execute 'alter table crm.domain_event add constraint domain_event_type_check ' || def;
end $$;

reset role;
