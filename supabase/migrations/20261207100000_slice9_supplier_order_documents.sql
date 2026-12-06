-- «OCs» (owner request 2026-12-06): a case may also carry the order we placed with the supplier.
-- DOMAIN.md §7 #56 crm.opportunity_document: kind check widened to ('purchase_order', 'tender_annex',
-- 'supplier_order'). No new table, grant or policy.

set role origenlab_owner;

alter table crm.opportunity_document drop constraint opportunity_document_kind_check;
alter table crm.opportunity_document
  add constraint opportunity_document_kind_check check (kind in ('purchase_order', 'tender_annex', 'supplier_order'));

reset role;
