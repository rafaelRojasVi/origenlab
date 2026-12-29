-- OrigenLab V2 — what a FRESHLY BUILT clean-room database must contain.
--
-- This is the fresh-rebuild contract: exact counts, true immediately after `build` and only
-- then. The contract for a clean room that has since carried operator decisions is
-- data_bearing.sql, which counts no business row.
--
-- Emits one `key|value` line per probe and nothing else. The expected values live in
-- supabase/cleanroom/expected_counts.json, with a reason attached to each; the comparison is
-- supabase/cleanroom/compare.py and it is exact in both directions, so a probe added here
-- without being declared there fails the verification rather than passing unnoticed.
--
-- Read-only by construction: the whole file runs inside `begin read only`, so `verify` can be
-- run against any database at any time without being able to change it.
\pset pager off
\pset tuples_only on
\pset format unaligned
\pset fieldsep '|'

begin read only;

select 'tables.with_rows', coalesce(string_agg(t, ',' order by t collate "C"), '<none>') from (
  select n.nspname || '.' || c.relname as t
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'r'
     and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
     and (xpath('/row/c/text()', query_to_xml(
           format('select count(*) as c from (select 1 from %I.%I limit 1) s', n.nspname, c.relname),
           false, true, '')))[1]::text::int > 0) w

-- The ledger is exactly the chain on disk (the caller passes the files in supabase/migrations/ as
-- the psql variable `chain_on_disk`): the same two probes data_bearing.sql emits, no typed total.
union all select 'migrations.missing_from_ledger',
       coalesce((select string_agg(v, ',' order by v) from (
                   select unnest(string_to_array(:'chain_on_disk', ',')) as v
                   except select version from supabase_migrations.schema_migrations) m), '<none>')
union all select 'migrations.not_in_supabase_migrations',
       coalesce((select string_agg(v, ',' order by v) from (
                   select version as v from supabase_migrations.schema_migrations
                   except select unnest(string_to_array(:'chain_on_disk', ','))) m), '<none>')

-- Evidence intake. The total is asserted together with each of its parts, never on its own:
-- 24 records could be 24 Gmail messages and no manifest, or 7 fixtures and 17 real ones, and
-- both would be wrong in ways a total cannot see.
union all select 'source_record.total', count(*)::text from evidence.source_record
union all select 'source_record.gmail_message', count(*)::text
  from evidence.source_record where kind = 'gmail_message'
union all select 'source_record.migration_manifest', count(*)::text
  from evidence.source_record where kind = 'migration_manifest'
union all select 'source_record.gmail_message.pending', count(*)::text
  from evidence.source_record where kind = 'gmail_message' and review_status = 'pending'
union all select 'source_record.pytest_residue', count(*)::text
  from evidence.source_record where dedupe_key like 'pytest-%'

union all select 'assertion.total', count(*)::text from evidence.assertion
union all select 'assertion.from_gmail.total', count(*)::text
  from evidence.assertion a join evidence.source_record s on s.id = a.source_record_id
  where s.kind = 'gmail_message'
union all select 'assertion.from_gmail.unresolved', count(*)::text
  from evidence.assertion a join evidence.source_record s on s.id = a.source_record_id
  where s.kind = 'gmail_message' and a.resolution = 'unresolved'
union all select 'assertion.from_gmail.contact_address', count(*)::text
  from evidence.assertion a join evidence.source_record s on s.id = a.source_record_id
  where s.kind = 'gmail_message' and a.kind = 'contact_address'
union all select 'assertion.from_gmail.organization_name', count(*)::text
  from evidence.assertion a join evidence.source_record s on s.id = a.source_record_id
  where s.kind = 'gmail_message' and a.kind = 'organization_name'

union all select 'crm.organization', count(*)::text from crm.organization
union all select 'crm.contact_point', count(*)::text from crm.contact_point
union all select 'crm.contact_point.attached', count(*)::text
  from crm.contact_point where person_id is not null or organization_id is not null
union all select 'crm.domain_event', count(*)::text from crm.domain_event
union all select 'crm.domain_event.with_command_receipt', count(*)::text
  from crm.domain_event where command_receipt_id is not null

union all select 'platform.operator', count(*)::text from platform.operator
union all select 'platform.operator.pytest_residue', count(*)::text
  from platform.operator where email_norm like 'pytest-%'

union all select 'comms.mailbox', count(*)::text from comms.mailbox

union all select 'outbound.campaign', count(*)::text from outbound.campaign
union all select 'outbound.campaign_recipient', count(*)::text from outbound.campaign_recipient
union all select 'outbound.send_attempt', count(*)::text from outbound.send_attempt
union all select 'outbound.contact_control', count(*)::text from outbound.contact_control
union all select 'outbound.send_control', count(*)::text from outbound.send_control
union all select 'outbound.send_control.marketing_enabled', count(*)::text
  from outbound.send_control where marketing_enabled
union all select 'outbound.send_control.transactional_enabled', count(*)::text
  from outbound.send_control where transactional_enabled
union all select 'outbound.campaign_block.active', count(*)::text
  from outbound.campaign_block where lifted_at is null

union all select 'catalog.cost_parameter', count(*)::text from catalog.cost_parameter
;

commit;
