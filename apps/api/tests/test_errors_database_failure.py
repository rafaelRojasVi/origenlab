"""A read that fails in the database never answers with the driver's text, a path or a traceback: always `{error: {code, message}}`."""

from __future__ import annotations

import psycopg
import psycopg_pool
from fastapi.testclient import TestClient

from origenlab_api.main import create_app


def test_a_database_error_in_a_read_is_a_clean_internal_error() -> None:
    app = create_app()

    @app.get("/_boom")
    def boom() -> None:
        raise psycopg.errors.UndefinedColumn('column "x" does not exist\nTraceback (most recent call last):\n File "/home/someone/x.py", line 3')

    @app.get("/_boom_connection")
    def boom_connection() -> None:
        raise psycopg.OperationalError("connection failed: connection to server at 127.0.0.1, port 5433 failed: password=hunter2")

    client = TestClient(app, raise_server_exceptions=False)
    for path in ("/_boom", "/_boom_connection"):
        r = client.get(path)
        assert r.status_code == 500 and r.headers["content-type"].startswith("application/json")
        text = r.text.lower()
        assert not any(w in text for w in ("traceback", "psycopg", "hunter2", "/home/", "column", "connection"))
        assert set(r.json()["error"]) >= {"code", "message"} and r.json()["error"]["code"] == "internal_error"


def test_a_lock_wait_is_a_409_and_a_statement_timeout_a_503() -> None:
    app = create_app()

    @app.get("/_locked")
    def locked() -> None:
        raise psycopg.errors.LockNotAvailable("canceling statement due to lock timeout")

    @app.get("/_deadlock")
    def deadlock() -> None:
        raise psycopg.errors.DeadlockDetected("deadlock detected: Process 41 waits for ShareLock on /home/x")

    @app.get("/_slow")
    def slow() -> None:
        raise psycopg.errors.QueryCanceled("canceling statement due to statement timeout")

    @app.get("/_no_connection")
    def no_connection() -> None:
        raise psycopg_pool.PoolTimeout("couldn't get a connection after 30.00 sec")

    client = TestClient(app, raise_server_exceptions=False)
    for path, status, code in (("/_locked", 409, "database_busy"), ("/_deadlock", 409, "database_busy"),
                               ("/_slow", 503, "backend_unavailable"), ("/_no_connection", 503, "backend_unavailable")):
        r = client.get(path)
        assert (r.status_code, r.json()["error"]["code"]) == (status, code), path
        assert not any(w in r.text.lower() for w in ("traceback", "psycopg", "/home/", "canceling", "process 41", "30.00 sec"))


def test_a_mirror_read_that_fails_inside_the_connection_never_shows_the_driver_text(monkeypatch) -> None:
    from contextlib import contextmanager

    from origenlab_api.mirror import deps

    @contextmanager
    def fake_connection(url):  # noqa: ANN001
        yield object()

    monkeypatch.setattr(deps, "postgres_connection", fake_connection)
    monkeypatch.setattr(deps, "resolve_mirror_postgres_url", lambda s: "postgresql://u:pw@h/db")
    gen = deps.get_mirror_db_conn(type("R", (), {"state": type("S", (), {})()})(), None)
    next(gen)
    from fastapi import HTTPException

    try:
        gen.throw(psycopg.errors.UndefinedColumn('column "secret_col" does not exist in /home/x'))
    except HTTPException as exc:
        assert exc.status_code == 503 and exc.detail["code"] == "backend_unavailable" and "secret_col" not in str(exc.detail)
    else:
        raise AssertionError("expected a clean 503")
