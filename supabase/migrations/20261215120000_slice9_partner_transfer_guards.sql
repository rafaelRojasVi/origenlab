-- Slice 9 — partner transfer guards (adversarial review, 2026-12-14). No table: one column, two guard functions.
--
--   * crm.partner_transfer.updated_by_operator_id: who last edited the row (the registrant at first). A transfer is
--     confirmed by someone who neither registered it nor last edited it (decision 15): partner_transfer_confirmed_by_last_editor.
--   * The over-allocation guard also runs on UPDATE of an allocation (un-removing one, changing its amount), refuses an
--     allocation on a transfer that is not an entrega (direction in), and a transfer holding live allocations changes neither
--     partner nor direction.
--   * origenlab_api can no longer rewrite registered_by_operator_id or created_at (column privileges), and a trigger keeps
--     the rest honest: every update bumps version by one, confirmed_at is the database's now() the moment a confirmer is
--     set (no back-dating) and moves only with its confirmer, any change to what the transfer says (partner, direction,
--     date, amount, paid_to, notes) clears the confirmation, and a date cannot be in the Santiago future.

--   * «Pagó con» is a partner or nobody. There is no «empresa» payer (the company has no account of its own, decision 24):
--     crm.expense.paid_by and crm.supplier_order.paid_by take 'partner_a' / 'partner_b' or NULL (nobody chose), with no default.
--     Every existing 'empresa' was the column default, never a choice, so it becomes NULL (a partner value stays: a person set it).

set role origenlab_owner;

alter table crm.expense alter column paid_by drop not null, alter column paid_by drop default;
alter table crm.supplier_order alter column paid_by drop not null, alter column paid_by drop default;
alter table crm.expense drop constraint expense_paid_by_check;
alter table crm.supplier_order drop constraint supplier_order_paid_by_check;
update crm.expense set paid_by = null where paid_by = 'empresa';
update crm.supplier_order set paid_by = null where paid_by = 'empresa';
alter table crm.expense add constraint expense_paid_by_check check (paid_by in ('partner_a', 'partner_b'));
alter table crm.supplier_order add constraint supplier_order_paid_by_check check (paid_by in ('partner_a', 'partner_b'));
comment on column crm.expense.paid_by is 'Who paid: partner_a or partner_b; null = nobody chose yet. There is no company payer.';
comment on column crm.supplier_order.paid_by is 'Who paid the order: partner_a or partner_b; null = nobody chose yet.';

alter table crm.expense add column spent_on date;
alter table crm.expense add constraint expense_spent_on_in_month check (spent_on is null or date_trunc('month', spent_on)::date = month);
comment on column crm.expense.spent_on is 'The day the expense was paid, when someone said it; null = only the month is known.';

alter table crm.partner_transfer add column updated_by_operator_id uuid references platform.operator (id);
update crm.partner_transfer set updated_by_operator_id = registered_by_operator_id;
alter table crm.partner_transfer alter column updated_by_operator_id set not null;
create index partner_transfer_updated_by_idx on crm.partner_transfer (updated_by_operator_id);
alter table crm.partner_transfer add constraint partner_transfer_confirmed_by_last_editor check (
  confirmed_by_operator_id is null or confirmed_by_operator_id <> updated_by_operator_id);
comment on column crm.partner_transfer.updated_by_operator_id is
  'Who last edited the transfer (the registrant until someone else edits it). The confirmer is never this operator (partner_transfer_confirmed_by_last_editor).';

revoke update on crm.partner_transfer from origenlab_api;
grant update (partner, direction, transferred_on, amount_clp, paid_to, notes, confirmed_at, confirmed_by_operator_id,
              updated_by_operator_id, version, updated_at, removed_at, removed_by_operator_id, remove_reason)
  on crm.partner_transfer to origenlab_api;

create or replace function crm.partner_transfer_guard() returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.transferred_on > (now() at time zone 'America/Santiago')::date
     and (tg_op = 'INSERT' or new.transferred_on is distinct from old.transferred_on) then
    raise exception 'crm.partner_transfer: a transfer cannot be dated in the future' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    new.updated_by_operator_id := new.registered_by_operator_id;
    new.confirmed_at := null;
    new.confirmed_by_operator_id := null;
    return new;
  end if;
  if new.version <> old.version + 1 then
    raise exception 'crm.partner_transfer: every change bumps the version by one (%, then %)', old.version, new.version
      using errcode = '23514';
  end if;
  if (new.partner, new.direction, new.transferred_on, new.amount_clp, new.paid_to, new.notes)
     is distinct from (old.partner, old.direction, old.transferred_on, old.amount_clp, old.paid_to, old.notes) then
    new.confirmed_at := null;
    new.confirmed_by_operator_id := null;
  elsif new.confirmed_by_operator_id is distinct from old.confirmed_by_operator_id then
    new.confirmed_at := case when new.confirmed_by_operator_id is null then null else now() end;
  elsif new.confirmed_at is distinct from old.confirmed_at then
    raise exception 'crm.partner_transfer: confirmed_at moves only with its confirmer' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger partner_transfer_guard
  before insert or update on crm.partner_transfer
  for each row execute function crm.partner_transfer_guard();

-- The allocation guard, now on insert AND update of an allocation, and on partner / direction of the transfer.
create or replace function crm.partner_transfer_allocation_guard() returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  v_amount bigint;
  v_removed timestamptz;
  v_direction text;
  v_live bigint;
begin
  if tg_table_name = 'partner_transfer_allocation' then
    if new.removed_at is not null then
      return new;  -- a removal never adds money
    end if;
    select t.amount_clp, t.removed_at, t.direction into v_amount, v_removed, v_direction
      from crm.partner_transfer t where t.id = new.transfer_id for update;
    if v_removed is not null then
      raise exception 'crm.partner_transfer_allocation: a removed transfer takes no allocation' using errcode = '23514';
    end if;
    if v_direction <> 'in' then
      raise exception 'crm.partner_transfer_allocation: only money a partner handed over is split' using errcode = '23514';
    end if;
    select coalesce(sum(a.amount_clp), 0) into v_live
      from crm.partner_transfer_allocation a
     where a.transfer_id = new.transfer_id and a.removed_at is null and a.id <> new.id;
    if v_live + new.amount_clp > v_amount then
      raise exception 'crm.partner_transfer_allocation: the allocations (%) would exceed the transfer (%)',
        v_live + new.amount_clp, v_amount using errcode = '23514';
    end if;
  else
    select coalesce(sum(a.amount_clp), 0) into v_live
      from crm.partner_transfer_allocation a where a.transfer_id = new.id and a.removed_at is null;
    if new.removed_at is not null and v_live > 0 then
      raise exception 'crm.partner_transfer: a transfer holding allocations cannot be removed' using errcode = '23514';
    end if;
    if new.amount_clp < v_live then
      raise exception 'crm.partner_transfer: the amount (%) is below what is allocated (%)', new.amount_clp, v_live
        using errcode = '23514';
    end if;
    if v_live > 0 and (new.partner <> old.partner or new.direction <> old.direction) then
      raise exception 'crm.partner_transfer: a transfer holding allocations keeps its partner and direction' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

drop trigger partner_transfer_allocation_within_transfer on crm.partner_transfer_allocation;
create trigger partner_transfer_allocation_within_transfer
  before insert or update of removed_at, amount_clp on crm.partner_transfer_allocation
  for each row execute function crm.partner_transfer_allocation_guard();
drop trigger partner_transfer_covers_allocations on crm.partner_transfer;
create trigger partner_transfer_covers_allocations
  before update of amount_clp, removed_at, partner, direction on crm.partner_transfer
  for each row execute function crm.partner_transfer_allocation_guard();

reset role;
