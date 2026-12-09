-- Slice 9 — «Marcar repartida»: the day a won sale's profit was shared out (owner approved 2026-12-07).
--
-- Step 7 of the Ventas pipeline («Repartido») had no record: `reparto.py` is cash-basis by month, so every sale
-- stayed «sin dato». The partners share out sale by sale, by hand (no bank link), and want to say so.
--
--   * `crm.opportunity.distributed_on` (date, nullable): the day the profit of a won case was shared out.
--     Null = not shared out yet. Only a won case has one (`opportunity_distributed_on_won`): taking a win back
--     clears it. One writer: the `set-case-distributed` command (apps/api, v2/case_distributed.py), which
--     refuses a sale that is not fully collected or has no real cost; one `opportunity.distributed_set` event
--     per change (who, when, why, previous).
--   * `crm.opportunity.distributed_sebastian` / `distributed_tatiana` (bigint, nullable): what each partner took
--     that day, whole CLP, computed by the command from the sale's ficha (never typed). Null unless
--     `distributed_on` is set (`opportunity_distributed_amounts_with_day`). They keep what was really shared out
--     when a cost is added to the sale later.
--     No new grant: origenlab_api already holds table-level update on crm.opportunity.
--   * `crm.partner_rule.anticipo_min_net` (bigint, default 1000000): the net CLP from which a sale is expected to
--     be sold with an advance (the contador's `ventas_sin_anticipo` control). Set with the rest of the rule by
--     `set-partner-rule`; the table is append-only and the API already holds select/insert on it.
--   * crm.domain_event: the new event type. Full list as left by 20261209100000_slice9_won_amount_reclassify.sql,
--     plus the new value. The `opportunity` aggregate kind already covers it.

set role origenlab_owner;

alter table crm.opportunity
  add column distributed_on date,
  add column distributed_sebastian bigint,
  add column distributed_tatiana bigint,
  add constraint opportunity_distributed_on_won check (distributed_on is null or stage = 'won'),
  add constraint opportunity_distributed_amounts_with_day check (
    distributed_on is not null or (distributed_sebastian is null and distributed_tatiana is null));

comment on column crm.opportunity.distributed_on is
  'The day the profit of a won case was shared out between the partners, marked by hand. Null = not yet. Only a won case has one. Written only by set-case-distributed (2026-12-09).';

comment on column crm.opportunity.distributed_sebastian is
  'What partner B took when the sale was shared out (capital + share of the profit), whole CLP, from the ficha of that day. Null unless distributed_on is set.';
comment on column crm.opportunity.distributed_tatiana is
  'What partner A took when the sale was shared out (share of the profit), whole CLP, from the ficha of that day. Null unless distributed_on is set.';

alter table crm.partner_rule
  add column anticipo_min_net bigint not null default 1000000,
  add constraint partner_rule_anticipo_min_net_positive check (anticipo_min_net > 0);

comment on column crm.partner_rule.anticipo_min_net is
  'Net CLP from which a sale is expected to carry an advance (contador control ventas_sin_anticipo). Owner rule 2026-12-07: 1.000.000.';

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
  'opportunity.won_amount_set', 'purchase_document.reclassified',
  'opportunity.distributed_set'
));

reset role;
