-- Slice 9 — the Finanzas facts a person enters that had no home (2026-12-28, «Finanzas nueva» phase 0).
--
--   * #89 crm.bank_balance — the balance of the company bank account as a person read it on a day (read_on, account or «todas»,
--     amount in whole CLP, note/source). One live row per account per day. Never deleted; removed with a reason, then typed again.
--   * #90 crm.tgr_agreement — a Tesorería (TGR) convenio de pago: its resolution number, the day it was agreed, the SII giro folios it
--     covers (logical ids of crm.tax_giro.folio, no foreign key), the total and whether it carries condonación. Never deleted; removed
--     with a reason. The number of instalments is the number of its crm.tgr_agreement_instalment rows.
--   * #91 crm.tgr_agreement_instalment — one instalment: number, due_on, amount, and when paid: paid_on, paid_amount_clp, who and when
--     (undone by clearing the four together).
--   * crm.invoice_cession.client_due_on / client_paid_on (+ who and when): the day the client must pay the factoring company, and the
--     fact «the client paid the factoring company» with its day, undoable. No new table: the fact belongs to the cession row.
--   * crm.supplier_order.assumed_pay_on: a person's assumption of the day the order (and the import costs that ride on it) will be
--     paid, only to place it on the calendar. crm.supplier_order has paid_on (real) and expected_arrival_on (the goods), neither serves.
--   * crm.supplier_order.import_estimate_clp (+ who and when): a person's estimate of the freight, customs and clearance of the whole shipment
--     of the order (neto), used until the real documents exist.
--   * crm.supplier_order.is_estimate: the row is a cost estimated from a quote («Costo estimado de la cotización …»), not an order placed with the
--     supplier. Said by the person (or script) that creates it, cleared when the order is saved as the real one. Until then it is a cost in the
--     profit (≈) and never a payment to make. Rows named that way before the flag are backfilled here.
--   * crm.tax_giro.tgr_total_clp / tgr_read_on: what Tesorería says a giro costs today WITH its surcharges (reajuste, interés, multa), and the
--     day a person read it (the Certificado de Deuda Fiscal). The SII balance of a giro carries none of them. Set together, overwritten by a newer read.
--   * crm.domain_event: aggregate kinds bank_balance and tgr_agreement; events bank_balance.recorded / .removed,
--     tgr_agreement.recorded / .removed / .instalment_paid / .instalment_unpaid, tax_giro.tgr_total_read, invoice_cession.client_due_set / .client_paid /
--     .client_paid_undone, tax_period.removed (a month's F29 noted by mistake, back to «falta anotar»). (A supplier order's assumed day and import estimate travel in the existing supplier_order.updated.)

set role origenlab_owner;

-- ── #89 crm.bank_balance ──────────────────────────────────────────────────────────────────────
create table crm.bank_balance (
  id uuid primary key default gen_random_uuid(),
  read_on date not null,
  account text not null default 'todas',
  amount_clp bigint not null,
  note text,
  recorded_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint bank_balance_amount_nonnegative check (amount_clp >= 0),
  constraint bank_balance_account_shape check (account = btrim(account) and char_length(account) between 1 and 60),
  constraint bank_balance_note_shape check (note is null or char_length(btrim(note)) between 1 and 500),
  constraint bank_balance_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null and remove_reason is not null and btrim(remove_reason) <> ''))
);
comment on table crm.bank_balance is
  'DOMAIN.md §8 #89 — the balance of the company bank account as a person read it: read_on (the day of the statement), account (a label such as the bank and last digits, or «todas» for the sum), amount_clp (whole pesos, >= 0), note (the source). One live row per account (case-insensitive) per day. A reading, not a ledger: nothing is computed from it. Never deleted; removed with removed_at, removed_by_operator_id and remove_reason together.';
create unique index bank_balance_one_live on crm.bank_balance (read_on, lower(account)) where removed_at is null;
create index bank_balance_recorded_by_idx on crm.bank_balance (recorded_by_operator_id);
create index bank_balance_removed_by_idx on crm.bank_balance (removed_by_operator_id);

-- ── #90 crm.tgr_agreement ─────────────────────────────────────────────────────────────────────
create table crm.tgr_agreement (
  id uuid primary key default gen_random_uuid(),
  resolution text not null,
  agreed_on date not null,
  giro_folios bigint[] not null,
  total_clp bigint not null,
  has_condonacion boolean not null default false,
  note text,
  created_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint tgr_agreement_resolution_shape check (resolution = btrim(resolution) and char_length(resolution) between 1 and 60),
  constraint tgr_agreement_giros_shape check (cardinality(giro_folios) between 1 and 20 and array_position(giro_folios, null) is null),
  constraint tgr_agreement_total_positive check (total_clp > 0),
  constraint tgr_agreement_note_shape check (note is null or char_length(btrim(note)) between 1 and 500),
  constraint tgr_agreement_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null and remove_reason is not null and btrim(remove_reason) <> ''))
);
comment on table crm.tgr_agreement is
  'DOMAIN.md §8 #90 — a Tesorería (TGR) convenio de pago as a person read it: resolution (its number), agreed_on, giro_folios (the SII giros it covers, by crm.tax_giro.folio as logical ids — a giro may not be in crm.tax_giro), total_clp (> 0), has_condonacion. One live agreement per resolution. Its instalments are crm.tgr_agreement_instalment rows. Never deleted; removed with removed_at, removed_by_operator_id and remove_reason together.';
comment on column crm.tgr_agreement.giro_folios is 'SII giro folios covered, 1 to 20, logical ids of crm.tax_giro.folio (no foreign key).';
create unique index tgr_agreement_one_live on crm.tgr_agreement (resolution) where removed_at is null;
create index tgr_agreement_created_by_idx on crm.tgr_agreement (created_by_operator_id);
create index tgr_agreement_removed_by_idx on crm.tgr_agreement (removed_by_operator_id);

-- ── #91 crm.tgr_agreement_instalment ──────────────────────────────────────────────────────────
create table crm.tgr_agreement_instalment (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references crm.tgr_agreement (id),
  number smallint not null,
  due_on date not null,
  amount_clp bigint not null,
  paid_on date,
  paid_amount_clp bigint,
  paid_recorded_by_operator_id uuid references platform.operator (id),
  paid_recorded_at timestamptz,
  version integer not null default 1,
  created_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  constraint tgr_agreement_instalment_number_key unique (agreement_id, number),
  constraint tgr_agreement_instalment_number_positive check (number >= 1),
  constraint tgr_agreement_instalment_amount_positive check (amount_clp > 0),
  constraint tgr_agreement_instalment_paid_together check (
    (paid_on is null and paid_amount_clp is null and paid_recorded_by_operator_id is null and paid_recorded_at is null)
    or (paid_on is not null and paid_amount_clp > 0 and paid_recorded_by_operator_id is not null and paid_recorded_at is not null)),
  constraint tgr_agreement_instalment_version_positive check (version >= 1)
);
comment on table crm.tgr_agreement_instalment is
  'DOMAIN.md §8 #91 — one instalment (cuota) of a crm.tgr_agreement: number (unique within the agreement), due_on, amount_clp (> 0), and when someone said it was paid: paid_on, paid_amount_clp (> 0), paid_recorded_by_operator_id, paid_recorded_at, set together; undone by clearing the four. Edited at the version read; has no removal of its own (it goes with its agreement). Never deleted.';
create index tgr_agreement_instalment_paid_by_idx on crm.tgr_agreement_instalment (paid_recorded_by_operator_id);
create index tgr_agreement_instalment_created_by_idx on crm.tgr_agreement_instalment (created_by_operator_id);

create trigger bank_balance_never_deleted before delete on crm.bank_balance
  for each row execute function platform.reject_mutation('never deleted (remove a reading via removed_at)');
create trigger tgr_agreement_never_deleted before delete on crm.tgr_agreement
  for each row execute function platform.reject_mutation('never deleted (remove an agreement via removed_at)');
create trigger tgr_agreement_instalment_never_deleted before delete on crm.tgr_agreement_instalment
  for each row execute function platform.reject_mutation('never deleted (an instalment goes with its agreement)');

revoke all on crm.bank_balance, crm.tgr_agreement, crm.tgr_agreement_instalment from public, anon, authenticated, service_role;
grant select, insert on crm.bank_balance, crm.tgr_agreement, crm.tgr_agreement_instalment to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason) on crm.bank_balance, crm.tgr_agreement to origenlab_api;
grant update (paid_on, paid_amount_clp, paid_recorded_by_operator_id, paid_recorded_at, version) on crm.tgr_agreement_instalment to origenlab_api;

alter table crm.bank_balance enable row level security;
alter table crm.tgr_agreement enable row level security;
alter table crm.tgr_agreement_instalment enable row level security;
create policy origenlab_api_select on crm.bank_balance for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.bank_balance for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.bank_balance for update to origenlab_api using (true) with check (true);
create policy origenlab_api_select on crm.tgr_agreement for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.tgr_agreement for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.tgr_agreement for update to origenlab_api using (true) with check (true);
create policy origenlab_api_select on crm.tgr_agreement_instalment for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.tgr_agreement_instalment for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.tgr_agreement_instalment for update to origenlab_api using (true) with check (true);

-- ── crm.invoice_cession: when the client must pay the factor, and that the client did ─────────
alter table crm.invoice_cession
  add column client_due_on date,
  add column client_paid_on date,
  add column client_paid_recorded_by_operator_id uuid references platform.operator (id),
  add column client_paid_recorded_at timestamptz,
  add constraint invoice_cession_client_paid_together check (
    (client_paid_on is null and client_paid_recorded_by_operator_id is null and client_paid_recorded_at is null)
    or (client_paid_on is not null and client_paid_recorded_by_operator_id is not null and client_paid_recorded_at is not null));
comment on column crm.invoice_cession.client_due_on is 'The day the client must pay the factoring company, as a person read it; null = not said.';
comment on column crm.invoice_cession.client_paid_on is 'The day the client paid the factoring company, when someone said it; null = not said. Set together with client_paid_recorded_by_operator_id and client_paid_recorded_at; undone by clearing the three.';
create index invoice_cession_client_paid_by_idx on crm.invoice_cession (client_paid_recorded_by_operator_id);
grant update (client_due_on, client_paid_on, client_paid_recorded_by_operator_id, client_paid_recorded_at) on crm.invoice_cession to origenlab_api;

-- ── crm.supplier_order: an assumed payment day ────────────────────────────────────────────────
alter table crm.supplier_order add column assumed_pay_on date;
comment on column crm.supplier_order.assumed_pay_on is 'A person''s assumption («fecha supuesta») of the day the order and the import costs that ride on it will be paid, to place it on the calendar while paid_on is null. Never counts as paid. Table-level update grant already covers it.';

-- ... whether the row is only an estimate of the cost (see the header): said, never guessed from the currency and the missing payment.
alter table crm.supplier_order add column is_estimate boolean not null default false;
comment on column crm.supplier_order.is_estimate is 'true = this row is a cost estimated from a quote, not an order placed with the supplier: it counts in the profit (shown ≈) and is never a payment to make. Set when the row is created as «costo estimado»; saving the order as the real one (upsert-supplier-order without the flag) clears it. Table-level update grant already covers it.';
update crm.supplier_order set is_estimate = true where removed_at is null and paid_on is null and supplier_name like 'Costo estimado de la cotización%';

-- ... and a hand-set estimate of what the import of its shipment will cost (freight + customs + clearance), who typed it and when.
alter table crm.supplier_order
  add column import_estimate_clp bigint,
  add column import_estimate_by_operator_id uuid references platform.operator (id),
  add column import_estimate_at timestamptz,
  add constraint supplier_order_import_estimate_nonnegative check (import_estimate_clp is null or import_estimate_clp >= 0),
  add constraint supplier_order_import_estimate_together check (
    (import_estimate_clp is null and import_estimate_by_operator_id is null and import_estimate_at is null)
    or (import_estimate_clp is not null and import_estimate_by_operator_id is not null and import_estimate_at is not null));
comment on column crm.supplier_order.import_estimate_clp is 'Freight + customs + clearance estimate for the whole shipment of this order, in whole CLP neto, entered by a person; null = none. Replaced by the real documents (DIN, freight invoice) when they exist. Set together with import_estimate_by_operator_id and import_estimate_at; cleared together. Table-level update grant already covers it.';
create index supplier_order_import_estimate_by_idx on crm.supplier_order (import_estimate_by_operator_id);

-- ── crm.tax_giro: Tesorería's total with surcharges, and the day it was read ───────────────────
alter table crm.tax_giro
  add column tgr_total_clp bigint,
  add column tgr_read_on date,
  add constraint tax_giro_tgr_total_together check ((tgr_total_clp is null) = (tgr_read_on is null)),
  add constraint tax_giro_tgr_total_positive check (tgr_total_clp is null or tgr_total_clp > 0);
comment on column crm.tax_giro.tgr_total_clp is 'What Tesorería says this giro costs on tgr_read_on, WITH reajuste, interés and multa, in whole CLP (the Certificado de Deuda Fiscal); null = never read. The SII balance (`balance`) has none of them. Set together with tgr_read_on; a newer read overwrites it.';
comment on column crm.tax_giro.tgr_read_on is 'The day a person read tgr_total_clp on Tesorería''s site; null = never read.';
grant update (tgr_total_clp, tgr_read_on) on crm.tax_giro to origenlab_api;

-- ── crm.expense: honorarios withholding and «sin IVA» ───────────────────────────────────────────
-- A person's fee (boleta de honorarios) is paid net of the withholding the company owes the SII; and some expenses carry no IVA at all.
alter table crm.expense
  add column retencion_clp bigint,
  add column sin_iva boolean not null default false,
  add constraint expense_retencion_nonnegative check (retencion_clp is null or retencion_clp >= 0),
  add constraint expense_retencion_within_amount check (retencion_clp is null or retencion_clp <= amount_clp);
comment on column crm.expense.retencion_clp is 'Withholding of a boleta de honorarios, in whole CLP, that the company pays to the SII (so the person receives amount_clp - retencion_clp); null = none. Table-level update grant already covers it.';
comment on column crm.expense.sin_iva is 'true = the amount carries no IVA (exempt or a fee), so the panel shows it as «sin IVA» and never as «con IVA».';

-- ── crm.row_payment: the entrega that a payment with Sebastián's money recorded ────────────────
-- `add-row-payment` with `with_partner_entrega` records, in the same transaction, his entrega (crm.partner_transfer, paid to the supplier,
-- por confirmar) split onto the purchase documents it paid. Each payment row remembers which transfer and how many pesos of it, so the
-- inverse (`remove-row-payment`) takes back exactly that and `restore-row-payment` puts it back.
alter table crm.row_payment
  add column partner_transfer_id uuid references crm.partner_transfer (id),
  add column partner_entrega_clp bigint,
  add constraint row_payment_entrega_together check ((partner_transfer_id is null) = (partner_entrega_clp is null)),
  add constraint row_payment_entrega_positive check (partner_entrega_clp is null or partner_entrega_clp > 0);
comment on column crm.row_payment.partner_transfer_id is 'The partner entrega (crm.partner_transfer) this payment recorded when it was paid with Sebastián''s money; null = none. Set together with partner_entrega_clp, on insert only.';
comment on column crm.row_payment.partner_entrega_clp is 'The pesos of that entrega split onto this payment''s purchase document (at most the payment''s amount: what he had already put in for that document is not counted twice).';
create index row_payment_partner_transfer_idx on crm.row_payment (partner_transfer_id);

-- One rewrite of the three lists (function, aggregate kinds, event types); each replace must really change the text.
do $$
declare
  def text;
  prev text;
begin
  select pg_get_functiondef('crm.domain_event_is_valid(text, text, smallint, jsonb)'::regprocedure) into def;
  prev := def;
  def := replace(def, '''supplier_payee''           then ''supplier_payee''',
                 '''supplier_payee''           then ''supplier_payee''' || chr(10) || '           when ''bank_balance''             then ''bank_balance''' || chr(10) || '           when ''tgr_agreement''            then ''tgr_agreement''');
  if def = prev then raise exception 'slice9: domain_event_is_valid was not changed (bank_balance, tgr_agreement)'; end if;
  execute def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_aggregate_kind_check' and conrelid = 'crm.domain_event'::regclass;
  prev := def;
  def := replace(def, '''supplier_payee''', '''supplier_payee'', ''bank_balance'', ''tgr_agreement''');
  if def = prev then raise exception 'slice9: domain_event_aggregate_kind_check was not changed (bank_balance, tgr_agreement)'; end if;
  alter table crm.domain_event drop constraint domain_event_aggregate_kind_check;
  execute 'alter table crm.domain_event add constraint domain_event_aggregate_kind_check ' || def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_type_check' and conrelid = 'crm.domain_event'::regclass;
  prev := def;
  def := replace(def, '''supplier_payee.saved''::text', '''supplier_payee.saved''::text, ''bank_balance.recorded''::text, ''bank_balance.removed''::text, ''tgr_agreement.recorded''::text, ''tgr_agreement.removed''::text, ''tgr_agreement.instalment_paid''::text, ''tgr_agreement.instalment_unpaid''::text, ''tax_giro.tgr_total_read''::text, ''invoice_cession.client_due_set''::text, ''invoice_cession.client_paid''::text, ''invoice_cession.client_paid_undone''::text, ''tax_period.removed''::text');
  if def = prev then raise exception 'slice9: domain_event_type_check was not changed (finance facts events)'; end if;
  alter table crm.domain_event drop constraint domain_event_type_check;
  execute 'alter table crm.domain_event add constraint domain_event_type_check ' || def;
end $$;

reset role;
