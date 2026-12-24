-- 20261223100000_perf_mail_rules_indexes.sql: the two indexes exist with the shape the reads need.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

select has_index('comms', 'message', 'message_provider_message_id_idx',
                 'a message is found by its provider id without the mailbox');
select is(
  (select pg_get_indexdef('comms.message_provider_message_id_idx'::regclass) like '%(provider_message_id)'),
  true, 'the message index leads with provider_message_id');
select has_index('platform', 'command_receipt', 'command_receipt_name_completed_idx',
                 'completed receipts are found by command name');
select is(
  (select pg_get_indexdef('platform.command_receipt_name_completed_idx'::regclass)
          like '%(command_name, completed_at DESC) WHERE (status = ''completed''::text)'),
  true, 'the receipt index is partial (completed only) and ordered by completion');

select * from finish();
rollback;
