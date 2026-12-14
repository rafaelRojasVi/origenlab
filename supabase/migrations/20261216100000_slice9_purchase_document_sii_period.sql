-- Slice 9 — the register month an SII purchase document belongs to (2026-12-16).
--
-- The F29 counts a purchase document in the month the SII filed it in the register («Fecha Recepcion»), not the month of its
-- own date: a document dated 28 Sep and received 3 Oct is Octubre's crédito. null = not read from the register: the IVA read
-- then falls back to the month of issued_on. No table or policy: the API gets UPDATE on the one column (an upload fills in a month that was not known).

set role origenlab_owner;

alter table crm.purchase_document add column sii_period date
  constraint purchase_document_sii_period_month check (sii_period = date_trunc('month', sii_period)::date);
comment on column crm.purchase_document.sii_period is 'First day of the register month the SII filed the document in (Fecha Recepcion); null = not read.';

grant update (sii_period) on crm.purchase_document to origenlab_api;  -- a later upload fills it in on a document stored without it

reset role;
