-- Slice 9 — «Monto según la OC» and reclassify a purchase document (owner approved 2026-12-07).
--
-- A won case takes what it sold for from its won quote revision, but a unit-price quote is often won with an
-- OC that orders several units: the sale was recorded for a fraction of what was sold. The quote was sent
-- truthfully and is never rewritten; the client's OC is the truth of the sale.
--
--   * `crm.opportunity.won_net_override` (bigint, nullable): the net, in CLP, the client's OC says was sold.
--     Null = the won revision's `tax_base`. Only a won case has one (`opportunity_won_net_override_won`):
--     taking a win back clears it. One writer: the `set-won-amount` command (apps/api,
--     v2/case_won_amount.py), one `opportunity.won_amount_set` event per change (who, when, why, previous).
--     No new grant: origenlab_api already holds table-level update on crm.opportunity.
--   * `crm.purchase_document` could not be corrected: a goods supplier whose name matched no keyword was
--     classified `gasto` and could not be assigned to a sale. The `reclassify-purchase` command updates
--     `classification` and `expense_id` (and nothing else), so the API gets a column-level UPDATE on those two
--     columns and an update policy; one `purchase_document.reclassified` event per change.
--   * crm.domain_event: the two new event types. Full list as left by 20261208100000_slice9_tax_giro.sql, plus
--     the new values. The aggregate kinds and crm.domain_event_is_valid already cover both families.

set role origenlab_owner;

alter table crm.opportunity
  add column won_net_override bigint,
  add constraint opportunity_won_net_override_positive check (won_net_override is null or won_net_override > 0),
  add constraint opportunity_won_net_override_won check (won_net_override is null or stage = 'won');

comment on column crm.opportunity.won_net_override is
  'Net CLP the client''s OC says a won case sold for, when it differs from the won revision''s tax_base (a unit-price quote won with an OC for several units). Null = the revision''s tax_base. Only a won case has one. Written only by set-won-amount (2026-12-07).';

grant update (classification, expense_id) on crm.purchase_document to origenlab_api;

create policy origenlab_api_update on crm.purchase_document for update to origenlab_api using (true) with check (true);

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
  'expense.removed',
  'opportunity.payment_terms_set',
  'purchase_document.imported',
  'tax_period.recorded',
  'purchase_allocation.added', 'purchase_allocation.removed',
  'tax_giro.recorded', 'tax_giro.closed',
  'opportunity.won_amount_set', 'purchase_document.reclassified'
));

reset role;
