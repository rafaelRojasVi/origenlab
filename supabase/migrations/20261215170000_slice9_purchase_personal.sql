-- Slice 9 — a purchase document that is a partner's own purchase (2026-12-15).
--
--   * crm.purchase_document.classification also allows 'personal': a credit note from a retail shop that returns a partner's personal
--     purchase. It stays in the SII register and in IVA, and is in no «Gastos» row. Only a nota_credito becomes personal, and back
--     (the API's reclassify_purchase enforces it).

set role origenlab_owner;

alter table crm.purchase_document drop constraint purchase_document_classification_check;
alter table crm.purchase_document add constraint purchase_document_classification_check check (
  classification in ('gasto', 'mercaderia', 'flete', 'importacion', 'nota_credito', 'personal'));
comment on column crm.purchase_document.classification is
  'gasto, mercaderia, flete, importacion, nota_credito or personal (a partner''s own purchase, e.g. a return from a retail shop: in the SII register and IVA, never in Gastos).';
reset role;
