-- Slice 0 — runs last: every fixture of the preceding files was rolled back. No probe object, no
-- SECURITY DEFINER function, no extra membership and no extra policy survives.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

select is(
  (select array_agg(n.nspname || '.' || p.proname order by n.nspname || '.' || p.proname)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform') and p.prosecdef),
  '{outbound.add_contact_control,platform.begin_pin_attempt,platform.finish_pin_attempt}', 'no SECURITY DEFINER function remains beyond the closed list built so far (outbound.add_contact_control, platform.begin_pin_attempt, platform.finish_pin_attempt)');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform') and p.proname like '\_\_%'),
  0, 'no probe function remains');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform') and c.relname like '\_\_%'),
  0, 'no probe relation remains');
select is(
  (select count(*)::int from pg_type t join pg_namespace n on n.oid = t.typnamespace
    where n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform') and t.typname like '\_\_%'),
  0, 'no probe type remains');
select is(
  (select count(*)::int from pg_policies
    where schemaname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')),
  -- one policy per (table, role, verb) granted at table or column level: 050 proves the exact set
  (select count(*)::int from (
     select c.oid, r.rolname, a.privilege_type
       from pg_class c join pg_namespace n on n.oid = c.relnamespace,
            lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
      where c.relkind = 'r' and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
        and r.rolname in ('origenlab_api', 'origenlab_worker') and a.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
     union
     select at.attrelid, r.rolname, a.privilege_type
       from pg_attribute at join pg_class c on c.oid = at.attrelid join pg_namespace n on n.oid = c.relnamespace,
            lateral aclexplode(at.attacl) a join pg_roles r on r.oid = a.grantee
      where c.relkind = 'r' and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
        and r.rolname in ('origenlab_api', 'origenlab_worker') and a.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')) g),
  'the policy set is intact: one policy per granted (table, role, verb)');
select is(
  (select count(*)::int from pg_auth_members am
    where am.roleid in ('origenlab_api'::regrole, 'origenlab_worker'::regrole, 'origenlab_migrator'::regrole)
      and (am.set_option or am.inherit_option)),
  0, 'no SET or INHERIT membership in a runtime role or the migrator remains');
select is(
  (select count(*)::int from crm.organization) + (select count(*)::int from outbound.contact_control) + (select count(*)::int from platform.operator),
  0, 'no fixture data remains');

select * from finish();
rollback;
