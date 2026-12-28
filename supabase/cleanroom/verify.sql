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

select 'migrations.count', count(*)::text from supabase_migrations.schema_migrations
union all select 'migrations.head', coalesce(max(version), '<none>') from supabase_migrations.schema_migrations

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
union all select 'crm.person', count(*)::text from crm.person
union all select 'crm.contact_point', count(*)::text from crm.contact_point
union all select 'crm.contact_point.attached', count(*)::text
  from crm.contact_point where person_id is not null or organization_id is not null
union all select 'crm.domain_event', count(*)::text from crm.domain_event
union all select 'crm.domain_event.with_command_receipt', count(*)::text
  from crm.domain_event where command_receipt_id is not null
union all select 'crm.affiliation', count(*)::text from crm.affiliation
union all select 'crm.organization_domain', count(*)::text from crm.organization_domain
union all select 'crm.opportunity', count(*)::text from crm.opportunity
union all select 'crm.opportunity_organization', count(*)::text from crm.opportunity_organization
union all select 'crm.opportunity_interest', count(*)::text from crm.opportunity_interest
union all select 'crm.opportunity_evidence', count(*)::text from crm.opportunity_evidence
union all select 'crm.quote', count(*)::text from crm.quote
union all select 'crm.task', count(*)::text from crm.task

union all select 'platform.operator', count(*)::text from platform.operator
union all select 'platform.operator.pytest_residue', count(*)::text
  from platform.operator where email_norm like 'pytest-%'
union all select 'platform.command_receipt', count(*)::text from platform.command_receipt

union all select 'comms.mailbox', count(*)::text from comms.mailbox
union all select 'comms.message', count(*)::text from comms.message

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

union all select 'platform.auth_principal', count(*)::text from platform.auth_principal
union all select 'platform.operator_profile', count(*)::text from platform.operator_profile
union all select 'platform.auth_session', count(*)::text from platform.auth_session
union all select 'platform.auth_event', count(*)::text from platform.auth_event

union all select 'catalog.product', count(*)::text from catalog.product
union all select 'catalog.supplier_product', count(*)::text from catalog.supplier_product
union all select 'procurement.notice', count(*)::text from procurement.notice

union all select 'outbound.campaign_content', count(*)::text from outbound.campaign_content
union all select 'outbound.campaign_content_message', count(*)::text from outbound.campaign_content_message
union all select 'crm.note', count(*)::text from crm.note
union all select 'crm.organization_product_line', count(*)::text from crm.organization_product_line

union all select 'catalog.product_image', count(*)::text from catalog.product_image
union all select 'catalog.supplier_terms', count(*)::text from catalog.supplier_terms
union all select 'catalog.fx_rate', count(*)::text from catalog.fx_rate
union all select 'catalog.cost_parameter', count(*)::text from catalog.cost_parameter
union all select 'evidence.document_line', count(*)::text from evidence.document_line
union all select 'evidence.triage_review', count(*)::text from evidence.triage_review
union all select 'crm.opportunity_document', count(*)::text from crm.opportunity_document
union all select 'catalog.product_document', count(*)::text from catalog.product_document
union all select 'evidence.subject_memory', count(*)::text from evidence.subject_memory
union all select 'catalog.product_model_alias', count(*)::text from catalog.product_model_alias
union all select 'crm.bidder_profile', count(*)::text from crm.bidder_profile
union all select 'crm.bidder_document', count(*)::text from crm.bidder_document
union all select 'evidence.bid_preparation', count(*)::text from evidence.bid_preparation
union all select 'platform.model_usage', count(*)::text from platform.model_usage
union all select 'crm.notice_review', count(*)::text from crm.notice_review
union all select 'crm.prospect_review', count(*)::text from crm.prospect_review
union all select 'crm.prospect_edit', count(*)::text from crm.prospect_edit
union all select 'evidence.prospect_search_run', count(*)::text from evidence.prospect_search_run
union all select 'crm.todo', count(*)::text from crm.todo
union all select 'crm.person_name', count(*)::text from crm.person_name
union all select 'crm.invoice', count(*)::text from crm.invoice
union all select 'crm.invoice_payment', count(*)::text from crm.invoice_payment
union all select 'crm.consent', count(*)::text from crm.consent
union all select 'crm.expense', count(*)::text from crm.expense
union all select 'crm.supplier_order', count(*)::text from crm.supplier_order
union all select 'crm.monthly_target', count(*)::text from crm.monthly_target
union all select 'crm.partner_rule', count(*)::text from crm.partner_rule
union all select 'crm.purchase_document', count(*)::text from crm.purchase_document
union all select 'crm.tax_period', count(*)::text from crm.tax_period
union all select 'crm.purchase_allocation', count(*)::text from crm.purchase_allocation
union all select 'crm.tax_giro', count(*)::text from crm.tax_giro
union all select 'crm.partner_transfer', count(*)::text from crm.partner_transfer
union all select 'crm.partner_transfer_allocation', count(*)::text from crm.partner_transfer_allocation
union all select 'crm.finance_document', count(*)::text from crm.finance_document
union all select 'crm.supplier_order_document', count(*)::text from crm.supplier_order_document
union all select 'crm.row_payment', count(*)::text from crm.row_payment
union all select 'crm.invoice_cession', count(*)::text from crm.invoice_cession
union all select 'crm.invoice_cession_payout', count(*)::text from crm.invoice_cession_payout
union all select 'crm.supplier_payee', count(*)::text from crm.supplier_payee
union all select 'crm.bank_balance', count(*)::text from crm.bank_balance
union all select 'crm.tgr_agreement', count(*)::text from crm.tgr_agreement
union all select 'crm.tgr_agreement_instalment', count(*)::text from crm.tgr_agreement_instalment
;

commit;
