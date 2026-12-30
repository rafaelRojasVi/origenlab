"""One Gmail capture run (spec 2026-10-04 §4): lock → mailbox → history window (or resync) → each
message → cursor.

Idempotent by construction: every write is `ON CONFLICT DO NOTHING` on the table's own unique key,
each message commits alone, the `.eml` is uploaded before the row that names it, and the cursor
moves only after every message of the window committed. A crash re-reads the same window on the
next run, and what already committed is counted as a duplicate.

`RunReport.mode` is one of: `locked`, `no_mailbox`, `paused`, `not_authorized`, `wrong_account`,
`history`, `resync`, `init_baseline`, `init_resumed`, `already_initialized`, plus a `_dry_run`
suffix on `history`, `resync` and `init` (`init_dry_run`). A run that fails before its mode is
known reports where it stopped: `start` (lock or mailbox read), `profile` (Gmail's account check)
or `init` (the baseline).
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Protocol

import psycopg

from origenlab_worker.capture import (
    Capture,
    ParseFailed,
    UnparsedMessage,
    build_capture,
    intake_skip_reason,
    unparsed_message,
)
from origenlab_worker.database import LOCK_ACQUIRED, LOCK_STUCK, Mailbox, RecordOutcome
from origenlab_worker.gmail_client import (
    READONLY_SCOPE,
    GmailAuthError,
    GmailError,
    GmailNotFound,
    HistoryExpired,
    HistoryWindow,
    MessageMeta,
    Profile,
    RawMessage,
)
from origenlab_worker.storage import BUCKET, StorageError, StorageTooLarge, eml_key

MAILBOX_ADDRESS = "contacto@origenlab.cl"
RESYNC_OVERLAP = timedelta(days=1)
#: Capture needs 9–13 bytes of RAM per byte of mail (measured: 24 MiB → 238–371 MB peak) and the worker
#: has 512 MB. Bigger mail is kept as a metadata-only `too_large` row, never downloaded or parsed.
#: Not lower than 20 MiB: quotes sent with brochures are 8–13 MiB and the largest mail captured in
#: production so far is 17 MiB, so a lower cap stops the system from reading mail it reads today.
MAX_RAW_BYTES = 20 * 1024 * 1024
#: A message whose own content made capture fail (`_own_fault`) this many runs, over at least
#: `GIVE_UP_AFTER`, is kept as `parse_failed`/`unreadable` and the window moves on.
GIVE_UP_RUNS = 5
GIVE_UP_AFTER = timedelta(minutes=15)

EXIT_OK = 0
EXIT_FAILED = 1
EXIT_AUTH = 2
EXIT_CONFIG = 3


class SyncDb(Protocol):
    def try_lock(self) -> str: ...  # LOCK_ACQUIRED, LOCK_HELD or LOCK_STUCK
    def mailbox(self, address: str) -> Mailbox | None: ...
    def authorize(self, mailbox_id: str, *, baseline_history_id: str, scopes: list[str]) -> str: ...
    def mark_revoked(self, mailbox_id: str) -> None: ...
    def advance_cursor(self, mailbox_id: str, history_id: str) -> None: ...
    def message_exists(self, mailbox_id: str, provider_message_id: str) -> bool: ...
    def existing_messages(self, mailbox_id: str, provider_message_ids: list[str]) -> set[str]: ...
    def note_failure(
        self, mailbox_id: str, provider_message_id: str, at: datetime
    ) -> tuple[int, datetime]: ...  # (failed runs so far incl. this one, first failure)
    def clear_failure(self, mailbox_id: str, provider_message_id: str) -> None: ...
    def record(
        self, capture: Capture, *, mailbox_id: str, eml_path: str, eml_sha256: str, size_bytes: int
    ) -> RecordOutcome: ...
    def record_unparsed(
        self, row: UnparsedMessage, *, mailbox_id: str, eml_path: str | None,
        eml_sha256: str | None, size_bytes: int | None,
    ) -> bool: ...


class GmailSource(Protocol):
    def profile(self) -> Profile: ...
    def history(self, start_history_id: str) -> HistoryWindow: ...
    def messages_after(self, epoch_seconds: int) -> list[str]: ...
    def messages_matching(self, query: str) -> list[str]: ...
    def metadata(self, message_id: str) -> MessageMeta: ...
    def raw(self, message_id: str) -> RawMessage: ...
    def labels(self) -> dict[str, str]: ...


class EmlStore(Protocol):
    def check(self) -> None: ...
    def put_if_absent(self, key: str, raw: bytes) -> str: ...


@dataclass
class RunCounts:
    """`bulk_sends` is a subset of `stored`. A `too_large` message is kept as `parse_failed` in the
    database but counted only in `too_large`, not in `parse_failed`. In a dry run `stored` means
    "would store" and `evidence` stays 0."""

    seen: int = 0
    stored: int = 0
    evidence: int = 0
    bulk_sends: int = 0
    duplicates: int = 0
    skipped_draft: int = 0
    skipped_spam: int = 0
    skipped_trash: int = 0
    gone: int = 0
    too_large: int = 0
    parse_failed: int = 0


@dataclass(frozen=True)
class RunReport:
    mode: str
    exit_code: int
    counts: RunCounts
    error: str | None = None

    def as_log(self) -> dict[str, object]:
        """Counts, mode and an error *class* — never a subject, body, address or Gmail id."""
        return {"event": "gmail_sync", "mode": self.mode, "exit": self.exit_code,
                "error": self.error, **asdict(self.counts)}


def failure_code(exc: BaseException) -> str:
    """What the log line says about a failed run — never `str(exc)`, which may carry an address.

    `StorageError.code` and `GmailError.kind` are fixed identifiers by construction. A database
    error is its class plus the SQLSTATE (`UniqueViolation:23505`), a five-character code Postgres
    defines. Anything else is its class name only.
    """
    if isinstance(exc, StorageError):
        return exc.code
    if isinstance(exc, GmailError):
        return exc.kind
    if isinstance(exc, psycopg.Error):
        state = exc.sqlstate
        return f"{type(exc).__name__}:{state}" if state else type(exc).__name__
    return type(exc).__name__


def _label(mode: str, dry_run: bool) -> str:
    return f"{mode}_dry_run" if dry_run and mode in ("history", "resync", "init", "backfill") else mode


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class _LabelNames:
    """`users.labels.list`, at most once per run and only when a message is kept."""

    def __init__(self, gmail: GmailSource) -> None:
        self._gmail = gmail
        self._names: dict[str, str] | None = None

    def get(self) -> dict[str, str]:
        if self._names is None:
            self._names = self._gmail.labels()
        return self._names


def run_gmail_sync(
    *,
    db: SyncDb,
    gmail: GmailSource,
    store: EmlStore,
    enabled: bool,
    init: bool = False,
    dry_run: bool = False,
    now: Callable[[], datetime] = _utcnow,
) -> RunReport:
    counts = RunCounts()
    mode = "start"
    mailbox: Mailbox | None = None
    try:
        lock = db.try_lock()
        if lock == LOCK_STUCK:  # a holder that will never let go: fail loudly, not `locked` forever
            return RunReport("locked", EXIT_FAILED, counts, error="locked_by_stuck_session")
        if lock != LOCK_ACQUIRED:
            return RunReport("locked", EXIT_OK, counts)
        mailbox = db.mailbox(MAILBOX_ADDRESS)
        if mailbox is None:
            return RunReport("no_mailbox", EXIT_CONFIG, counts)
        if init:
            mode = "init"
            return _init(db, gmail, store, mailbox, dry_run, counts)
        if not enabled:
            return RunReport("paused", EXIT_OK, counts)
        if mailbox.authorization_state != "authorized":
            return RunReport("not_authorized", EXIT_OK, counts)
        mode = "profile"
        profile = gmail.profile()
        if profile.email_address != mailbox.address:
            return RunReport("wrong_account", EXIT_AUTH, counts)
        message_ids: list[str] | None = None
        # The new cursor is the profile read *before* any list, in history mode too: mail added while
        # the history pages are read is replayed next run and refused as a duplicate, never skipped.
        cursor = profile.history_id
        if mailbox.history_id is not None:
            mode = "history"
            try:
                window = gmail.history(mailbox.history_id)
                message_ids = list(window.message_ids)
            except HistoryExpired:
                pass
        if message_ids is None:
            mode = "resync"
            if mailbox.last_synced_at is None:
                # Resyncing from "now" would skip older mail silently; stopping is the safe answer.
                return RunReport(_label(mode, dry_run), EXIT_CONFIG, counts, error="no_resync_baseline")
            since = mailbox.last_synced_at - RESYNC_OVERLAP
            # The new baseline is the profile read *before* the list: mail that arrives while the
            # list runs is replayed from it next run and refused as a duplicate — never skipped.
            message_ids = gmail.messages_after(int(since.timestamp()))
        if not cursor:
            return RunReport(_label(mode, dry_run), EXIT_FAILED, counts, error="empty_history_id")
        names = _LabelNames(gmail)
        known = db.existing_messages(mailbox.id, message_ids)  # one query for the window
        for message_id in message_ids:
            try:
                _capture_one(message_id, db=db, gmail=gmail, store=store, mailbox=mailbox,
                             names=names, dry_run=dry_run, counts=counts, known=known)
            except Exception as exc:
                if dry_run or not _own_fault(exc) or not _give_up(
                        message_id, db=db, gmail=gmail, mailbox=mailbox, names=names, counts=counts, now=now):
                    raise
        if dry_run:
            return RunReport(_label(mode, dry_run), EXIT_OK, counts)
        db.advance_cursor(mailbox.id, cursor)
        return RunReport(mode, EXIT_OK, counts)
    except GmailAuthError as exc:
        error = exc.kind
        # Only consent that was live can be revoked; a bad token at `--init` revokes nothing.
        if (exc.kind == "invalid_grant" and mailbox is not None and not dry_run
                and mailbox.authorization_state == "authorized"):
            try:
                db.mark_revoked(mailbox.id)
            except Exception as db_exc:  # noqa: BLE001 — the class only, as below
                error = f"{exc.kind}+{type(db_exc).__name__}"
        return RunReport(_label(mode, dry_run), EXIT_AUTH, counts, error=error)
    except Exception as exc:  # noqa: BLE001 — a code or a class, never the text (it may carry an address)
        return RunReport(_label(mode, dry_run), EXIT_FAILED, counts, error=failure_code(exc))


def run_gmail_backfill(
    *,
    db: SyncDb,
    gmail: GmailSource,
    store: EmlStore,
    enabled: bool,
    query: str,
    limit: int,
    dry_run: bool = False,
) -> RunReport:
    """Owner-run, one-off: capture the mail a Gmail search finds — older mail the cursor never saw
    (capture began on 2026-09-25), such as a purchase order that arrived in its own thread.

    Every message goes through the cron's own `_capture_one`: the same label skips, duplicate
    refusal, `.eml` and evidence. The cursor is never read or moved, and the cron's lock is held,
    so a backfill and a sync never overlap. A search finding more than `limit` messages captures
    nothing: a query wider than intended is refused whole, never cut at an arbitrary message."""
    counts = RunCounts()
    mode = "backfill"
    if not query.strip():
        return RunReport(_label(mode, dry_run), EXIT_CONFIG, counts, error="empty_query")
    mailbox: Mailbox | None = None
    try:
        lock = db.try_lock()
        if lock == LOCK_STUCK:
            return RunReport("locked", EXIT_FAILED, counts, error="locked_by_stuck_session")
        if lock != LOCK_ACQUIRED:
            return RunReport("locked", EXIT_OK, counts)
        mailbox = db.mailbox(MAILBOX_ADDRESS)
        if mailbox is None:
            return RunReport("no_mailbox", EXIT_CONFIG, counts)
        if not enabled:
            return RunReport("paused", EXIT_OK, counts)
        if mailbox.authorization_state != "authorized":
            return RunReport("not_authorized", EXIT_OK, counts)
        if gmail.profile().email_address != mailbox.address:
            return RunReport(_label(mode, dry_run), EXIT_AUTH, counts, error="wrong_account")
        message_ids = gmail.messages_matching(query.strip())
        if len(message_ids) > limit:
            return RunReport(_label(mode, dry_run), EXIT_CONFIG, counts, error="too_many_matches")
        names = _LabelNames(gmail)
        for message_id in message_ids:
            _capture_one(message_id, db=db, gmail=gmail, store=store, mailbox=mailbox,
                         names=names, dry_run=dry_run, counts=counts)
        return RunReport(_label(mode, dry_run), EXIT_OK, counts)
    except GmailAuthError as exc:
        # A backfill never revokes the mailbox: the next cron run sees the same answer and does.
        return RunReport(_label(mode, dry_run), EXIT_AUTH, counts, error=exc.kind)
    except Exception as exc:  # noqa: BLE001 — a code or a class, never the text
        return RunReport(_label(mode, dry_run), EXIT_FAILED, counts, error=failure_code(exc))


def _init(db: SyncDb, gmail: GmailSource, store: EmlStore, mailbox: Mailbox, dry_run: bool,
          counts: RunCounts) -> RunReport:
    """Owner-run, once (spec §4): the baseline, nothing else. Refuses a mailbox already authorized,
    so a forgotten `--init` in the cron command fails every run loudly instead of syncing nothing."""
    if mailbox.authorization_state == "authorized":
        return RunReport("already_initialized", EXIT_CONFIG, counts)
    profile = gmail.profile()
    if profile.email_address != mailbox.address:
        return RunReport("wrong_account", EXIT_AUTH, counts)
    store.check()
    if dry_run:
        return RunReport("init_dry_run", EXIT_OK, counts)
    outcome = db.authorize(mailbox.id, baseline_history_id=profile.history_id, scopes=[READONLY_SCOPE])
    return RunReport(f"init_{outcome}", EXIT_OK, counts)


def _count_unparsed(counts: RunCounts, reason: str) -> None:
    if reason == "too_large":
        counts.too_large += 1
    else:
        counts.parse_failed += 1


def _own_fault(exc: Exception) -> bool:
    """Is this failure about the message's own content, so that no retry can fix it? Only then may it
    be counted towards giving the message up. Gmail, Storage, the network and the database being down
    or refusing are never the message's fault: the run fails and the cursor stays, however long it
    lasts, so an outage cannot make real mail `unreadable`. Nor is running out of memory (the cap keeps
    a message small; the shortage is the machine's). A value the database refuses is its fault."""
    if isinstance(exc, (GmailError, StorageError, OSError, MemoryError)):
        return False
    return isinstance(exc, psycopg.DataError) or not isinstance(exc, psycopg.Error)


def _give_up(message_id: str, *, db: SyncDb, gmail: GmailSource, mailbox: Mailbox,
             names: _LabelNames, counts: RunCounts, now: Callable[[], datetime]) -> bool:
    """Count this run's failure of `message_id`; after `GIVE_UP_RUNS` runs (over `GIVE_UP_AFTER`)
    keep it as `parse_failed`/`unreadable` and return True so the window goes on. Otherwise False:
    the caller re-raises, the run fails and the cursor stays (as before). Same-run neighbours are
    never reached, so one bad message cannot make others count."""
    at = now()
    failed_runs, first = db.note_failure(mailbox.id, message_id, at)
    if failed_runs < GIVE_UP_RUNS or at - first < GIVE_UP_AFTER:
        return False
    try:  # best effort: the failure may be this very call
        meta = gmail.metadata(message_id)
        headers, labels, thread, date_ms = meta.headers, meta.label_ids, meta.thread_id, meta.internal_date_ms
    except Exception:  # noqa: BLE001
        headers, labels, thread, date_ms = {}, (), None, 0
    try:
        label_names = names.get()
    except Exception:  # noqa: BLE001
        label_names = {}
    row = unparsed_message(
        gmail_message_id=message_id, gmail_thread_id=thread, label_ids=labels,
        label_names=label_names, internal_date_ms=date_ms, headers=headers,
        mailbox_address=mailbox.address, reason="unreadable",
    )
    if db.record_unparsed(row, mailbox_id=mailbox.id, eml_path=None, eml_sha256=None, size_bytes=None):
        counts.parse_failed += 1
    db.clear_failure(mailbox.id, message_id)
    return True


def _capture_one(message_id: str, *, db: SyncDb, gmail: GmailSource, store: EmlStore,
                 mailbox: Mailbox, names: _LabelNames, dry_run: bool, counts: RunCounts,
                 known: set[str] | None = None) -> None:
    counts.seen += 1
    if (message_id in known) if known is not None else db.message_exists(mailbox.id, message_id):
        counts.duplicates += 1
        return
    try:
        meta = gmail.metadata(message_id)
    except GmailNotFound:  # a draft saved over, or a message deleted before this run reached it
        counts.gone += 1
        return
    skip = intake_skip_reason(meta.label_ids, meta.headers.get("from"), meta.headers.get("subject"))
    if skip is not None:
        setattr(counts, f"skipped_{skip}", getattr(counts, f"skipped_{skip}") + 1)
        return

    def unparsed(reason: str, eml_path: str | None, digest: str | None, size: int) -> None:
        """Kept as `parse_failed` with its reason, `.eml` when there is one, and no evidence."""
        if not dry_run:
            row = unparsed_message(
                gmail_message_id=message_id, gmail_thread_id=meta.thread_id,
                label_ids=meta.label_ids, label_names=names.get(),
                internal_date_ms=meta.internal_date_ms, headers=meta.headers,
                mailbox_address=mailbox.address, reason=reason,
            )
            if not db.record_unparsed(row, mailbox_id=mailbox.id, eml_path=eml_path,
                                      eml_sha256=digest, size_bytes=size):
                counts.duplicates += 1
                return
        _count_unparsed(counts, reason)

    if meta.size_estimate > MAX_RAW_BYTES:
        unparsed("too_large", None, None, meta.size_estimate)
        return
    try:
        raw = gmail.raw(message_id)
    except GmailNotFound:
        counts.gone += 1
        return
    if len(raw.raw) > MAX_RAW_BYTES:
        # The cap is enforced on the real bytes: Gmail's estimate can be low. Kept without a body.
        unparsed("too_large", None, None, len(raw.raw))
        return
    digest = hashlib.sha256(raw.raw).hexdigest()
    label_ids = raw.label_ids or meta.label_ids
    try:
        capture: Capture | None = build_capture(
            raw.raw, gmail_message_id=message_id, gmail_thread_id=raw.thread_id or meta.thread_id,
            label_ids=label_ids, label_names=names.get(),
            internal_date_ms=raw.internal_date_ms or meta.internal_date_ms,
            mailbox_address=mailbox.address,
        )
        reason = ""
    except ParseFailed as exc:
        capture, reason = None, exc.code
    if dry_run:
        if capture is None:
            _count_unparsed(counts, reason)
        else:
            counts.stored += 1
            counts.bulk_sends += int(capture.is_bulk_send)
        return
    key = eml_key(mailbox.address, meta.internal_date_ms, message_id)
    try:
        store.put_if_absent(key, raw.raw)
    except StorageTooLarge:
        # The message is at or under the cap (checked on its real bytes above), so Storage's limit is wrong:
        # a bucket limit set too low must fail loudly and hold the cursor, not strip evidence.
        raise StorageError("storage_too_large_below_cap") from None
    eml_path = f"{BUCKET}/{key}"
    if capture is None:
        unparsed(reason, eml_path, digest, len(raw.raw))
        return
    outcome = db.record(capture, mailbox_id=mailbox.id, eml_path=eml_path, eml_sha256=digest,
                        size_bytes=len(raw.raw))
    if not outcome.new_message:
        counts.duplicates += 1
        return
    counts.stored += 1
    counts.bulk_sends += int(capture.is_bulk_send)
    counts.evidence += int(outcome.evidence_created)
