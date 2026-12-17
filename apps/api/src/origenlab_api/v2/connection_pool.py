"""Process-wide psycopg3 connection pool for the V2 database.

Shape-compatible with ``psycopg.connect``: every V2 repository receives a callable
with the same ``connect(dsn, autocommit=False)`` context-manager signature and
never knows it is talking to a pool.

Session-state safety
--------------------
All ``SET`` statements used by V2 repositories are either transaction-level
(``SET TRANSACTION READ ONLY``, ``SET TRANSACTION ISOLATION LEVEL …``) or
transaction-local (``SET LOCAL statement_timeout``).  Both variants are reset
when the transaction ends (commit or rollback).  Like the ``psycopg.connect``
context it replaces, leaving the block commits an open transaction (rolls it back
on an exception), and the pool resets any connection still in a transaction
before reuse, so no session state leaks between requests.

Startup safety
--------------
The pool is opened with ``wait=False``: the background maintenance thread
starts without blocking.  If the database is unreachable at boot the pool
starts empty and the first request fails per-request, exactly as it does
today without a pool.
"""
from __future__ import annotations

import threading
import time
import weakref
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg_pool
from psycopg.pq import TransactionStatus

from origenlab_api.query_counter import CountingCursor

#: A connection handed back this recently is trusted without a liveness probe. The probe is a
#: full round trip to the database's region (~180 ms from Oregon to São Paulo), and a page load
#: checks out ten connections in a burst; only one idle longer than this is probed first.
RECENT_USE_SECONDS = 30.0


class V2ConnectionPool:
    """Wraps ``psycopg_pool.ConnectionPool`` with the repositories' ``connect`` API.

    Usage (in ``main.py``)::

        pool = V2ConnectionPool(target.dsn, connect_kwargs=target.connect_options)
        connect = pool.connect       # drop-in replacement for psycopg.connect
        app.state.v2_pool = pool
        # … pass connect to every repository …

    The ``dsn`` accepted by :meth:`connect` is ignored at call time — it is
    present only so the signature matches ``psycopg.connect``.  The pool was
    initialised with the validated, TLS-bound DSN.
    """

    def __init__(
        self,
        dsn: str,
        *,
        min_size: int = 1,
        max_size: int = 4,
        connect_kwargs: dict[str, Any] | None = None,
        max_idle: float = 300.0,
        max_lifetime: float = 3600.0,
    ) -> None:
        self._returned_at = weakref.WeakKeyDictionary()
        kwargs: dict[str, Any] = dict(connect_kwargs or {})
        # Repositories always open connections with autocommit=False; enforce it.
        kwargs["autocommit"] = False
        # Per-request query counting: wire in the counting cursor factory so every
        # execute increments the request's ContextVar counter.  Caller-supplied
        # cursor_factory (uncommon) is preserved via setdefault.
        if CountingCursor is not None:
            kwargs.setdefault("cursor_factory", CountingCursor)
        # Kept separately so connect_options is inspectable without accessing pool internals.
        self._connect_options: dict[str, Any] = dict(kwargs)
        self._pool = psycopg_pool.ConnectionPool(
            conninfo=dsn,
            min_size=min_size,
            max_size=max_size,
            kwargs=kwargs,
            max_idle=max_idle,
            max_lifetime=max_lifetime,
            check=self._check_if_idle,
            reset=self._mark_returned,
            open=False,  # opened from the app lifespan, or on first use
        )
        self._open_lock = threading.Lock()
        self._opened = False

    # When each pooled connection was last handed back. Weak keys: a connection the pool
    # discards is forgotten with it.
    _returned_at: "weakref.WeakKeyDictionary[Any, float]"

    def _mark_returned(self, conn: Any) -> None:
        self._returned_at[conn] = time.monotonic()

    def _check_if_idle(self, conn: Any) -> None:
        """Probe a connection before reuse only if it sat idle; raising discards it."""
        returned = self._returned_at.get(conn)
        if returned is not None and time.monotonic() - returned < RECENT_USE_SECONDS:
            return
        psycopg_pool.ConnectionPool.check_connection(conn)

    @property
    def connect_options(self) -> dict[str, Any]:
        """The connect kwargs this pool passes to every new connection (includes TLS options).

        Exposed so tests and operators can confirm that TLS is wired without
        accessing ``psycopg_pool`` internals.
        """
        return dict(self._connect_options)

    def open(self) -> None:
        """Start pool maintenance without blocking for ``min_size`` connections.

        Called once from the FastAPI lifespan.  If the database is unreachable,
        the background thread retries silently; requests fail normally until
        connectivity is restored.
        """
        with self._open_lock:
            if not self._opened:
                self._pool.open(wait=False)
                self._opened = True

    def close(self) -> None:
        """Drain and shut down the pool.  Called from the FastAPI lifespan."""
        self._pool.close()

    def connect(self, dsn: str, *, autocommit: bool = False) -> Any:
        """Return a context manager that yields a pooled connection.

        Matches the ``psycopg.connect`` call signature:

        * ``dsn`` is accepted for API compatibility and ignored.
        * ``autocommit`` must be ``False`` (the only supported value).

        On exit an open transaction is committed (rolled back on an exception),
        exactly as with ``psycopg.connect``'s context; every repository already
        commits or rolls back explicitly.
        """
        if autocommit:
            raise ValueError(
                "V2ConnectionPool.connect: autocommit=True is not supported; "
                "every V2 repository uses explicit commit/rollback"
            )
        # The lifespan normally opens the pool; anything that builds the app without running it
        # (a TestClient outside `with`, a script) opens it here, on first use. Idempotent.
        if not self._opened:
            with self._open_lock:
                if not self._opened:
                    self._pool.open(wait=False)
                    self._opened = True
        return self._pool.connection()


@contextmanager
def read_only_transaction(conn: Any, statement_timeout_ms: int) -> Iterator[Any]:
    """Yield a cursor in `begin read only` + `set local statement_timeout`, rolled back on exit.

    One round trip to open it: psycopg sends its own BEGIN as a separate round trip (even inside a pipeline), so
    autocommit is switched on, a client-side flag with no I/O, only to open the transaction by hand together
    with the setting, and switched off again before the connection goes back to the pool.
    """
    conn.autocommit = True
    try:
        with conn.cursor() as cur:
            cur.execute(f"begin isolation level repeatable read read only; set local statement_timeout = {int(statement_timeout_ms)}")
            try:
                yield cur
            finally:
                conn.rollback()
    finally:
        if not conn.closed:
            conn.autocommit = False


def read_only_batch(conn: Any, statement_timeout_ms: int, queries: list[tuple[str, Any]]) -> list[tuple[list[str], list[Any]]]:
    """`begin` (repeatable read, read only: ONE snapshot for every statement), the timeout, every query and `rollback`, sent as one pipeline: ONE round trip in all.

    Returns `(column names, rows)` per query. Use it for a read whose statements are known up front;
    `read_only_transaction` is the one for a read that decides its next statement from the last result.
    """
    conn.autocommit = True
    try:
        return pipelined_read(conn, statement_timeout_ms, queries)
    finally:
        if not conn.closed:
            conn.autocommit = False


def pipelined_read(conn: Any, statement_timeout_ms: int, queries: list[tuple[str, Any]], *, begin: bool = True,
                   end: bool = True) -> list[tuple[list[str], list[Any]]]:
    """One pipeline (one round trip) of `queries`, with the `begin` + timeout in front when `begin` and the `rollback` behind when `end`.

    For a connection already in autocommit mode: a read in several batches sends `begin` with the first and
    `rollback` with the last, so all of them see one snapshot and the transaction costs no round trip of its own.
    A failed statement rolls the transaction back and re-raises."""
    cursors = []
    try:
        with conn.pipeline():
            if begin:
                conn.execute("begin isolation level repeatable read read only")
                conn.execute(f"set local statement_timeout = {int(statement_timeout_ms)}")
            cursors = [conn.execute(sql, params) for sql, params in queries]
            if end:
                conn.execute("rollback")
    except BaseException:
        if not conn.closed and conn.info.transaction_status != TransactionStatus.IDLE:
            conn.rollback()
        raise
    return [([d.name for d in c.description], c.fetchall()) for c in cursors]
