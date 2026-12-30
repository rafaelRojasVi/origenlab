-- Slice 0 — the exact privilege matrix for the runtime roles (docs/ARCHITECTURE.md §3.1, §6.1
-- point 3; docs/MIGRATION.md §5.2 checks 6-8). The expectation rows below are generated from the
-- same matrix as the grants and policies migrations. Catalogue proofs first, then behavioural
-- probes as each runtime role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(50);

grant origenlab_api    to session_user with set true, inherit false;
grant origenlab_worker to session_user with set true, inherit false;

create function pg_temp.run_as(p_role text, p_sql text) returns text
language plpgsql as $$
begin
  execute format('set role %I', p_role);
  execute p_sql;
  reset role;
  return 'ok';
exception when others then
  return sqlstate || ': ' || sqlerrm;
end
$$;

-- (schema, table, role, table-level verbs S/I/U/D, column-level UPDATE columns or null, all verbs)
create temp table expected (
  schema_name text, table_name text, role_name text, table_verbs text, update_columns text[], all_verbs text
);
insert into expected values
('crm', 'organization', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'organization', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'organization_domain', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'organization_domain', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'organization_relationship', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'organization_relationship', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'external_identifier', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'external_identifier', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'person', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'person', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'affiliation', 'origenlab_api', 'SI', array['valid_to', 'confirmation', 'confirmed_by_operator_id', 'note', 'updated_at'], 'SIU'),
    ('crm', 'affiliation', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'contact_point', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'contact_point', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'address', 'origenlab_api', 'SI', array['valid_to', 'superseded_by_address_id', 'confirmation', 'confirmed_by_operator_id', 'note', 'updated_at'], 'SIU'),
    ('crm', 'address', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'opportunity', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'opportunity', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'opportunity_participant', 'origenlab_api', 'SI', array['person_id', 'is_primary', 'valid_to', 'confirmation', 'confirmed_by_operator_id', 'note', 'updated_at'], 'SIU'),
    ('crm', 'opportunity_participant', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'opportunity_organization', 'origenlab_api', 'SI', array['valid_to', 'confirmation', 'confirmed_by_operator_id', 'note', 'updated_at'], 'SIU'),
    ('crm', 'opportunity_organization', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'opportunity_interest', 'origenlab_api', 'SI', array['product_id', 'confirmation', 'confirmed_by_operator_id', 'withdrawn_at', 'withdraw_reason', 'note', 'updated_at'], 'SIU'),
    ('crm', 'opportunity_interest', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'opportunity_evidence', 'origenlab_api', 'SI', array['unlinked_at', 'unlink_reason', 'note'], 'SIU'),
    ('crm', 'opportunity_evidence', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'task', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'task', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'activity', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'activity', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'domain_event', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'domain_event', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'quote', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'quote', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'quote_revision', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'quote_revision', 'origenlab_worker', 'S', null, 'S'),
    -- 20261016100000: the quote editor replaces a draft's lines; the guard trigger keeps DELETE off issued revisions.
    ('crm', 'quote_line', 'origenlab_api', 'SIUD', null, 'SIUD'),
    ('crm', 'quote_line', 'origenlab_worker', 'S', null, 'S'),
    ('comms', 'mailbox', 'origenlab_api', 'S', null, 'S'),
    ('comms', 'mailbox', 'origenlab_worker', 'SIU', null, 'SIU'),
    ('comms', 'message', 'origenlab_api', 'S', null, 'S'),
    ('comms', 'message', 'origenlab_worker', 'SI', array['labels', 'send_attempt_id', 'parse_status', 'parse_error', 'eml_storage_path', 'eml_sha256', 'size_bytes'], 'SIU'),
    ('comms', 'message_participant', 'origenlab_api', 'S', array['resolved_contact_point_id'], 'SU'),
    ('comms', 'message_participant', 'origenlab_worker', 'SI', null, 'SI'),
    ('comms', 'attachment', 'origenlab_api', 'S', null, 'S'),
    ('comms', 'attachment', 'origenlab_worker', 'SI', array['storage_path', 'sha256', 'size_bytes'], 'SIU'),
    ('outbound', 'send_control', 'origenlab_api', 'S', null, 'S'),
    ('outbound', 'send_control', 'origenlab_worker', 'S', null, 'S'),
    ('outbound', 'campaign', 'origenlab_api', 'SIU', null, 'SIU'),
    ('outbound', 'campaign', 'origenlab_worker', 'S', null, 'S'),
    ('outbound', 'campaign_recipient', 'origenlab_api', 'SIU', null, 'SIU'),
    ('outbound', 'campaign_recipient', 'origenlab_worker', 'S', null, 'S'),
    ('outbound', 'send_attempt', 'origenlab_api', 'S', null, 'S'),
    ('outbound', 'send_attempt', 'origenlab_worker', 'S', null, 'S'),
    ('outbound', 'contact_control', 'origenlab_api', 'S', null, 'S'),
    ('outbound', 'contact_control', 'origenlab_worker', 'S', null, 'S'),
    ('outbound', 'campaign_reply', 'origenlab_api', 'SI', array['operator_class', 'classified_by_operator_id', 'classified_at'], 'SIU'),
    ('outbound', 'campaign_reply', 'origenlab_worker', 'SI', null, 'SI'),
    ('outbound', 'campaign_block', 'origenlab_api', 'SI', array['lifted_at', 'lifted_by_operator_id', 'lift_reason', 'version'], 'SIU'),
    ('outbound', 'campaign_block', 'origenlab_worker', 'S', null, 'S'),
    ('evidence', 'source_record', 'origenlab_api', 'S', array['review_status', 'is_quarantined', 'quarantine_reason', 'quarantined_at', 'updated_at'], 'SU'),
    ('evidence', 'source_record', 'origenlab_worker', 'SIU', null, 'SIU'),
    ('evidence', 'assertion', 'origenlab_api', 'S', array['resolution', 'resolved_kind', 'resolved_id', 'resolved_at', 'resolved_by_operator_id', 'ambiguity_note', 'updated_at'], 'SU'),
    ('evidence', 'assertion', 'origenlab_worker', 'SI', null, 'SI'),
    ('catalog', 'product', 'origenlab_api', 'SIU', null, 'SIU'),
    ('catalog', 'product', 'origenlab_worker', 'S', null, 'S'),
    ('catalog', 'supplier_product', 'origenlab_api', 'SI', null, 'SI'),
    ('catalog', 'supplier_product', 'origenlab_worker', 'SI', null, 'SI'),
    -- 20261020100000: the API also inserts the notice of a tender opened by hand and records what it
    -- read from it.
    ('procurement', 'notice', 'origenlab_api', 'SI', array['promoted_opportunity_id', 'updated_at', 'last_seen_at', 'head', 'head_history', 'buyer_name', 'buyer_code', 'title', 'closes_at', 'source_status', 'published_at'], 'SIU'),
    ('procurement', 'notice', 'origenlab_worker', 'SIU', null, 'SIU'),
    -- 20260928192000: the runtime API role reads operators and never writes one.
    ('platform', 'operator', 'origenlab_api', 'S', null, 'S'),
    ('platform', 'operator', 'origenlab_worker', 'S', null, 'S'),
    ('platform', 'command_receipt', 'origenlab_api', 'SIU', null, 'SIU'),
    ('platform', 'command_receipt', 'origenlab_worker', 'S', null, 'S'),
    -- 20260929100000: no throttle column is writable (platform.finish_pin_attempt is the writer),
    -- and operator_profile is readable column by column, never pin_hash (see below).
    ('platform', 'auth_principal', 'origenlab_api', 'S', null, 'S'),
    ('platform', 'auth_principal', 'origenlab_worker', '', null, ''),
    ('platform', 'operator_profile', 'origenlab_api', '', null, 'S'),
    ('platform', 'operator_profile', 'origenlab_worker', '', null, ''),
    ('platform', 'auth_event', 'origenlab_api', 'SI', null, 'SI'),
    ('platform', 'auth_event', 'origenlab_worker', '', null, ''),
    ('platform', 'auth_session', 'origenlab_api', 'SI', array['revoked_at', 'revoked_reason'], 'SIU'),
    ('platform', 'auth_session', 'origenlab_worker', '', null, ''),
    -- 20260930120000: archive guard (owner-only INSERT) — api gets SELECT only; worker the same.
    ('outbound', 'campaign_content', 'origenlab_api', 'S', null, 'S'),
    ('outbound', 'campaign_content', 'origenlab_worker', 'S', null, 'S'),
    ('outbound', 'campaign_content_message', 'origenlab_api', 'S', null, 'S'),
    ('outbound', 'campaign_content_message', 'origenlab_worker', 'S', null, 'S'),
    -- crm.note: api may INSERT and soft-archive (column-level UPDATE); worker reads only.
    ('crm', 'note', 'origenlab_api', 'SI', array['status', 'archived_at', 'archived_by_operator_id', 'archive_reason', 'version', 'subject_id'], 'SIU'),
    ('crm', 'note', 'origenlab_worker', 'S', null, 'S'),
    -- crm.organization_product_line: api may INSERT and close (column-level UPDATE); worker reads.
    ('crm', 'organization_product_line', 'origenlab_api', 'SI', array['valid_to', 'unlinked_by_operator_id', 'note', 'updated_at'], 'SIU'),
    ('crm', 'organization_product_line', 'origenlab_worker', 'S', null, 'S'),
    -- 20261005134832: catalog.product_image — api inserts and edits order, caption and status
    -- (column-level UPDATE; the image itself is never rewritten); the worker holds nothing.
    ('catalog', 'product_image', 'origenlab_api', 'SI', array['sort_order', 'caption_es', 'status', 'version', 'updated_at'], 'SIU'),
    ('catalog', 'product_image', 'origenlab_worker', '', null, ''),
    -- catalog.supplier_terms — api inserts and edits the terms (column-level UPDATE, never the
    -- supplier key or created_at); the worker holds nothing.
    ('catalog', 'supplier_terms', 'origenlab_api', 'SI', array['currency', 'origin_country', 'route', 'incoterm', 'default_discount_pct', 'packing_pct', 'map_enforced', 'default_lead_time_es', 'notes', 'version', 'updated_by_operator_id', 'updated_at'], 'SIU'),
    ('catalog', 'supplier_terms', 'origenlab_worker', '', null, ''),
    -- 20261005140628: catalog.fx_rate and catalog.cost_parameter — append-only history: api reads
    -- and inserts, never updates; the worker holds nothing.
    ('catalog', 'fx_rate', 'origenlab_api', 'SI', null, 'SI'),
    ('catalog', 'fx_rate', 'origenlab_worker', '', null, ''),
    ('catalog', 'cost_parameter', 'origenlab_api', 'SI', null, 'SI'),
    ('catalog', 'cost_parameter', 'origenlab_worker', '', null, ''),
    -- evidence.document_line — api inserts lines and reviews a disputed one (column-level UPDATE of
    -- the money, the optional flag and the review fields; never the line's identity); since
    -- 20261012100000 the worker's quote reader reads and inserts lines, never updates them.
    ('evidence', 'document_line', 'origenlab_api', 'SI', array['qty', 'unit_price', 'line_total', 'optional', 'check_status', 'reviewed_by_operator_id', 'reviewed_at', 'review_note', 'updated_at'], 'SIU'),
    ('evidence', 'document_line', 'origenlab_worker', 'SI', null, 'SI'),
    -- 20261006180200: evidence.triage_review — append-only verdicts: api reads and inserts, never
    -- updates; the worker reads them to evaluate its readings.
    ('evidence', 'triage_review', 'origenlab_api', 'SI', null, 'SI'),
    ('evidence', 'triage_review', 'origenlab_worker', 'S', null, 'S'),
    -- 20261012120000: crm.opportunity_document — a case's attached documents: api reads, inserts
    -- and removes (only the three removal columns); the worker reads.
    ('crm', 'opportunity_document', 'origenlab_api', 'SI', array['removed_at', 'removed_by_operator_id', 'remove_reason'], 'SIU'),
    ('crm', 'opportunity_document', 'origenlab_worker', 'S', null, 'S'),
    -- 20261013120000: catalog.product_document — api reads, records and retires (status only);
    -- since 20261020100000 the worker reads (the spec sheets of a tender bid).
    ('catalog', 'product_document', 'origenlab_api', 'SI', array['status', 'version', 'updated_at'], 'SIU'),
    ('catalog', 'product_document', 'origenlab_worker', 'S', null, 'S'),
    -- 20261015120000: evidence.subject_memory — append-only machine memory per case/org/person:
    -- the worker inserts new versions and reads; the api reads for the /memory endpoint.
    ('evidence', 'subject_memory', 'origenlab_api', 'S', null, 'S'),
    ('evidence', 'subject_memory', 'origenlab_worker', 'SI', null, 'SI'),
    -- 20261016200000: catalog.product_model_alias — api reads, adds and retires (only the two
    -- retirement columns); the worker reads (the mail triage matches models by alias).
    ('catalog', 'product_model_alias', 'origenlab_api', 'SI', array['retired_at', 'retired_by_operator_id'], 'SIU'),
    ('catalog', 'product_model_alias', 'origenlab_worker', 'S', null, 'S'),
    -- 20261020100000: tender bid preparation. crm.bidder_profile is append-only (api saves, worker
    -- reads); crm.bidder_document is retired once (api: the three retirement columns); the API
    -- requests an evidence.bid_preparation and the worker writes its run back; the worker records
    -- platform.model_usage and the API reads it.
    ('crm', 'bidder_profile', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'bidder_profile', 'origenlab_worker', 'S', null, 'S'),
    ('crm', 'bidder_document', 'origenlab_api', 'SI', array['retired_at', 'retired_by_operator_id', 'retire_reason'], 'SIU'),
    ('crm', 'bidder_document', 'origenlab_worker', 'S', null, 'S'),
    ('evidence', 'bid_preparation', 'origenlab_api', 'SI', null, 'SI'),
    ('evidence', 'bid_preparation', 'origenlab_worker', 'S', array['status', 'started_at', 'finished_at', 'failure_code', 'result', 'outputs', 'models', 'updated_at'], 'SU'),
    ('platform', 'model_usage', 'origenlab_api', 'S', null, 'S'),
    ('platform', 'model_usage', 'origenlab_worker', 'SI', null, 'SI'),
    -- 20261020180000: crm.notice_review — the human verdict on a notice; append-only (api inserts,
    -- worker reads). No UPDATE or DELETE grant on either role.
    ('crm', 'notice_review', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'notice_review', 'origenlab_worker', 'S', null, 'S'),
    -- 20261023100000: crm.prospect_review — the human verdict on a prospect finding; append-only
    -- (api inserts, worker reads). No UPDATE or DELETE grant on either role.
    ('crm', 'prospect_review', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'prospect_review', 'origenlab_worker', 'S', null, 'S'),
    -- 20261025100000: crm.prospect_edit — a person's correction to a prospect finding; append-only
    -- (api inserts, worker reads). No UPDATE or DELETE grant on either role.
    ('crm', 'prospect_edit', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'prospect_edit', 'origenlab_worker', 'S', null, 'S'),
    -- 20261026100000: evidence.prospect_search_run — mutable status table; api select/insert,
    -- worker select/insert + column-restricted UPDATE (status, started_at, finished_at, counts,
    -- error, updated_at).
    ('evidence', 'prospect_search_run', 'origenlab_api', 'SI', null, 'SI'),
    ('evidence', 'prospect_search_run', 'origenlab_worker', 'SI',
       array['status', 'started_at', 'finished_at', 'counts', 'error', 'updated_at'], 'SIU'),
    -- 20261028100000: crm.todo — the shared «Pendientes» list; api select/insert/update like
    -- crm.task (a line is never deleted: no DELETE grant), no worker access at all.
    ('crm', 'todo', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'todo', 'origenlab_worker', '', null, ''),
    -- 20261029100000: crm.person_name — api select/insert + column UPDATE (removed_at,
    -- removed_by_operator_id); worker select. No DELETE.
    -- 20261029110000 adds confirmation (the contact page's «Confirmar»).
    ('crm', 'person_name', 'origenlab_api', 'SI', array['confirmation', 'removed_at', 'removed_by_operator_id'], 'SIU'),
    ('crm', 'person_name', 'origenlab_worker', 'S', null, 'S'),
    -- 20261030100000: crm.invoice — «Pagos»; api select/insert/update (an SII document is never
    -- deleted: no DELETE grant), no worker access at all.
    ('crm', 'invoice', 'origenlab_api', 'SIU', null, 'SIU'),
    ('crm', 'invoice', 'origenlab_worker', '', null, ''),
    -- 20261031100000: crm.invoice_payment — «Pagos» abonos; api select/insert + column UPDATE
    -- (removed_at, removed_by_operator_id: a payment is removed once, never deleted), no worker access.
    ('crm', 'invoice_payment', 'origenlab_api', 'SI', array['removed_at', 'removed_by_operator_id'], 'SIU'),
    ('crm', 'invoice_payment', 'origenlab_worker', '', null, ''),
    -- 20261108100000: crm.consent — web quote form consent; api select/insert only (append-only: no
    -- UPDATE, no DELETE), no worker access at all.
    ('crm', 'consent', 'origenlab_api', 'SI', null, 'SI'),
    ('crm', 'consent', 'origenlab_worker', '', null, '');

select is((select count(*)::int from (select 1 from expected group by schema_name, table_name
            having count(*) <> 2 or count(distinct role_name) <> 2) bad), 0,
  'the matrix lists every table it covers once for each runtime role');

-- Table-level grants match the matrix exactly.
select results_eq(
  $$ select schema_name, table_name, role_name,
            (case when has_table_privilege(role_name, format('%I.%I', schema_name, table_name), 'SELECT') then 'S' else '' end)
         || (case when has_table_privilege(role_name, format('%I.%I', schema_name, table_name), 'INSERT') then 'I' else '' end)
         || (case when has_table_privilege(role_name, format('%I.%I', schema_name, table_name), 'UPDATE') then 'U' else '' end)
         || (case when has_table_privilege(role_name, format('%I.%I', schema_name, table_name), 'DELETE') then 'D' else '' end)
       from expected order by 1, 2, 3 $$,
  $$ select schema_name, table_name, role_name, table_verbs from expected order by 1, 2, 3 $$,
  'table-level SELECT/INSERT/UPDATE/DELETE grants equal the matrix for every (table, role)');

-- Nothing beyond the matrix.
select is(
  (select count(*)::int
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('origenlab_api'), ('origenlab_worker')) r(n)
    cross join (values ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(v)
    where c.relkind = 'r'
      and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      -- the one reviewed exception: the API deletes lines of an authored draft (20261016100000)
      and not (r.n = 'origenlab_api' and p.v = 'DELETE' and n.nspname = 'crm' and c.relname = 'quote_line')
      and has_table_privilege(r.n, c.oid, p.v)),
  0, 'no runtime role holds DELETE, TRUNCATE, REFERENCES or TRIGGER on any table, bar the API on crm.quote_line');
select is(
  (select count(*)::int
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('origenlab_api'), ('origenlab_worker')) r(n)
    cross join (values ('USAGE'), ('SELECT'), ('UPDATE')) p(v)
    where c.relkind = 'S'
      and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and has_sequence_privilege(r.n, c.oid, p.v)),
  0, 'no runtime role holds a sequence privilege (identity columns need none)');
select is(
  (select count(*)::int
     from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a
     join pg_roles g on g.oid = a.grantee
    where c.relkind in ('r', 'S')
      and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and g.rolname not in ('origenlab_owner', 'origenlab_api', 'origenlab_worker')),
  0, 'no role other than the owner and the two runtime roles holds any table or sequence privilege');

-- Column-level UPDATE: exactly the listed columns, and never the whole table.
select is(
  (select count(*)::int from expected e
    where e.update_columns is not null
      and not (has_any_column_privilege(e.role_name, format('%I.%I', e.schema_name, e.table_name), 'UPDATE')
               and not has_table_privilege(e.role_name, format('%I.%I', e.schema_name, e.table_name), 'UPDATE'))),
  0, 'column-restricted UPDATE is granted at column level only, never at table level');
select is(
  (select count(*)::int from expected e, unnest(e.update_columns) col
    where not has_column_privilege(e.role_name, format('%I.%I', e.schema_name, e.table_name), col, 'UPDATE')),
  0, 'every listed column is updatable by its role');
select is(
  (select count(*)::int from expected e
     join information_schema.columns c on c.table_schema = e.schema_name and c.table_name = e.table_name
    where e.update_columns is not null
      and not (c.column_name = any (e.update_columns))
      and has_column_privilege(e.role_name, format('%I.%I', e.schema_name, e.table_name), c.column_name::text, 'UPDATE')),
  0, 'no unlisted column is updatable by a column-restricted role');
select is(
  (select count(*)::int from expected e
    where e.update_columns is null and position('U' in e.all_verbs) = 0
      and has_any_column_privilege(e.role_name, format('%I.%I', e.schema_name, e.table_name), 'UPDATE')),
  0, 'roles without UPDATE in the matrix hold no column-level UPDATE either');

-- Column-level SELECT: the stored PIN verifier is the one column the runtime role cannot read.
-- A column REVOKE would not override a table-level SELECT, which is why the table grant is gone.
select is(
  (select count(*)::int from information_schema.columns c
    where c.table_schema = 'platform' and c.table_name = 'operator_profile' and c.column_name <> 'pin_hash'
      and not has_column_privilege('origenlab_api', 'platform.operator_profile', c.column_name::text, 'SELECT')),
  0, 'origenlab_api reads every operator_profile column but pin_hash');
select is(has_column_privilege('origenlab_api', 'platform.operator_profile', 'pin_hash', 'SELECT'), false,
  'origenlab_api cannot read operator_profile.pin_hash, the stored PIN verifier');
select is(
  (select count(*)::int from expected e
    where position('S' in e.all_verbs) > 0 and position('S' in e.table_verbs) = 0
      and (e.schema_name, e.table_name, e.role_name) <> ('platform', 'operator_profile', 'origenlab_api')),
  0, 'operator_profile is the only table a runtime role reads column by column');

-- Function privileges: the CHECK helper for the only role that inserts domain events; nothing else.
select is(has_function_privilege('origenlab_api', 'crm.domain_event_is_valid(text, text, smallint, jsonb)', 'EXECUTE'), true,
  'origenlab_api may execute crm.domain_event_is_valid (evaluated by the CHECK as the inserting role)');
select is(has_function_privilege('origenlab_worker', 'crm.domain_event_is_valid(text, text, smallint, jsonb)', 'EXECUTE'), false,
  'origenlab_worker may not execute crm.domain_event_is_valid (it inserts no domain events)');
select is(has_function_privilege('origenlab_api', 'platform.reject_mutation()', 'EXECUTE'), false,
  'trigger functions carry no EXECUTE for the runtime roles (none is needed for a trigger to fire)');
select is(has_function_privilege('origenlab_api', 'crm.organization_reject_parent_cycle()', 'EXECUTE'), false,
  'the cycle trigger function carries no EXECUTE for origenlab_api');

-- Behavioural probes (checks 6-8). Zero-row statements still exercise the privilege check.
-- api: crm writes allowed; the guarded verbs refused.
select is(left(pg_temp.run_as('origenlab_api', $$insert into crm.organization (kind, name, confirmation) values ('company', 'Probe', 'confirmed')$$), 2), 'ok',
  'api may insert crm.organization (the parent-cycle trigger fires without any EXECUTE grant)');
select is(left(pg_temp.run_as('origenlab_api', $$insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind)
  values ('source_record', gen_random_uuid(), 1, 'source_record.migration_manifest_recorded', 1, '{}', 'migrator')$$), 2), 'ok',
  'api may insert crm.domain_event (identity column needs no sequence privilege; CHECK helper executable)');
select is(left(pg_temp.run_as('origenlab_api', 'update crm.domain_event set seq = 2 where false'), 5), '42501', 'api may not UPDATE crm.domain_event');
select is(left(pg_temp.run_as('origenlab_api', 'delete from crm.domain_event where false'), 5), '42501', 'api may not DELETE crm.domain_event');
select is(left(pg_temp.run_as('origenlab_api', 'delete from crm.task where false'), 5), '42501', 'api may not DELETE crm.task');
select is(left(pg_temp.run_as('origenlab_api', 'update crm.activity set summary = null where false'), 5), '42501', 'api may not UPDATE crm.activity (append-only)');
select is(left(pg_temp.run_as('origenlab_api', $$update crm.address set street_line_1 = 'x' where false$$), 5), '42501', 'api may not edit a structured address field');
select is(left(pg_temp.run_as('origenlab_api', 'update crm.address set valid_to = current_date where false'), 2), 'ok', 'api may close an address (valid_to)');
select is(left(pg_temp.run_as('origenlab_api', 'update crm.affiliation set role_title = ''x'' where false'), 5), '42501', 'api may not edit an affiliation role');
select is(left(pg_temp.run_as('origenlab_api', 'update crm.opportunity_participant set role = ''other'' where false'), 5), '42501', 'api may not change a participant role in place');
select is(left(pg_temp.run_as('origenlab_api', 'update crm.opportunity_participant set person_id = null where false'), 2), 'ok', 'api may link a participant person');
-- api: outbound safety tables read-only; campaign lifecycle writable.
select is(left(pg_temp.run_as('origenlab_api', 'update outbound.send_control set marketing_enabled = true where id = 1'), 5), '42501', 'api may not flip a send flag directly');
select is(left(pg_temp.run_as('origenlab_api', 'insert into outbound.send_attempt (purpose, mailbox_id, address_norm) select ''marketing'', gen_random_uuid(), ''a@example.test'' where false'), 5), '42501', 'api may not write outbound.send_attempt');
select is(left(pg_temp.run_as('origenlab_api', 'insert into outbound.contact_control (scope, value_norm, kind, purpose, reason, source) select ''address'', ''a@example.test'', ''block'', ''all'', ''r'', ''operator_command'' where false'), 5), '42501', 'api may not write outbound.contact_control directly');
select is(left(pg_temp.run_as('origenlab_api', 'insert into outbound.campaign (name, mailbox_id, max_sends, recontact_interval_days) select ''c'', gen_random_uuid(), 1, 1 where false'), 2), 'ok', 'api may write the campaign lifecycle');
select is(left(pg_temp.run_as('origenlab_api', 'update outbound.campaign_reply set proposed_class = ''auto_reply'' where false'), 5), '42501', 'api may not rewrite the classifier''s proposal on outbound.campaign_reply');
select is(left(pg_temp.run_as('origenlab_api', 'update outbound.campaign_reply set operator_class = ''not_a_reply'' where false'), 2), 'ok', 'api may record the operator verdict on outbound.campaign_reply');
-- api: comms and evidence narrow writes.
select is(left(pg_temp.run_as('origenlab_api', 'insert into comms.mailbox (address_norm) select ''m@example.test'' where false'), 5), '42501', 'api may not write comms.mailbox');
select is(left(pg_temp.run_as('origenlab_api', 'update comms.message_participant set resolved_contact_point_id = null where false'), 2), 'ok', 'api may resolve a message participant');
select is(left(pg_temp.run_as('origenlab_api', 'update comms.message_participant set address_norm = ''x'' where false'), 5), '42501', 'api may not rewrite a message participant address');
select is(left(pg_temp.run_as('origenlab_api', 'update evidence.assertion set resolution = ''rejected'' where false'), 2), 'ok', 'api may resolve an assertion');
select is(left(pg_temp.run_as('origenlab_api', 'update evidence.assertion set value_norm = ''x'' where false'), 5), '42501', 'api may not rewrite an assertion value');
-- worker: comms/evidence/procurement/catalog writes allowed; crm, outbound and platform writes refused.
select is(left(pg_temp.run_as('origenlab_worker', 'insert into comms.mailbox (address_norm) select ''m@example.test'' where false'), 2), 'ok', 'worker may write comms.mailbox');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into evidence.source_record (kind, dedupe_key, payload) select ''workbook_import'', ''k'', ''{}''::jsonb where false'), 2), 'ok', 'worker may write evidence.source_record');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into evidence.document_line (source_record_id, line_no, currency, extractor, check_status) select gen_random_uuid(), 1, ''CLP'', ''x'', ''single_source'' where false'), 2), 'ok', 'worker (quote reader) may insert evidence.document_line');
select is(left(pg_temp.run_as('origenlab_worker', 'update evidence.document_line set line_total = 0 where false'), 5), '42501', 'worker may never update a document line: review stays the API''s');
select is(left(pg_temp.run_as('origenlab_worker', 'delete from evidence.document_line where false'), 5), '42501', 'worker may never delete a document line');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into procurement.notice (codigo_externo, head) select ''x'', ''{}''::jsonb where false'), 2), 'ok', 'worker may write procurement.notice');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into crm.organization (kind, name, confirmation) select ''company'', ''w'', ''confirmed'' where false'), 5), '42501', 'worker may not write crm.organization');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind) select ''task'', gen_random_uuid(), 1, ''task.created'', 1, ''{}''::jsonb, ''worker'' where false'), 5), '42501', 'worker may not write crm.domain_event directly');
select is(left(pg_temp.run_as('origenlab_worker', 'update crm.quote_revision set pdf_sha256 = null where false'), 5), '42501', 'worker may not write quote_revision.pdf_sha256 directly (only through crm.record_quote_pdf, Slice 3)');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into outbound.send_attempt (purpose, mailbox_id, address_norm) select ''marketing'', gen_random_uuid(), ''a@example.test'' where false'), 5), '42501', 'worker may not write outbound.send_attempt directly');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into outbound.campaign_reply (campaign_id, campaign_recipient_id, message_id, received_at, proposed_class, proposed_by) select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), now(), ''human_reply'', ''ingest_classifier'' where false'), 2), 'ok', 'worker may propose an outbound.campaign_reply (evidence-shaped: propose, never decide)');
select is(left(pg_temp.run_as('origenlab_worker', 'insert into platform.operator (auth_user_id, email_norm, display_name, role, status) select gen_random_uuid(), ''o@example.test'', ''o'', ''admin'', ''active'' where false'), 5), '42501', 'worker may not write platform.operator');

select * from finish();
rollback;
