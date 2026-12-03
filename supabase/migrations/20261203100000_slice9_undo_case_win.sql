-- Slice 9 — an admin undoes a person's win (owner request 2026-12-03).
--
-- `won` was terminal except for the declared correction of 20261005120000, which takes back only a
-- win the email rules (a worker event) set. A person who marked a case «Ganada» by mistake had no way
-- back. This adds ONE exception to the stage guard, otherwise identical to 20261010180000: with
-- `origenlab.case_win_undo` = the case id, a `won` case may return to the `from_stage` of the latest
-- `opportunity.staged` event into `won`, whatever its actor. Any other stage is refused. No new table
-- and no new event type: the API records the undo as `opportunity.stage_corrected` with `undo_win`.

set role origenlab_owner;

create or replace function crm.opportunity_stage_guard() returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  v_came_from text;
  v_actor text;
begin
  if tg_op = 'INSERT' then
    if new.stage <> 'lead' then
      raise exception
        'crm.opportunity: a case is opened at stage ''lead'' and moves from there; % is not an opening stage',
        new.stage
        using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- A case an undo discarded (`discarded_by_correction`) was never a case: it is not reopened.
  -- Its email opens a new one instead.
  if new.stage <> old.stage and old.stage = 'abandoned' and old.close_reason = 'discarded_by_correction' then
    raise exception
      'crm.opportunity %: this case was discarded by a correction and is not reopened; open a new case from the email',
      old.id
      using errcode = 'P0001';
  end if;

  if new.stage <> old.stage and not (new.stage = any (case old.stage
        when 'lead'        then array['qualifying', 'abandoned', 'lost']
        when 'qualifying'  then array['qualified', 'lead', 'abandoned', 'lost']
        when 'qualified'   then array['quoting', 'qualifying', 'abandoned', 'lost']
        when 'quoting'     then array['negotiating', 'qualified', 'abandoned', 'lost']
        when 'negotiating' then array['won', 'lost', 'quoting', 'abandoned']
        -- Reopening (owner decision 2026-10-10): a lost or abandoned case goes back to any open
        -- stage as the SAME case, keeping its quotes and history. `won` stays terminal: taking
        -- back a win is the correction below, never a stage move.
        when 'lost'        then array['lead', 'qualifying', 'qualified', 'quoting', 'negotiating']
        when 'abandoned'   then array['lead', 'qualifying', 'qualified', 'quoting', 'negotiating']
        else array[]::text[]
      end))
  then
    -- An admin's undo of a win (2026-12-03): a declared undo of this very case takes a `won` case back
    -- to the stage its latest win came from, whoever recorded the win. The API checks the role, the
    -- reason and that no invoice exists; this is the only stage it may return to.
    if old.stage = 'won'
       and coalesce(current_setting('origenlab.case_win_undo', true), '') = old.id::text
    then
      select e.payload ->> 'from_stage' into v_came_from
        from crm.domain_event e
       where e.aggregate_kind = 'opportunity'
         and e.aggregate_id = old.id
         and e.event_type = 'opportunity.staged'
         and e.payload ->> 'to_stage' = 'won'
       order by e.seq desc
       limit 1;
      if v_came_from is not null and v_came_from = new.stage then
        return new;
      end if;
      raise exception
        'crm.opportunity %: undoing a win returns ''won'' only to the stage it came from (%), not ''%''',
        old.id, coalesce(v_came_from, 'unknown'), new.stage
        using errcode = 'P0001';
    end if;
    -- The one way out of `won` or `lost`: a declared correction of this very case, back to the
    -- stage the audit stream says it came from (spec 2026-10-05 §4).
    if old.stage in ('won', 'lost')
       and coalesce(current_setting('origenlab.case_stage_correction', true), '') = old.id::text
       and new.stage not in ('won', 'lost', 'abandoned')
    then
      select e.payload ->> 'from_stage', e.actor_kind into v_came_from, v_actor
        from crm.domain_event e
       where e.aggregate_kind = 'opportunity'
         and e.aggregate_id = old.id
         and e.event_type = 'opportunity.staged'
         and e.payload ->> 'to_stage' = old.stage
       order by e.seq desc
       limit 1;
      if v_actor is distinct from 'worker' then
        raise exception
          'crm.opportunity %: only a stage the email rules set (a worker event) is corrected; a person closed this one',
          old.id
          using errcode = 'P0001';
      end if;
      if v_came_from is not null and v_came_from = new.stage then
        return new;
      end if;
      raise exception
        'crm.opportunity %: a correction returns ''%'' only to the stage it came from (%), not ''%''',
        old.id, old.stage, coalesce(v_came_from, 'unknown'), new.stage
        using errcode = 'P0001';
    end if;
    if old.stage in ('won', 'lost', 'abandoned') then
      raise exception
        'crm.opportunity %: stage ''%'' does not move to ''%'': a closed case reopens only to an open stage, and a won case only by a correction',
        old.id, old.stage, new.stage
        using errcode = 'P0001';
    end if;
    raise exception
      'crm.opportunity %: ''%'' → ''%'' is not an allowed transition (WORKFLOWS.md §1.1)',
      old.id, old.stage, new.stage
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

comment on function crm.opportunity_stage_guard() is
  'WORKFLOWS.md §1.1 — a case opens at `lead` and moves only along the transition table. `lost` and `abandoned` reopen to any open stage as the same case (2026-10-10), except a case an undo discarded (discarded_by_correction). `won` is terminal; the exceptions are a declared correction (origenlab.case_stage_correction = the case id) returning `won`/`lost` to the stage its latest opportunity.staged event came from when that event is a worker event, and an admin''s declared undo of a win (origenlab.case_win_undo = the case id) returning `won` to the from_stage of its latest staged-into-won event, whoever recorded it (2026-12-03). SECURITY INVOKER.';

reset role;
