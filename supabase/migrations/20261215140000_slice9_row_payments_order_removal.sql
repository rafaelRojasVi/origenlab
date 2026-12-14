-- Slice 9 — payments per row, a supplier order can be removed, an SII purchase document says when and by whom it was paid,
-- and a bank notice kept as an e-mail text is a valid comprobante (2026-12-15, round 6).
--
--   * crm.supplier_order: removed_at / removed_by_operator_id / remove_reason (removed, never deleted; `remove-supplier-order`
--     and `restore-supplier-order`). Every read of orders filters `removed_at is null`.
--   * crm.purchase_document: paid_on, paid_by, version, updated_at — most real purchases are only a factura of the SII
--     register, so `set-paid-on` / `set-paid-by` need somewhere to write. The API may update only these four columns (and the two
--     it could already).
--   * #85 crm.row_payment — one payment (abono) against one finance row (order, expense or purchase document): paid_on, amount,
--     who paid, the file that proves it. One real transfer may pay several rows: its rows share `payment_group`. Never deleted; a
--     wrong payment is removed (the whole group) with a reason. Mirrors crm.invoice_payment on the sales side.
--   * crm.finance_document accepts text/plain and message/rfc822 (stored under .txt / .eml) for kind `comprobante` ONLY.
--   * crm.domain_event: aggregate kind row_payment and the events supplier_order.removed / .restored,
--     purchase_document.updated, row_payment.added / .removed.

set role origenlab_owner;

alter table crm.supplier_order
  add column removed_at timestamptz,
  add column removed_by_operator_id uuid references platform.operator (id),
  add column remove_reason text,
  add constraint supplier_order_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null and remove_reason is not null and btrim(remove_reason) <> ''));
create index supplier_order_removed_by_idx on crm.supplier_order (removed_by_operator_id);

alter table crm.purchase_document
  add column paid_on date,
  add column paid_by text,
  add column version integer not null default 1,
  add column updated_at timestamptz not null default now(),
  add constraint purchase_document_paid_by_check check (paid_by in ('partner_a', 'partner_b')),
  add constraint purchase_document_version_positive check (version >= 1);
comment on column crm.purchase_document.paid_on is 'The day the document was paid, when someone said it; null = not said. Set by set-paid-on.';
comment on column crm.purchase_document.paid_by is 'Who paid it: partner_a (Tatiana) or partner_b (Sebastián); null = nobody said. Set by set-paid-by.';
grant update (paid_on, paid_by, version, updated_at) on crm.purchase_document to origenlab_api;

create table crm.row_payment (
  id uuid primary key default gen_random_uuid(),
  payment_group uuid not null,
  subject_kind text not null,
  subject_id uuid not null,
  paid_on date not null,
  amount bigint not null,
  paid_by text,
  finance_document_id uuid references crm.finance_document (id),
  recorded_by_operator_id uuid not null references platform.operator (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_operator_id uuid references platform.operator (id),
  remove_reason text,
  constraint row_payment_subject_kind_check check (subject_kind in ('supplier_order', 'expense', 'purchase_document')),
  constraint row_payment_amount_positive check (amount > 0),
  constraint row_payment_paid_by_check check (paid_by in ('partner_a', 'partner_b')),
  constraint row_payment_removal_all_or_none check (
    (removed_at is null and removed_by_operator_id is null and remove_reason is null)
    or (removed_at is not null and removed_by_operator_id is not null and remove_reason is not null and btrim(remove_reason) <> ''))
);

comment on table crm.row_payment is
  'DOMAIN.md §8 #85 — one payment (abono) against one finance row: a supplier order, an expense or an SII purchase document. paid_on, amount (CLP > 0), who paid (partner_a / partner_b / nobody), the comprobante that proves it. One transfer may pay several rows: they share payment_group and their amounts add up to the transfer. A row is paid in full when its live payments reach its total. Never deleted; a wrong payment is removed (removed_at, removed_by_operator_id, remove_reason together).';

create index row_payment_subject_idx on crm.row_payment (subject_kind, subject_id);
create index row_payment_group_idx on crm.row_payment (payment_group);
create index row_payment_document_idx on crm.row_payment (finance_document_id);
create index row_payment_recorded_by_idx on crm.row_payment (recorded_by_operator_id);
create index row_payment_removed_by_idx on crm.row_payment (removed_by_operator_id);

create trigger row_payment_never_deleted
  before delete on crm.row_payment
  for each row execute function platform.reject_mutation('never deleted (remove a payment via removed_at)');

revoke all on crm.row_payment from public, anon, authenticated, service_role;
grant select, insert on crm.row_payment to origenlab_api;
grant update (removed_at, removed_by_operator_id, remove_reason) on crm.row_payment to origenlab_api;

alter table crm.row_payment enable row level security;

create policy origenlab_api_select on crm.row_payment for select to origenlab_api using (true);
create policy origenlab_api_insert on crm.row_payment for insert to origenlab_api with check (true);
create policy origenlab_api_update on crm.row_payment for update to origenlab_api using (true) with check (true);

-- A bank notice kept as the e-mail text: only for a comprobante, never a factura or an OC.
alter table crm.finance_document
  drop constraint finance_document_path_shape,
  drop constraint finance_document_content_type_check,
  add constraint finance_document_path_shape check (storage_path ~ '^finance/[0-9a-f]{64}[.](pdf|jpg|png|txt|eml)$'),
  add constraint finance_document_content_type_check check (
    content_type in ('application/pdf', 'image/jpeg', 'image/png')
    or (kind = 'comprobante' and content_type in ('text/plain', 'message/rfc822')));

do $$
declare
  def text;
begin
  select pg_get_functiondef('crm.domain_event_is_valid(text, text, smallint, jsonb)'::regprocedure) into def;
  def := replace(def, '''supplier_order_document''   then ''supplier_order_document''',
                 '''supplier_order_document''   then ''supplier_order_document''' || chr(10) || '           when ''row_payment''              then ''row_payment''');
  execute def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_aggregate_kind_check' and conrelid = 'crm.domain_event'::regclass;
  def := replace(def, '''supplier_order_document''', '''supplier_order_document'', ''row_payment''');
  alter table crm.domain_event drop constraint domain_event_aggregate_kind_check;
  execute 'alter table crm.domain_event add constraint domain_event_aggregate_kind_check ' || def;

  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'domain_event_type_check' and conrelid = 'crm.domain_event'::regclass;
  def := replace(def, '''supplier_order.updated''::text', '''supplier_order.updated''::text, ''supplier_order.removed''::text, ''supplier_order.restored''::text, ''purchase_document.updated''::text, ''row_payment.added''::text, ''row_payment.removed''::text');
  alter table crm.domain_event drop constraint domain_event_type_check;
  execute 'alter table crm.domain_event add constraint domain_event_type_check ' || def;
end $$;

reset role;
