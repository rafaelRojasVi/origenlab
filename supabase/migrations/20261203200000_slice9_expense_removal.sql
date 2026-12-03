-- Slice 9 — a Gastos expense can be removed (owner request 2026-12-03).
--
-- Two supplier invoices imported from the SII purchase register are goods for resale, not operating
-- expenses, and the page had no way to take them out. An expense is never physically deleted: it is
-- removed — who, when, why — and every Finanzas read leaves it out. The SII importer still counts a
-- removed row's external_ref as on record, so uploading the file again does not bring it back.
--
--   * crm.expense.removed_at, removed_by_operator_id, remove_reason: all null or all set.
--   * crm.domain_event: the event type 'expense.removed'. Full list as left by
--     20261122100000_slice9_audit_fixes.sql, plus the new value.
--   No table, policy or grant changes: origenlab_api already holds update on the table.

set role origenlab_owner;

alter table crm.expense
  add column removed_at timestamptz,
  add column removed_by_operator_id uuid references platform.operator(id),
  add column remove_reason text,
  add constraint expense_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null
        and remove_reason is not null and btrim(remove_reason) <> '')
  );
comment on column crm.expense.removed_at is
  'When an operator removed the expense (it no longer counts anywhere); null while it stands. Never deleted.';
create index expense_removed_by_idx on crm.expense (removed_by_operator_id) where removed_by_operator_id is not null;

alter table crm.domain_event drop constraint domain_event_type_check;
alter table crm.domain_event add constraint domain_event_type_check check (event_type in (
  'organization.created', 'organization.confirmed', 'organization.merged', 'organization.updated',
  'organization.archived', 'organization.restored', 'organization.identifier_added',
  'organization.identifier_removed', 'organization.domain_added', 'organization.domain_removed',
  'organization.domain_restored', 'organization.product_line_linked',
  'organization.product_line_unlinked', 'person.created', 'person.confirmed', 'person.merged',
  'person.updated', 'person.archived', 'person.restored', 'affiliation.opened',
  'affiliation.closed', 'address.added', 'address.superseded', 'contact_point.created',
  'contact_point.confirmed', 'contact_point.updated', 'contact_point.deactivated',
  'relationship.changed', 'opportunity.created', 'opportunity.staged',
  'opportunity.organization_set', 'opportunity.closed', 'opportunity.stage_corrected',
  'participant.added', 'participant.linked', 'participant.primary_changed', 'participant.ended',
  'case_organization.added', 'case_organization.role_confirmed', 'case_organization.ended',
  'case_interest.added', 'case_evidence.linked', 'case_evidence.unlinked', 'task.created',
  'task.completed', 'task.cancelled', 'activity.linked', 'quote.created',
  'quote_revision.transitioned', 'quote_revision.superseded', 'quote_revision.historical_recorded',
  'campaign.transitioned', 'campaign.approved', 'campaign.override_granted',
  'campaign.dry_run_recorded', 'campaign.draft_created', 'campaign.draft_content_saved',
  'campaign.audience_frozen', 'campaign.planning_set', 'campaign.planning_cleared',
  'campaign_block.placed', 'campaign_block.lifted', 'send_attempt.submission_changed',
  'send_attempt.delivery_changed', 'contact_control.added', 'contact_control.revoked',
  'contact_control.evidence_linked', 'send_control.changed', 'operator.changed',
  'assertion.promoted', 'assertion.unsubscribe_review_opened',
  'assertion.unsubscribe_review_dismissed', 'assertion.supplier_candidate_confirmed',
  'assertion.supplier_candidate_rejected', 'source_record.quarantined',
  'source_record.migration_manifest_recorded', 'source_record.review_noted', 'note.created',
  'note.revised', 'note.archived', 'product.created', 'product.updated',
  'product.content_confirmed', 'product.image_added', 'product.image_updated',
  'product.cost_recorded', 'organization.supplier_terms_set', 'fx_rate.recorded',
  'cost_parameter.set', 'source_record.document_line_reviewed', 'assertion.triage_reviewed',
  'opportunity.document_attached', 'opportunity.document_removed', 'product.document_recorded',
  'product.document_retired', 'organization.price_list_recorded', 'organization.price_list_retired',
  'product.merged',
  'quote_revision.opened', 'quote_revision.draft_saved',
  'product.model_alias_added', 'product.model_alias_retired',
  'bidder.profile_saved', 'bidder.document_added', 'bidder.document_retired',
  'opportunity.bid_preparation_requested', 'opportunity.tender_status_set', 'notice.promoted',
  'notice.reviewed',
  'source_record.prospect_reviewed', 'source_record.prospect_edited',
  'source_record.prospect_search_requested', 'source_record.prospect_email_drafted',
  'todo.created', 'todo.updated', 'todo.moved', 'todo.completed', 'todo.reopened', 'todo.deleted',
  'invoice.imported', 'invoice.case_set', 'invoice.paid', 'invoice.unpaid',
  'opportunity.origin_set',
  'opportunity.pause_set',
  'opportunity.follow_up_set',
  'expense.created', 'expense.updated', 'supplier_order.created', 'supplier_order.updated',
  'monthly_target.set', 'partner_rule.set',
  'quote_revision.supersession_cleared',
  'expense.removed'
));

reset role;
