-- Slice 9 — prospección por teléfono: call outcomes volver_llamar / no_interesa / interesado with
-- their next date, reason and qualification on crm.note; a sourced phone edit on a prospect; the
-- «prospectar» home; indexes over prospect findings. Companion to
-- `20261221100000_slice9_prospeccion_telefono.sql`. Fictitious fixtures only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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

-- A call note on the fixture case: outcome and extra columns spliced in.
create function pg_temp.call(p_cols text, p_vals text) returns text
language sql as $f$
  select pg_temp.run_as('origenlab_api', format($$ insert into crm.note
      (subject_kind, subject_id, author_operator_id, body, note_kind%s)
    values ('opportunity', '99000000-0000-4000-9900-000000003500',
            '99000000-0000-4000-9900-000000003501', 'Llamada', 'llamada'%s) $$, p_cols, p_vals))
$f$;

-- ── shape ────────────────────────────────────────────────────────────────────────────────────
select col_type_is('crm', 'note', 'call_next_at', 'timestamp with time zone', 'call_next_at is timestamptz');
select col_type_is('crm', 'note', 'call_reason', 'text', 'call_reason is text');
select col_type_is('crm', 'note', 'qualification', 'jsonb', 'qualification is jsonb');
select col_hasnt_default('crm', 'note', 'call_next_at', 'call_next_at has no default');
select col_hasnt_default('crm', 'note', 'call_reason', 'call_reason has no default');
select col_hasnt_default('crm', 'note', 'qualification', 'qualification has no default');

-- ── fixtures ─────────────────────────────────────────────────────────────────────────────────
set local role origenlab_owner;
insert into platform.operator (id, auth_user_id, email_norm, display_name, role, status)
  values ('99000000-0000-4000-9900-000000003501', '99000000-0000-4000-9900-0000000035f1',
          'llamador@ficticio.invalid', 'Llamador Ficticio', 'sales', 'active');
insert into crm.opportunity (id, title, stage, owner_operator_id)
  values ('99000000-0000-4000-9900-000000003500', 'Caso Ficticio', 'lead',
          '99000000-0000-4000-9900-000000003501');
insert into evidence.source_record
    (id, kind, dedupe_key, payload, payload_sha256, source_uri, acquired_at, review_status)
  values ('99000000-0000-4000-9900-000000003510', 'prospect_finding',
          'prospect:registro_publico:ficticio-1', '{"organization_name": "Instituto Ficticio"}'::jsonb,
          repeat('d', 64), 'https://ficticio.invalid/registro', now(), 'pending');
insert into platform.auth_principal (id, email_norm) values
  ('99000000-0000-4000-9900-000000003502', 'compartida@ficticio.invalid');
insert into platform.operator (id, auth_user_id, display_name, role, status, sign_in_kind) values
  ('99000000-0000-4000-9900-000000003503', gen_random_uuid(), 'Perfil Llamadas', 'sales', 'active', 'shared_profile');
insert into platform.operator_profile (operator_id, principal_id, profile_key, pin_hash) values
  ('99000000-0000-4000-9900-000000003503', '99000000-0000-4000-9900-000000003502', 'llamadas-uno',
   '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g');
reset role;

-- ── accepted (written by the API role: its column privileges cover the new columns) ──────────
select is(pg_temp.call(', call_outcome, call_next_at', $$, 'volver_llamar', now() + interval '2 days'$$),
  'ok', 'volver_llamar with a next date');
select is(pg_temp.call(', call_outcome, call_reason', $$, 'no_interesa', 'ya_tiene_proveedor'$$),
  'ok', 'no_interesa with a reason');
select is(pg_temp.call(', call_outcome, qualification',
    $$, 'interesado', '{"necesidad": {"valor": "si", "nota": ""}, "quien_decide": {"valor": "nose", "nota": ""}}'$$),
  'ok', 'interesado with a qualification');
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.note
    (id, subject_kind, subject_id, author_operator_id, body, note_kind, call_outcome, call_next_at, call_reason, qualification)
  values ('99000000-0000-4000-9900-000000003520', 'opportunity', '99000000-0000-4000-9900-000000003500',
          '99000000-0000-4000-9900-000000003501', 'Llamada', 'llamada', 'volver_llamar',
          now() + interval '1 day', 'otro', '{}') $$),
  'ok', 'all three columns on one call (the row the guard tests update)');

-- ── refused ──────────────────────────────────────────────────────────────────────────────────
select matches(pg_temp.call(', call_outcome', $$, 'volver_llamar'$$),
  '^23514: .*note_call_next_at_required', 'volver_llamar needs call_next_at');
select matches(pg_temp.call(', call_outcome', $$, 'no_interesa'$$),
  '^23514: .*note_call_reason_required', 'no_interesa needs call_reason');
select matches(pg_temp.call(', call_outcome, call_reason', $$, 'no_interesa', 'x'$$),
  '^23514: .*note_call_reason_check', 'call_reason is a closed list');
select matches(pg_temp.call(', call_outcome, qualification', $$, 'interesado', '[]'$$),
  '^23514: .*note_qualification_object', 'qualification is a JSON object');
select matches(pg_temp.call(', call_outcome', $$, 'agendado'$$),
  '^23514: .*note_call_outcome_check', 'call_outcome is still a closed list');
select is(left(pg_temp.run_as('origenlab_api', format($$ insert into crm.note
    (subject_kind, subject_id, author_operator_id, body, %s)
  values ('opportunity', '99000000-0000-4000-9900-000000003500',
          '99000000-0000-4000-9900-000000003501', 'Nota', %s) $$, c, v)), 5), '23514',
  format('an ordinary note cannot carry %s', c))
  from (values ('call_next_at', 'now()'), ('call_reason', $$'otro'$$), ('qualification', $$'{}'$$)) t(c, v);

-- ── frozen after insert ──────────────────────────────────────────────────────────────────────
-- the version advances, so only the written-once rule can refuse it
select matches(pg_temp.run_as('origenlab_owner', format($$ update crm.note set %s = %s, version = version + 1
  where id = '99000000-0000-4000-9900-000000003520' $$, c, v)), '^P0001: .*is written once',
  format('the guard refuses a changed %s, even for the owner', c))
  from (values ('call_next_at', 'now()'), ('call_reason', $$'sin_presupuesto'$$),
               ('qualification', $$'{"plazo": {"valor": "no", "nota": ""}}'$$)) t(c, v);

-- ── prospect_edit: a phone carries its source ────────────────────────────────────────────────
select is(pg_temp.run_as('origenlab_api', $$ insert into crm.prospect_edit
    (source_record_id, changes, edited_by_operator_id)
  values ('99000000-0000-4000-9900-000000003510',
          '{"phone": "+56900000000", "phone_source_url": "https://ficticio.invalid/contacto"}'::jsonb,
          '99000000-0000-4000-9900-000000003501') $$), 'ok',
  'a phone edit may carry phone_source_url');

-- ── operator_profile: the «prospectar» home ──────────────────────────────────────────────────
select is(pg_temp.run_as('origenlab_owner', $$ update platform.operator_profile set home_filter = 'prospectar'
  where operator_id = '99000000-0000-4000-9900-000000003503' $$), 'ok',
  'home_filter accepts prospectar');

-- ── indexes over prospect findings ───────────────────────────────────────────────────────────
select has_index('evidence', 'source_record', i, format('%s exists', i))
  from unnest(array['source_record_prospect_kind_idx', 'source_record_prospect_is_lab_idx',
                    'source_record_prospect_fit_idx', 'source_record_prospect_segment_idx',
                    'source_record_prospect_has_phone_idx']) i;
select is(
  (select count(*)::int from pg_index x join pg_class c on c.oid = x.indexrelid
    where c.relname like 'source_record_prospect_%_idx'
      and pg_get_expr(x.indpred, x.indrelid) = '(kind = ''prospect_finding''::text)'),
  5, 'the five indexes are partial on kind = prospect_finding');

select * from finish();
rollback;
