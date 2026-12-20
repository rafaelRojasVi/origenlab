-- Slice 9 — prospección por teléfono: a caller works through prospect findings by phone
-- (DOMAIN.md §7.17).
--
--   * crm.note.call_outcome gains volver_llamar, no_interesa and interesado.
--   * Three nullable columns on crm.note, only on a call record (note_kind 'llamada'), written once:
--       call_next_at    when to call again; required when the outcome is volver_llamar.
--       call_reason     why not interested: no_compra_equipos, ya_tiene_proveedor, sin_presupuesto
--                       or otro; required when the outcome is no_interesa.
--       qualification   a JSON object (necesidad, presupuesto_ciclo, plazo, quien_decide, each
--                       {"valor", "nota"}); its keys are the API's rule, the table checks the shape.
--   * crm.prospect_edit.changes may carry phone_source_url: a phone a person finds carries where.
--   * platform.operator_profile.home_filter gains 'prospectar' (the caller lands on «Llamadas»).
--   * Five partial expression indexes on evidence.source_record (kind prospect_finding) for the
--     call queue's filters over ~11,500 findings.
--
--   No new grant: origenlab_api has table-level insert on crm.note (the new columns included) and
--   a column-level UPDATE list that does not name them. crm.note_guard() is replaced so the three
--   columns are frozen after insert, like the other call columns. Every existing row satisfies
--   the wider checks.

set role origenlab_owner;

-- ── crm.note ─────────────────────────────────────────────────────────────────────────────────
alter table crm.note
  add column call_next_at timestamptz,
  add column call_reason text,
  add column qualification jsonb;

alter table crm.note
  drop constraint note_call_outcome_check,
  add constraint note_call_outcome_check check (
    call_outcome in ('contesto', 'no_contesto', 'buzon', 'numero_malo', 'reunion', 'whatsapp',
                     'volver_llamar', 'no_interesa', 'interesado')
  ),
  add constraint note_call_next_at_required check (
    call_outcome is distinct from 'volver_llamar' or call_next_at is not null
  ),
  add constraint note_call_reason_check check (
    call_reason in ('no_compra_equipos', 'ya_tiene_proveedor', 'sin_presupuesto', 'otro')
  ),
  add constraint note_call_reason_required check (
    call_outcome is distinct from 'no_interesa' or call_reason is not null
  ),
  add constraint note_qualification_object check (jsonb_typeof(qualification) = 'object'),
  -- `is true`: a null note_kind makes the comparison null, and a null check passes.
  add constraint note_call_prospecting_shape check (
    (call_next_at is null and call_reason is null and qualification is null)
    or (note_kind = 'llamada') is true
  );

comment on column crm.note.call_outcome is
  'How a contact record ended: contesto, no_contesto, buzon, numero_malo, reunion, whatsapp (a WhatsApp sent), volver_llamar, no_interesa or interesado. Required when note_kind is llamada, null otherwise. Written once at insert.';
comment on column crm.note.call_next_at is
  'When to call again. Required when call_outcome is volver_llamar; only on a llamada. Written once at insert.';
comment on column crm.note.call_reason is
  'Why the prospect is not interested: no_compra_equipos, ya_tiene_proveedor, sin_presupuesto or otro. Required when call_outcome is no_interesa; only on a llamada. Written once at insert.';
comment on column crm.note.qualification is
  'The call''s qualification, a JSON object: necesidad, presupuesto_ciclo, plazo, quien_decide, each {"valor": si|parcial|no|nose, "nota": text}. Only on a llamada. Written once at insert.';

-- 20261122100000_slice9_audit_fixes.sql's guard, with the three new call columns frozen.
create or replace function crm.note_guard() returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'crm.note is never deleted; archive it instead' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    if new.subject_id is distinct from old.subject_id
       and old.subject_kind = 'person' and new.subject_kind = 'person'
       and new.body = old.body
       and new.author_operator_id = old.author_operator_id
       and new.root_note_id is not distinct from old.root_note_id
       and new.revision_of_note_id is not distinct from old.revision_of_note_id
       and new.revision_no = old.revision_no
       and new.status = old.status
       and new.version = old.version
       and new.created_at = old.created_at
       and new.archived_at is not distinct from old.archived_at
       and new.archived_by_operator_id is not distinct from old.archived_by_operator_id
       and new.archive_reason is not distinct from old.archive_reason
       and new.note_kind is not distinct from old.note_kind
       and new.call_outcome is not distinct from old.call_outcome
       and new.call_next_step is not distinct from old.call_next_step
       and new.occurred_at is not distinct from old.occurred_at
       and new.call_next_at is not distinct from old.call_next_at
       and new.call_reason is not distinct from old.call_reason
       and new.qualification is not distinct from old.qualification
       and exists (select 1 from crm.person p
                    where (p.id = old.subject_id and p.merged_into_person_id = new.subject_id)
                       or (p.id = new.subject_id and p.merged_into_person_id = old.subject_id)) then
      return new;  -- a merge (or its undo) repoints the note; version stays the same
    end if;
    if new.body is distinct from old.body
       or new.author_operator_id is distinct from old.author_operator_id
       or new.subject_kind is distinct from old.subject_kind
       or new.subject_id is distinct from old.subject_id
       or new.root_note_id is distinct from old.root_note_id
       or new.revision_of_note_id is distinct from old.revision_of_note_id
       or new.revision_no is distinct from old.revision_no
       or new.created_at is distinct from old.created_at
       or new.note_kind is distinct from old.note_kind
       or new.call_outcome is distinct from old.call_outcome
       or new.call_next_step is distinct from old.call_next_step
       or new.occurred_at is distinct from old.occurred_at
       or new.call_next_at is distinct from old.call_next_at
       or new.call_reason is distinct from old.call_reason
       or new.qualification is distinct from old.qualification then
      raise exception 'crm.note % is written once: revise it with a new row' , old.id using errcode = 'P0001';
    end if;
    if old.status = 'archived' and new.status = 'archived'
       and (new.archived_at, new.archived_by_operator_id, new.archive_reason)
           is distinct from (old.archived_at, old.archived_by_operator_id, old.archive_reason) then
      raise exception 'crm.note % archive record is immutable', old.id using errcode = 'P0001';
    end if;
    if new.version <> old.version + 1 then
      raise exception 'crm.note % version must advance by one', old.id using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

comment on function crm.note_guard() is
  'Trigger guard for crm.note: never deleted; body, author, subject, chain, time and the call columns (note_kind, call_outcome, call_next_step, occurred_at, call_next_at, call_reason, qualification) never change — except a person note repointed by a merge (old subject merged into the new, or the undo), with every other column unchanged; only status/archive fields move, once, and version advances by exactly one. SECURITY INVOKER.';

-- ── crm.prospect_edit: a phone carries its source ────────────────────────────────────────────
alter table crm.prospect_edit
  drop constraint prospect_edit_changes_keys,
  add constraint prospect_edit_changes_keys check (changes - array[
    'person_name', 'role', 'organization_name', 'unit', 'email', 'email_source_url', 'email_source_note',
    'phone', 'phone_source_url', 'website', 'linkedin_person', 'linkedin_org', 'orcid', 'scholar',
    'why_now', 'equipment', 'fund_label', 'amount_label'
  ]::text[] = '{}'::jsonb);

-- ── platform.operator_profile: the «prospectar» home ─────────────────────────────────────────
alter table platform.operator_profile
  drop constraint operator_profile_home_filter_check,
  add constraint operator_profile_home_filter_check
    check (home_filter in ('todo', 'llamadas', 'cotizar', 'prospectar'));

comment on column platform.operator_profile.home_filter is
  'The view this profile opens on: todo, llamadas or cotizar (Hoy), or prospectar («Llamadas», the phone-prospecting queue); null = the dashboard default. Written only by the roster tool; not a security field (no version bump). DOMAIN.md §7 #39.';

-- ── evidence.source_record: the call queue's filters over prospect findings ──────────────────
create index source_record_prospect_kind_idx on evidence.source_record ((payload ->> 'kind'))
  where kind = 'prospect_finding';
create index source_record_prospect_is_lab_idx on evidence.source_record ((payload ->> 'is_lab'))
  where kind = 'prospect_finding';
create index source_record_prospect_fit_idx on evidence.source_record ((payload ->> 'fit'))
  where kind = 'prospect_finding';
create index source_record_prospect_segment_idx on evidence.source_record ((payload ->> 'segment'))
  where kind = 'prospect_finding';
create index source_record_prospect_has_phone_idx on evidence.source_record (((payload ->> 'phone') is not null))
  where kind = 'prospect_finding';

reset role;
