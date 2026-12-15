"""Finanzas reads cost one database round trip per statement: «Hoy» and «Ventas» must not grow with the won cases. Invented data."""

from __future__ import annotations

from datetime import date

import psycopg
import pytest

from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

TODAY = date(2026, 12, 7)


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


class _Counting(psycopg.Cursor):
    statements = 0

    def execute(self, *a, **kw):
        type(self).statements += 1
        return super().execute(*a, **kw)


def _count(dsn: str, read) -> tuple[int, int]:
    """(statements, connections) one read executes."""
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    connects = [0]

    def connect(*a, **kw):
        connects[0] += 1
        return psycopg.connect(*a, cursor_factory=_Counting, **kw)

    _Counting.statements = 0
    read(FinanceReadRepository(connect, dsn, clock=lambda: TODAY))
    return _Counting.statements, connects[0]


def _add_old_owed_cases(db: str, first_folio: int, n: int) -> None:
    """`n` cases won long ago whose factura is still unpaid: «le deben» needs each one's ficha."""
    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set session_replication_role = replica")
    cur.execute("set role origenlab_owner")
    cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                "(gen_random_uuid(), 'q-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') returning id")
    [(operator_id,)] = cur.fetchall()
    cur.execute("insert into crm.organization (kind, name, confirmation) values ('customer', 'Instituto Fila Ficticio', 'confirmed') returning id")
    [(org_id,)] = cur.fetchall()
    for i in range(n):
        folio = first_folio + i
        cur.execute("insert into crm.opportunity (title, stage, owner_operator_id, organization_id) values (%s, 'quoting', %s, %s) returning id",
                    (f"Caso viejo {folio}", operator_id, org_id))
        [(case_id,)] = cur.fetchall()
        cur.execute("insert into crm.quote (opportunity_id, quote_number, number_origin) values (%s, %s, 'printed_historical') returning id",
                    (case_id, f"0{folio}-26"))
        [(quote_id,)] = cur.fetchall()
        cur.execute("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                    "('gmail_message', %s, '{}'::jsonb, 'pending') returning id", (f"gmail_message:fila-{folio}",))
        [(mail_id,)] = cur.fetchall()
        cur.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, origin_source_record_id, "
                    "quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', 'historical_import', %s, now(), %s, 'CLP', 0.19, 100000)",
                    (quote_id, "b" * 64, mail_id))
        cur.execute("update crm.opportunity set stage = 'won', closed_at = '2026-05-01 15:00+00', won_quote_id = %s, won_revision_no = 1 "
                    "where id = %s", (quote_id, case_id))
        cur.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount, "
                    "opportunity_id, case_link) values (33, %s, '2026-05-02', '76000000-1', 'CLIENTE FICTICIO SPA', 100000, 19000, 119000, %s, 'operator')",
                    (folio, case_id))


@needs_db
def test_hoy_and_ventas_statements_do_not_grow_with_the_won_cases(db) -> None:
    from origenlab_api.v2.finance.hoy import read_hoy
    from origenlab_api.v2.finance.ocs import read_ocs

    dsn = runtime_dsn(db)
    _add_old_owed_cases(db, 987401, 2)
    hoy2, ocs2 = _count(dsn, read_hoy), _count(dsn, read_ocs)
    _add_old_owed_cases(db, 987501, 4)
    hoy6, ocs6 = _count(dsn, read_hoy), _count(dsn, read_ocs)
    msg = f"(statements, connections) with 2 and 6 old cases: hoy {hoy2} {hoy6}, ocs {ocs2} {ocs6}"
    assert hoy6 == hoy2 and ocs6 == ocs2, msg
    assert hoy6[1] == 1 and ocs6[1] == 1, msg  # one connection per request


@needs_db
def test_reparto_loads_every_paid_case_at_once_on_one_connection(db) -> None:
    from origenlab_api.v2.finance.reparto import read_reparto

    dsn = runtime_dsn(db)
    owner = psycopg.connect(db, autocommit=True)
    owner.execute("set role origenlab_owner")
    paid = "update crm.invoice set paid_on = '2026-05-10' where folio between %s and %s"
    _add_old_owed_cases(db, 987601, 2)
    owner.execute(paid, (987601, 987602))
    two = _count(dsn, lambda repo: read_reparto(repo, "2026-05"))
    _add_old_owed_cases(db, 987701, 4)
    owner.execute(paid, (987701, 987704))
    six = _count(dsn, lambda repo: read_reparto(repo, "2026-05"))
    assert six == two and six[1] == 1, f"(statements, connections) with 2 and 6 paid cases: {two} {six}"


@needs_db
def test_read_only_batch_is_one_round_trip_read_only_and_leaves_the_connection_clean(db) -> None:
    from origenlab_api.v2.connection_pool import read_only_batch

    with psycopg.connect(runtime_dsn(db)) as conn:
        [(names, rows)] = read_only_batch(conn, 5000, [("select %s::int as n, current_setting('transaction_read_only') as ro", (7,))])
        assert (names, rows) == (["n", "ro"], [(7, "on")])
        assert conn.autocommit is False and conn.info.transaction_status == psycopg.pq.TransactionStatus.IDLE
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            read_only_batch(conn, 5000, [("create temp table t_nope (x int)", None)])
        with pytest.raises(psycopg.errors.QueryCanceled):
            read_only_batch(conn, 50, [("select pg_sleep(1)", None)])
        assert conn.autocommit is False and conn.info.transaction_status == psycopg.pq.TransactionStatus.IDLE
        conn.execute("select 1")  # still usable, and a normal transaction again
        assert conn.execute("show transaction_read_only").fetchone() == ("off",)


@needs_db
def test_one_connection_shares_one_snapshot_and_leaves_the_connection_clean(db) -> None:
    import contextlib

    from origenlab_api.v2.finance.reads import FinanceReadRepository

    idle = psycopg.pq.TransactionStatus.IDLE
    with psycopg.connect(runtime_dsn(db)) as conn:
        repo = FinanceReadRepository(lambda dsn, autocommit=False: contextlib.nullcontext(conn), "ignored")

        def clean() -> None:
            assert conn.autocommit is False and conn.info.transaction_status == idle
            assert conn.execute("show transaction_read_only").fetchone() == ("off",)  # a normal transaction again
            conn.rollback()

        with repo.one_connection():  # the `begin` rides with the first batch, the `rollback` with the last
            [[a]] = repo._batch([("select txid_current_snapshot()::text as s, current_setting('transaction_read_only') as ro", None)], last=False)
            [[b]] = repo._batch([("select txid_current_snapshot()::text as s, current_setting('statement_timeout') as t", None)])
            assert a["s"] == b["s"] and a["ro"] == "on" and b["t"] == "30s"
            assert conn.info.transaction_status == idle
            with pytest.raises(RuntimeError):
                repo._batch([("select 1", None)])
        clean()
        with repo.one_connection():  # a read that never says `last`: the exit rolls it back
            repo._batch([("select 1 as n", None)], last=False)
        clean()
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):  # a failed statement: the same error, and nothing left open
            with repo.one_connection():
                repo._batch([("select 1 as n", None)], last=False)
                repo._batch([("create temp table t_nope (x int)", None)])
        clean()
        with pytest.raises(psycopg.errors.QueryCanceled):
            repo2 = FinanceReadRepository(lambda dsn, autocommit=False: contextlib.nullcontext(conn), "ignored", statement_timeout_ms=50)
            with repo2.one_connection():
                repo2._batch([("select pg_sleep(1)", None)])
        clean()
