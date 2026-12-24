-- Performance indexes (2026-12-23): the two lookups behind the slowest statements in production.
--
-- Evidence (pg_stat_statements on the hosted database, 2026-11-02 → 2026-12-23):
--   comms.message(provider_message_id): mail_rules_repository._EVIDENCE_SQL joins each live
--     gmail_message record to its message on `cm.provider_message_id = sr.payload ->> 'gmail_message_id'`.
--     The only index holding that column is the unique (mailbox_id, provider_message_id), which
--     leads with mailbox_id, so each row walked the whole index: 664,850 buffer hits and 7.3 s per
--     call, 9,944 calls (the five-minute automatic mail rules pass) — 53 % of all database time.
--     The worker's capture read joins on the same column.
--   platform.command_receipt(command_name, completed_at desc) where completed: the «Hecho
--     automáticamente» panel of Hoy, the automatic-rules switch and the undo lists all filter
--     `command_name = … and status = 'completed'` and order by completed_at. No index held
--     command_name: 68,066 sequential scans read 383 M rows.
--
-- Measured on a local copy of production (22,391 messages, 7,036 receipts), same statement:
--   _EVIDENCE_SQL 1,608 ms / 1,160,505 buffers → 78–125 ms / 159,918 buffers.
--
-- Production lock estimate: comms.message 22,654 rows (18 MB), platform.command_receipt 7,431 rows
-- (13 MB). CREATE INDEX without CONCURRENTLY holds a ShareLock (writes wait) for well under a
-- second at these sizes; the migrator's lock_timeout is 10 s.
--
-- Rollback: a corrective migration that drops the two indexes.

set role origenlab_owner;

create index message_provider_message_id_idx
    on comms.message (provider_message_id);

create index command_receipt_name_completed_idx
    on platform.command_receipt (command_name, completed_at desc)
 where status = 'completed';

reset role;
