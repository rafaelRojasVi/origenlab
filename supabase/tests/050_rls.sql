-- Slice 0 — row level security (docs/ARCHITECTURE.md §6.1 points 1, 2, 5). RLS is enabled and
-- not forced on all 36 tables; the policy set is exactly one named role gate per granted
-- (table, role, verb); and RLS is demonstrably live: with its policy removed, a table becomes
-- unreachable for the runtime role — deny-by-default — without any error.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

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
create function pg_temp.query_as(p_role text, p_sql text) returns text
language plpgsql as $$
declare v text;
begin
  execute format('set role %I', p_role);
  execute p_sql into v;
  reset role;
  return v;
exception when others then
  return sqlstate || ': ' || sqlerrm;
end
$$;

create temp table expected_policies (schema_name text, table_name text, role_name text, cmd text);
insert into expected_policies values
    ('crm', 'organization', 'origenlab_api', 'SELECT'),
    ('crm', 'organization', 'origenlab_api', 'INSERT'),
    ('crm', 'organization', 'origenlab_api', 'UPDATE'),
    ('crm', 'organization', 'origenlab_worker', 'SELECT'),
    ('crm', 'organization_domain', 'origenlab_api', 'SELECT'),
    ('crm', 'organization_domain', 'origenlab_api', 'INSERT'),
    ('crm', 'organization_domain', 'origenlab_api', 'UPDATE'),
    ('crm', 'organization_domain', 'origenlab_worker', 'SELECT'),
    ('crm', 'organization_relationship', 'origenlab_api', 'SELECT'),
    ('crm', 'organization_relationship', 'origenlab_api', 'INSERT'),
    ('crm', 'organization_relationship', 'origenlab_api', 'UPDATE'),
    ('crm', 'organization_relationship', 'origenlab_worker', 'SELECT'),
    ('crm', 'external_identifier', 'origenlab_api', 'SELECT'),
    ('crm', 'external_identifier', 'origenlab_api', 'INSERT'),
    ('crm', 'external_identifier', 'origenlab_api', 'UPDATE'),
    ('crm', 'external_identifier', 'origenlab_worker', 'SELECT'),
    ('crm', 'person', 'origenlab_api', 'SELECT'),
    ('crm', 'person', 'origenlab_api', 'INSERT'),
    ('crm', 'person', 'origenlab_api', 'UPDATE'),
    ('crm', 'person', 'origenlab_worker', 'SELECT'),
    ('crm', 'affiliation', 'origenlab_api', 'SELECT'),
    ('crm', 'affiliation', 'origenlab_api', 'INSERT'),
    ('crm', 'affiliation', 'origenlab_api', 'UPDATE'),
    ('crm', 'affiliation', 'origenlab_worker', 'SELECT'),
    ('crm', 'contact_point', 'origenlab_api', 'SELECT'),
    ('crm', 'contact_point', 'origenlab_api', 'INSERT'),
    ('crm', 'contact_point', 'origenlab_api', 'UPDATE'),
    ('crm', 'contact_point', 'origenlab_worker', 'SELECT'),
    ('crm', 'address', 'origenlab_api', 'SELECT'),
    ('crm', 'address', 'origenlab_api', 'INSERT'),
    ('crm', 'address', 'origenlab_api', 'UPDATE'),
    ('crm', 'address', 'origenlab_worker', 'SELECT'),
    ('crm', 'opportunity', 'origenlab_api', 'SELECT'),
    ('crm', 'opportunity', 'origenlab_api', 'INSERT'),
    ('crm', 'opportunity', 'origenlab_api', 'UPDATE'),
    ('crm', 'opportunity', 'origenlab_worker', 'SELECT'),
    ('crm', 'opportunity_participant', 'origenlab_api', 'SELECT'),
    ('crm', 'opportunity_participant', 'origenlab_api', 'INSERT'),
    ('crm', 'opportunity_participant', 'origenlab_api', 'UPDATE'),
    ('crm', 'opportunity_participant', 'origenlab_worker', 'SELECT'),
    ('crm', 'opportunity_organization', 'origenlab_api', 'SELECT'),
    ('crm', 'opportunity_organization', 'origenlab_api', 'INSERT'),
    ('crm', 'opportunity_organization', 'origenlab_api', 'UPDATE'),
    ('crm', 'opportunity_organization', 'origenlab_worker', 'SELECT'),
    ('crm', 'opportunity_interest', 'origenlab_api', 'SELECT'),
    ('crm', 'opportunity_interest', 'origenlab_api', 'INSERT'),
    ('crm', 'opportunity_interest', 'origenlab_api', 'UPDATE'),
    ('crm', 'opportunity_interest', 'origenlab_worker', 'SELECT'),
    ('crm', 'opportunity_evidence', 'origenlab_api', 'SELECT'),
    ('crm', 'opportunity_evidence', 'origenlab_api', 'INSERT'),
    ('crm', 'opportunity_evidence', 'origenlab_api', 'UPDATE'),
    ('crm', 'opportunity_evidence', 'origenlab_worker', 'SELECT'),
    ('crm', 'task', 'origenlab_api', 'SELECT'),
    ('crm', 'task', 'origenlab_api', 'INSERT'),
    ('crm', 'task', 'origenlab_api', 'UPDATE'),
    ('crm', 'task', 'origenlab_worker', 'SELECT'),
    ('crm', 'activity', 'origenlab_api', 'SELECT'),
    ('crm', 'activity', 'origenlab_api', 'INSERT'),
    ('crm', 'activity', 'origenlab_worker', 'SELECT'),
    ('crm', 'domain_event', 'origenlab_api', 'SELECT'),
    ('crm', 'domain_event', 'origenlab_api', 'INSERT'),
    ('crm', 'domain_event', 'origenlab_worker', 'SELECT'),
    ('crm', 'quote', 'origenlab_api', 'SELECT'),
    ('crm', 'quote', 'origenlab_api', 'INSERT'),
    ('crm', 'quote', 'origenlab_api', 'UPDATE'),
    ('crm', 'quote', 'origenlab_worker', 'SELECT'),
    ('crm', 'quote_revision', 'origenlab_api', 'SELECT'),
    ('crm', 'quote_revision', 'origenlab_api', 'INSERT'),
    ('crm', 'quote_revision', 'origenlab_api', 'UPDATE'),
    ('crm', 'quote_revision', 'origenlab_worker', 'SELECT'),
    ('crm', 'quote_line', 'origenlab_api', 'SELECT'),
    ('crm', 'quote_line', 'origenlab_api', 'INSERT'),
    ('crm', 'quote_line', 'origenlab_api', 'UPDATE'),
    ('crm', 'quote_line', 'origenlab_api', 'DELETE'),  -- 20261016100000: a draft's lines are replaced
    ('crm', 'quote_line', 'origenlab_worker', 'SELECT'),
    ('comms', 'mailbox', 'origenlab_api', 'SELECT'),
    ('comms', 'mailbox', 'origenlab_worker', 'SELECT'),
    ('comms', 'mailbox', 'origenlab_worker', 'INSERT'),
    ('comms', 'mailbox', 'origenlab_worker', 'UPDATE'),
    ('comms', 'message', 'origenlab_api', 'SELECT'),
    ('comms', 'message', 'origenlab_worker', 'SELECT'),
    ('comms', 'message', 'origenlab_worker', 'INSERT'),
    ('comms', 'message', 'origenlab_worker', 'UPDATE'),
    ('comms', 'message_participant', 'origenlab_api', 'SELECT'),
    ('comms', 'message_participant', 'origenlab_api', 'UPDATE'),
    ('comms', 'message_participant', 'origenlab_worker', 'SELECT'),
    ('comms', 'message_participant', 'origenlab_worker', 'INSERT'),
    ('comms', 'attachment', 'origenlab_api', 'SELECT'),
    ('comms', 'attachment', 'origenlab_worker', 'SELECT'),
    ('comms', 'attachment', 'origenlab_worker', 'INSERT'),
    ('comms', 'attachment', 'origenlab_worker', 'UPDATE'),
    ('outbound', 'send_control', 'origenlab_api', 'SELECT'),
    ('outbound', 'send_control', 'origenlab_worker', 'SELECT'),
    ('outbound', 'campaign', 'origenlab_api', 'SELECT'),
    ('outbound', 'campaign', 'origenlab_api', 'INSERT'),
    ('outbound', 'campaign', 'origenlab_api', 'UPDATE'),
    ('outbound', 'campaign', 'origenlab_worker', 'SELECT'),
    ('outbound', 'campaign_recipient', 'origenlab_api', 'SELECT'),
    ('outbound', 'campaign_recipient', 'origenlab_api', 'INSERT'),
    ('outbound', 'campaign_recipient', 'origenlab_api', 'UPDATE'),
    ('outbound', 'campaign_recipient', 'origenlab_worker', 'SELECT'),
    ('outbound', 'send_attempt', 'origenlab_api', 'SELECT'),
    ('outbound', 'send_attempt', 'origenlab_worker', 'SELECT'),
    ('outbound', 'contact_control', 'origenlab_api', 'SELECT'),
    ('outbound', 'contact_control', 'origenlab_worker', 'SELECT'),
    ('outbound', 'campaign_reply', 'origenlab_api', 'SELECT'),
    ('outbound', 'campaign_reply', 'origenlab_api', 'INSERT'),
    ('outbound', 'campaign_reply', 'origenlab_api', 'UPDATE'),
    ('outbound', 'campaign_reply', 'origenlab_worker', 'SELECT'),
    ('outbound', 'campaign_reply', 'origenlab_worker', 'INSERT'),
    ('outbound', 'campaign_block', 'origenlab_api', 'SELECT'),
    ('outbound', 'campaign_block', 'origenlab_api', 'INSERT'),
    ('outbound', 'campaign_block', 'origenlab_api', 'UPDATE'),
    ('outbound', 'campaign_block', 'origenlab_worker', 'SELECT'),
    ('evidence', 'source_record', 'origenlab_api', 'SELECT'),
    ('evidence', 'source_record', 'origenlab_api', 'UPDATE'),
    ('evidence', 'source_record', 'origenlab_worker', 'SELECT'),
    ('evidence', 'source_record', 'origenlab_worker', 'INSERT'),
    ('evidence', 'source_record', 'origenlab_worker', 'UPDATE'),
    ('evidence', 'assertion', 'origenlab_api', 'SELECT'),
    ('evidence', 'assertion', 'origenlab_api', 'UPDATE'),
    ('evidence', 'assertion', 'origenlab_worker', 'SELECT'),
    ('evidence', 'assertion', 'origenlab_worker', 'INSERT'),
    ('catalog', 'product', 'origenlab_api', 'SELECT'),
    ('catalog', 'product', 'origenlab_api', 'INSERT'),
    ('catalog', 'product', 'origenlab_api', 'UPDATE'),
    ('catalog', 'product', 'origenlab_worker', 'SELECT'),
    ('catalog', 'supplier_product', 'origenlab_api', 'SELECT'),
    ('catalog', 'supplier_product', 'origenlab_api', 'INSERT'),
    ('catalog', 'supplier_product', 'origenlab_worker', 'SELECT'),
    ('catalog', 'supplier_product', 'origenlab_worker', 'INSERT'),
    ('procurement', 'notice', 'origenlab_api', 'SELECT'),
    ('procurement', 'notice', 'origenlab_api', 'UPDATE'),
    ('procurement', 'notice', 'origenlab_worker', 'SELECT'),
    ('procurement', 'notice', 'origenlab_worker', 'INSERT'),
    ('procurement', 'notice', 'origenlab_worker', 'UPDATE'),
    ('platform', 'operator', 'origenlab_api', 'SELECT'),
    ('platform', 'operator', 'origenlab_worker', 'SELECT'),
    ('platform', 'command_receipt', 'origenlab_api', 'SELECT'),
    ('platform', 'command_receipt', 'origenlab_api', 'INSERT'),
    ('platform', 'command_receipt', 'origenlab_api', 'UPDATE'),
    ('platform', 'command_receipt', 'origenlab_worker', 'SELECT'),
    -- Shared Workspace sign-in (#38–#40): the API reads (operator_profile column by column, never
    -- pin_hash) and appends the non-PIN audit events; the throttle and the PIN outcome events are
    -- written only by platform.finish_pin_attempt (20260929100000), so it holds no UPDATE policy.
    -- The worker has no policy on any of them.
    ('platform', 'auth_principal', 'origenlab_api', 'SELECT'),
    ('platform', 'operator_profile', 'origenlab_api', 'SELECT'),
    ('platform', 'auth_event', 'origenlab_api', 'SELECT'),
    ('platform', 'auth_event', 'origenlab_api', 'INSERT'),
    -- Revocable profile sessions (#41): read, insert a live row, revoke (column grant); no delete.
    ('platform', 'auth_session', 'origenlab_api', 'SELECT'),
    ('platform', 'auth_session', 'origenlab_api', 'INSERT'),
    ('platform', 'auth_session', 'origenlab_api', 'UPDATE'),
    -- 20260930120000: campaign-content archive — owner-only INSERT; api and worker read.
    ('outbound', 'campaign_content', 'origenlab_api', 'SELECT'),
    ('outbound', 'campaign_content', 'origenlab_worker', 'SELECT'),
    ('outbound', 'campaign_content_message', 'origenlab_api', 'SELECT'),
    ('outbound', 'campaign_content_message', 'origenlab_worker', 'SELECT'),
    -- crm.note: api inserts, archives (UPDATE), and reads; worker reads.
    ('crm', 'note', 'origenlab_api', 'SELECT'),
    ('crm', 'note', 'origenlab_api', 'INSERT'),
    ('crm', 'note', 'origenlab_api', 'UPDATE'),
    ('crm', 'note', 'origenlab_worker', 'SELECT'),
    -- crm.organization_product_line: api inserts, closes (UPDATE), and reads; worker reads.
    ('crm', 'organization_product_line', 'origenlab_api', 'SELECT'),
    ('crm', 'organization_product_line', 'origenlab_api', 'INSERT'),
    ('crm', 'organization_product_line', 'origenlab_api', 'UPDATE'),
    ('crm', 'organization_product_line', 'origenlab_worker', 'SELECT'),
    -- 20261005134832: catalog.product_image and catalog.supplier_terms — api reads, inserts and
    -- edits (column-level UPDATE); the worker has no policy on either.
    ('catalog', 'product_image', 'origenlab_api', 'SELECT'),
    ('catalog', 'product_image', 'origenlab_api', 'INSERT'),
    ('catalog', 'product_image', 'origenlab_api', 'UPDATE'),
    ('catalog', 'supplier_terms', 'origenlab_api', 'SELECT'),
    ('catalog', 'supplier_terms', 'origenlab_api', 'INSERT'),
    ('catalog', 'supplier_terms', 'origenlab_api', 'UPDATE'),
    -- 20261005140628: catalog.fx_rate and catalog.cost_parameter are append-only — api reads and
    -- inserts; evidence.document_line — api reads, inserts and reviews (column-level UPDATE). The
    -- worker has no policy on the first two; since 20261012100000 it reads and inserts lines.
    ('catalog', 'fx_rate', 'origenlab_api', 'SELECT'),
    ('catalog', 'fx_rate', 'origenlab_api', 'INSERT'),
    ('catalog', 'cost_parameter', 'origenlab_api', 'SELECT'),
    ('catalog', 'cost_parameter', 'origenlab_api', 'INSERT'),
    ('evidence', 'document_line', 'origenlab_api', 'SELECT'),
    ('evidence', 'document_line', 'origenlab_api', 'INSERT'),
    ('evidence', 'document_line', 'origenlab_api', 'UPDATE'),
    ('evidence', 'document_line', 'origenlab_worker', 'SELECT'),
    ('evidence', 'document_line', 'origenlab_worker', 'INSERT'),
    ('evidence', 'triage_review', 'origenlab_api', 'SELECT'),
    ('evidence', 'triage_review', 'origenlab_api', 'INSERT'),
    ('evidence', 'triage_review', 'origenlab_worker', 'SELECT'),
    ('crm', 'opportunity_document', 'origenlab_api', 'SELECT'),
    ('crm', 'opportunity_document', 'origenlab_api', 'INSERT'),
    ('crm', 'opportunity_document', 'origenlab_api', 'UPDATE'),
    ('crm', 'opportunity_document', 'origenlab_worker', 'SELECT'),
    -- 20261013120000: catalog.product_document — api reads, records and retires.
    ('catalog', 'product_document', 'origenlab_api', 'SELECT'),
    ('catalog', 'product_document', 'origenlab_api', 'INSERT'),
    ('catalog', 'product_document', 'origenlab_api', 'UPDATE'),
    -- 20261015120000: evidence.subject_memory — append-only machine memory.
    ('evidence', 'subject_memory', 'origenlab_api',    'SELECT'),
    ('evidence', 'subject_memory', 'origenlab_worker', 'SELECT'),
    ('evidence', 'subject_memory', 'origenlab_worker', 'INSERT'),
    -- 20261016200000: catalog.product_model_alias — api reads, adds and retires; the worker reads.
    ('catalog', 'product_model_alias', 'origenlab_api', 'SELECT'),
    ('catalog', 'product_model_alias', 'origenlab_api', 'INSERT'),
    ('catalog', 'product_model_alias', 'origenlab_api', 'UPDATE'),
    ('catalog', 'product_model_alias', 'origenlab_worker', 'SELECT'),
    -- 20261020100000: tender bid preparation, the API's notice insert and the worker's read of
    -- product data sheets.
    ('crm', 'bidder_profile', 'origenlab_api', 'SELECT'),
    ('crm', 'bidder_profile', 'origenlab_api', 'INSERT'),
    ('crm', 'bidder_profile', 'origenlab_worker', 'SELECT'),
    ('crm', 'bidder_document', 'origenlab_api', 'SELECT'),
    ('crm', 'bidder_document', 'origenlab_api', 'INSERT'),
    ('crm', 'bidder_document', 'origenlab_api', 'UPDATE'),
    ('crm', 'bidder_document', 'origenlab_worker', 'SELECT'),
    ('evidence', 'bid_preparation', 'origenlab_api', 'SELECT'),
    ('evidence', 'bid_preparation', 'origenlab_api', 'INSERT'),
    ('evidence', 'bid_preparation', 'origenlab_worker', 'SELECT'),
    ('evidence', 'bid_preparation', 'origenlab_worker', 'UPDATE'),
    ('platform', 'model_usage', 'origenlab_api', 'SELECT'),
    ('platform', 'model_usage', 'origenlab_worker', 'SELECT'),
    ('platform', 'model_usage', 'origenlab_worker', 'INSERT'),
    ('procurement', 'notice', 'origenlab_api', 'INSERT'),
    ('catalog', 'product_document', 'origenlab_worker', 'SELECT'),
    -- 20261020180000: crm.notice_review — append-only human verdict; api select/insert, worker select.
    ('crm', 'notice_review', 'origenlab_api', 'SELECT'),
    ('crm', 'notice_review', 'origenlab_api', 'INSERT'),
    ('crm', 'notice_review', 'origenlab_worker', 'SELECT'),
    -- 20261023100000: crm.prospect_review — append-only human verdict; api select/insert, worker select.
    ('crm', 'prospect_review', 'origenlab_api', 'SELECT'),
    ('crm', 'prospect_review', 'origenlab_api', 'INSERT'),
    ('crm', 'prospect_review', 'origenlab_worker', 'SELECT'),
    -- 20261025100000: crm.prospect_edit — append-only correction; api select/insert, worker select.
    ('crm', 'prospect_edit', 'origenlab_api', 'SELECT'),
    ('crm', 'prospect_edit', 'origenlab_api', 'INSERT'),
    ('crm', 'prospect_edit', 'origenlab_worker', 'SELECT'),
    -- 20261026100000: evidence.prospect_search_run — api select/insert, worker
    -- select/insert/update (mutable status table, not append-only).
    ('evidence', 'prospect_search_run', 'origenlab_api', 'SELECT'),
    ('evidence', 'prospect_search_run', 'origenlab_api', 'INSERT'),
    ('evidence', 'prospect_search_run', 'origenlab_worker', 'SELECT'),
    ('evidence', 'prospect_search_run', 'origenlab_worker', 'INSERT'),
    ('evidence', 'prospect_search_run', 'origenlab_worker', 'UPDATE'),
    -- 20261028100000: crm.todo — api select/insert/update, no worker policy.
    ('crm', 'todo', 'origenlab_api', 'SELECT'),
    ('crm', 'todo', 'origenlab_api', 'INSERT'),
    ('crm', 'todo', 'origenlab_api', 'UPDATE'),
    -- 20261029100000: crm.person_name — api select/insert/update, worker select.
    ('crm', 'person_name', 'origenlab_api', 'SELECT'),
    ('crm', 'person_name', 'origenlab_api', 'INSERT'),
    ('crm', 'person_name', 'origenlab_api', 'UPDATE'),
    ('crm', 'person_name', 'origenlab_worker', 'SELECT'),
    -- 20261030100000: crm.invoice — api select/insert/update, no worker policy.
    ('crm', 'invoice', 'origenlab_api', 'SELECT'),
    ('crm', 'invoice', 'origenlab_api', 'INSERT'),
    ('crm', 'invoice', 'origenlab_api', 'UPDATE'),
    -- 20261031100000: crm.invoice_payment — api select/insert/update, no worker policy.
    ('crm', 'invoice_payment', 'origenlab_api', 'SELECT'),
    ('crm', 'invoice_payment', 'origenlab_api', 'INSERT'),
    ('crm', 'invoice_payment', 'origenlab_api', 'UPDATE'),
    -- 20261108100000: crm.consent — api select/insert, no worker policy.
    ('crm', 'consent', 'origenlab_api', 'SELECT'),
    ('crm', 'consent', 'origenlab_api', 'INSERT'),
    -- 20261112100000: crm.expense — api select/insert/update, no worker policy.
    ('crm', 'expense', 'origenlab_api', 'SELECT'),
    ('crm', 'expense', 'origenlab_api', 'INSERT'),
    ('crm', 'expense', 'origenlab_api', 'UPDATE'),
    -- 20261112100000: crm.supplier_order — api select/insert/update, no worker policy.
    ('crm', 'supplier_order', 'origenlab_api', 'SELECT'),
    ('crm', 'supplier_order', 'origenlab_api', 'INSERT'),
    ('crm', 'supplier_order', 'origenlab_api', 'UPDATE'),
    -- 20261112100000: crm.monthly_target — api select/insert/update, no worker policy.
    ('crm', 'monthly_target', 'origenlab_api', 'SELECT'),
    ('crm', 'monthly_target', 'origenlab_api', 'INSERT'),
    ('crm', 'monthly_target', 'origenlab_api', 'UPDATE'),
    -- 20261112100000: crm.partner_rule — api select/insert only (append-only), no worker policy.
    ('crm', 'partner_rule', 'origenlab_api', 'SELECT'),
    ('crm', 'partner_rule', 'origenlab_api', 'INSERT'),
    -- 20261205100000: crm.purchase_document — api select/insert only, no worker policy.
    ('crm', 'purchase_document', 'origenlab_api', 'SELECT'),
    ('crm', 'purchase_document', 'origenlab_api', 'INSERT'),
    -- 20261209100000: crm.purchase_document — api update of classification / expense_id (reclassify-purchase).
    ('crm', 'purchase_document', 'origenlab_api', 'UPDATE'),
    -- 20261205100000: crm.tax_period — api select/insert/update, no worker policy.
    ('crm', 'tax_period', 'origenlab_api', 'SELECT'),
    ('crm', 'tax_period', 'origenlab_api', 'INSERT'),
    ('crm', 'tax_period', 'origenlab_api', 'UPDATE'),
    -- 20261206100000: crm.purchase_allocation — api select/insert/update (removal columns), no worker policy.
    ('crm', 'purchase_allocation', 'origenlab_api', 'SELECT'),
    ('crm', 'purchase_allocation', 'origenlab_api', 'INSERT'),
    ('crm', 'purchase_allocation', 'origenlab_api', 'UPDATE'),
    -- 20261208100000: crm.tax_giro — api select/insert/update, no worker policy.
    ('crm', 'tax_giro', 'origenlab_api', 'SELECT'),
    ('crm', 'tax_giro', 'origenlab_api', 'INSERT'),
    ('crm', 'tax_giro', 'origenlab_api', 'UPDATE'),
    -- 20261215100000: crm.partner_transfer, crm.partner_transfer_allocation, crm.finance_document — api select/insert/update, no worker policy.
    ('crm', 'partner_transfer', 'origenlab_api', 'SELECT'),
    ('crm', 'partner_transfer', 'origenlab_api', 'INSERT'),
    ('crm', 'partner_transfer', 'origenlab_api', 'UPDATE'),
    ('crm', 'partner_transfer_allocation', 'origenlab_api', 'SELECT'),
    ('crm', 'partner_transfer_allocation', 'origenlab_api', 'INSERT'),
    ('crm', 'partner_transfer_allocation', 'origenlab_api', 'UPDATE'),
    ('crm', 'finance_document', 'origenlab_api', 'SELECT'),
    ('crm', 'finance_document', 'origenlab_api', 'INSERT'),
    ('crm', 'finance_document', 'origenlab_api', 'UPDATE'),
    -- 20261215100000: crm.supplier_order_document — api select/insert/update, no worker policy.
    ('crm', 'supplier_order_document', 'origenlab_api', 'SELECT'),
    ('crm', 'supplier_order_document', 'origenlab_api', 'INSERT'),
    ('crm', 'supplier_order_document', 'origenlab_api', 'UPDATE'),
    -- 20261215140000: crm.row_payment — api select/insert/update, no worker policy.
    ('crm', 'row_payment', 'origenlab_api', 'SELECT'),
    ('crm', 'row_payment', 'origenlab_api', 'INSERT'),
    ('crm', 'row_payment', 'origenlab_api', 'UPDATE'),
    -- 20261215150000: crm.invoice_cession, crm.invoice_cession_payout — api select/insert/update, no worker policy.
    ('crm', 'invoice_cession', 'origenlab_api', 'SELECT'),
    ('crm', 'invoice_cession', 'origenlab_api', 'INSERT'),
    ('crm', 'invoice_cession', 'origenlab_api', 'UPDATE'),
    ('crm', 'invoice_cession_payout', 'origenlab_api', 'SELECT'),
    ('crm', 'invoice_cession_payout', 'origenlab_api', 'INSERT'),
    ('crm', 'invoice_cession_payout', 'origenlab_api', 'UPDATE'),
    -- 20261216100000: crm.supplier_payee — api select/insert/update, no worker policy.
    ('crm', 'supplier_payee', 'origenlab_api', 'SELECT'),
    ('crm', 'supplier_payee', 'origenlab_api', 'INSERT'),
    ('crm', 'supplier_payee', 'origenlab_api', 'UPDATE'),
    -- 20261228100000: crm.bank_balance, crm.tgr_agreement, crm.tgr_agreement_instalment — api select/insert/update, no worker policy.
    ('crm', 'bank_balance', 'origenlab_api', 'SELECT'),
    ('crm', 'bank_balance', 'origenlab_api', 'INSERT'),
    ('crm', 'bank_balance', 'origenlab_api', 'UPDATE'),
    ('crm', 'tgr_agreement', 'origenlab_api', 'SELECT'),
    ('crm', 'tgr_agreement', 'origenlab_api', 'INSERT'),
    ('crm', 'tgr_agreement', 'origenlab_api', 'UPDATE'),
    ('crm', 'tgr_agreement_instalment', 'origenlab_api', 'SELECT'),
    ('crm', 'tgr_agreement_instalment', 'origenlab_api', 'INSERT'),
    ('crm', 'tgr_agreement_instalment', 'origenlab_api', 'UPDATE');

select is((select count(*)::int from expected_policies), 294, 'the matrix implies 294 policies');

-- Posture.
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and not c.relrowsecurity),
  0, 'RLS is enabled on every application table');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and c.relforcerowsecurity),
  0, 'RLS is not forced: origenlab_owner crosses it by ownership, the only application-owned exemption');

-- Exactly one named policy per granted (table, role, verb); nothing for any other role.
select set_eq(
  $$ select schemaname::text collate "default", tablename::text collate "default", unnest(roles)::text collate "default", cmd::text collate "default" from pg_policies
      where schemaname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform') $$,
  $$ select schema_name, table_name, role_name, cmd from expected_policies $$,
  'the policy set is exactly one policy per granted (table, role, verb) and nothing else');
select is(
  (select count(*)::int from pg_policies p
    where schemaname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and p.policyname <> p.roles[1] || '_' || lower(p.cmd)),
  0, 'every policy is named <role>_<verb>');
select is(
  (select count(*)::int from pg_policies p
    where schemaname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and (p.permissive <> 'PERMISSIVE' or array_length(p.roles, 1) <> 1)),
  0, 'every policy is permissive and names exactly one role');
select is(
  (select count(*)::int from pg_policies p
    where schemaname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and ((p.cmd in ('SELECT', 'UPDATE', 'DELETE') and p.qual is distinct from 'true')
        or (p.cmd in ('INSERT', 'UPDATE') and p.with_check is distinct from 'true'))),
  0, 'every policy is a pure role gate: USING (true) / WITH CHECK (true)');
select is(
  (select count(*)::int from pg_policies p
    where schemaname in ('crm', 'comms', 'outbound', 'evidence', 'catalog', 'procurement', 'platform')
      and not (p.roles <@ array['origenlab_api', 'origenlab_worker']::name[])),
  0, 'no policy names PUBLIC, anon, authenticated, service_role or any other role');

-- RLS is live. Seed one organization as the owner, then remove the api SELECT policy (fixture,
-- rolled back) and show the table goes dark for api without an error.
select is(left(pg_temp.run_as('origenlab_owner', $$insert into crm.organization (id, kind, name, confirmation)
  values ('00000000-0000-4000-8000-00000000c001', 'company', 'RLS probe', 'confirmed')$$), 2), 'ok', 'fixture: one organization row');
select is(pg_temp.query_as('origenlab_api', 'select count(*)::text from crm.organization'), '1', 'api sees the row through origenlab_api_select');
select is(left(pg_temp.run_as('origenlab_owner', 'drop policy origenlab_api_select on crm.organization'), 2), 'ok', 'fixture: remove the api SELECT policy (rolled back)');
select is(pg_temp.query_as('origenlab_api', 'select count(*)::text from crm.organization'), '0', 'without a policy the table is unreachable for api: deny-by-default, no error');
select is(pg_temp.query_as('origenlab_worker', 'select count(*)::text from crm.organization'), '1', 'the worker policy is unaffected');

-- A table added later is deny-by-default until a policy is added deliberately.
select is(left(pg_temp.run_as('origenlab_owner', $$
  create table crm.__future_rls (id int primary key);
  alter table crm.__future_rls enable row level security;
  grant select on crm.__future_rls to origenlab_api;
  insert into crm.__future_rls values (1);
$$), 2), 'ok', 'fixture: a future table with RLS enabled, SELECT granted, one row, no policy');
select is(pg_temp.query_as('origenlab_api', 'select count(*)::text from crm.__future_rls'), '0', 'a granted table with no policy yields no rows to the runtime role');

select * from finish();
rollback;
