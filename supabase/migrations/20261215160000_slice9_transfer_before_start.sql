-- Slice 9 — a partner transfer that settles accounts from before the partners' accounts start (2026-12-15).
--
--   * crm.partner_transfer.before_start — true: the transfer paid a debt from before the first crm.partner_rule day. It still counts as
--     cash in «Caja» (the money left the bank) but is in no «Mi plata» figure. Default false.

set role origenlab_owner;

alter table crm.partner_transfer add column before_start boolean not null default false;
comment on column crm.partner_transfer.before_start is
  'true: this transfer settles accounts from before the accounts start (the first crm.partner_rule valid_from). It counts as cash in Caja but not in Mi plata (Entregado, Te volvió, retiros, what is owed). Default false.';
-- The API's update on this table is column by column (20261215100000): the new column gets what the others get.
grant update (before_start) on crm.partner_transfer to origenlab_api;
reset role;
