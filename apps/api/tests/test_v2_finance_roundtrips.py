"""Every Finanzas read: its JSON on a seeded database is byte-identical to the golden file, and it costs at most
the round trips below. A round trip = one statement outside a pipeline, one pipeline block, one commit/rollback.
Invented data. Regenerate the golden only on purpose: `UPDATE_GOLDEN=1 pytest tests/test_v2_finance_roundtrips.py`."""

from __future__ import annotations

import json
import os
import pathlib
import re
from datetime import date
from typing import Any

import psycopg
import pytest
from pydantic import TypeAdapter

from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

TODAY = date(2026, 12, 7)
GOLDEN = pathlib.Path(__file__).with_name("golden_finance_reads.json")
_STAMP = re.compile(r"\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d\.\d+\+00(?::00)?")  # created_at / updated_at: the seeding moment
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


class _Cur(psycopg.Cursor):
    def execute(self, *a, **kw):
        c = self.connection
        if c.pgconn.pipeline_status == psycopg.pq.PipelineStatus.OFF:
            c.trips += 1 + (not c.autocommit and c.info.transaction_status == psycopg.pq.TransactionStatus.IDLE)  # implicit BEGIN
        return super().execute(*a, **kw)


class _Conn(psycopg.Connection):
    trips = 0

    def pipeline(self):
        self.trips += 1
        return super().pipeline()

    def rollback(self):
        self.trips += self.info.transaction_status != psycopg.pq.TransactionStatus.IDLE
        return super().rollback()

    def commit(self):
        self.trips += self.info.transaction_status != psycopg.pq.TransactionStatus.IDLE
        return super().commit()


class Counted:
    """A `connect` for `FinanceReadRepository` that adds up the round trips of everything it opens."""
    def __init__(self) -> None:
        self.conns: list[_Conn] = []

    def __call__(self, *a, **kw):
        conn = _Conn.connect(*a, cursor_factory=_Cur, **kw)
        conn.trips = 0
        self.conns.append(conn)
        return conn

    @property
    def trips(self) -> int:
        return sum(c.trips for c in self.conns)


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


def _seed(db: str) -> dict[str, str]:
    owner = psycopg.connect(db, autocommit=True)
    cur = owner.cursor()
    cur.execute("set session_replication_role = replica")
    cur.execute("set role origenlab_owner")

    def one(sql: str, *p: Any) -> str:
        cur.execute(sql, p)
        return str(cur.fetchone()[0])

    op = one("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
             "(gen_random_uuid(), 'rt-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') returning id")
    org = one("insert into crm.organization (kind, name, confirmation) values ('customer', 'Instituto Ruta Ficticio', 'confirmed') returning id")
    cases: dict[str, str] = {}

    def won(tag: str, net: int, closed: str, terms: str | None) -> str:
        case = one("insert into crm.opportunity (title, stage, payment_terms, owner_operator_id, organization_id) values (%s, 'quoting', %s, %s, %s) returning id",
                   f"Caso ruta {tag}", terms, op, org)
        quote = one("insert into crm.quote (opportunity_id, quote_number, number_origin) values (%s, %s, 'printed_historical') returning id",
                    case, f"0981{tag}-26")
        mail = one("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                   "('gmail_message', %s, '{}'::jsonb, 'pending') returning id", f"gmail_message:ruta-{tag}")
        cur.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, origin_source_record_id, "
                    "quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', 'historical_import', %s, '2026-11-01 12:00+00', %s, 'CLP', 0.19, %s)",
                    (quote, "b" * 64, mail, net))
        cur.execute("update crm.opportunity set stage = 'won', closed_at = %s, won_quote_id = %s, won_revision_no = 1 where id = %s",
                    (closed, quote, case))
        cases[tag] = case
        return case

    def invoice(case: str, folio: int, issued: str, net: int, paid_on: str | None = None) -> None:
        inv = one("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, net_amount, vat_amount, total_amount, "
                  "opportunity_id, case_link, paid_on) values (33, %s, %s, '76000000-1', 'CLIENTE RUTA SPA', %s, %s, %s, %s, 'operator', %s) returning id",
                  folio, issued, net, round(net * 0.19), round(net * 1.19), case, paid_on)
        if paid_on:
            cur.execute("insert into crm.invoice_payment (invoice_id, paid_on, amount, recorded_by_operator_id) values (%s, %s, %s, %s)",
                        (inv, paid_on, round(net * 1.19), op))

    a = won("a", 2_000_000, "2026-12-01 15:00+00", "anticipo_50_factura_30")
    invoice(a, 987801, "2026-12-02", 1_000_000)
    b = won("b", 800_000, "2026-11-10 15:00+00", None)
    invoice(b, 987802, "2026-11-12", 800_000, paid_on="2026-12-03")
    c = won("c", 500_000, "2026-05-01 15:00+00", None)
    invoice(c, 987803, "2026-05-02", 500_000)
    cur.execute("update crm.opportunity set advance_received_on = '2026-12-04', advance_received_clp = 300000 where id = %s", (a,))
    cur.execute("insert into crm.supplier_order (id, supplier_name, ordered_on, amount_original, currency, amount_clp, opportunity_id) values "
                "('00000000-0000-4000-8000-000000000001', 'Proveedor Ruta Uno', '2026-12-02', 400000, 'CLP', 400000, %s), "
                "(gen_random_uuid(), 'Proveedor Ruta Dos', '2026-11-15', 300, 'USD', 270000, %s), "
                "(gen_random_uuid(), 'Proveedor Ruta Tres', '2026-12-03', 90000, 'CLP', 90000, null)", (a, b))
    cur.execute("update crm.supplier_order set paid_on = '2026-11-20' where supplier_name = 'Proveedor Ruta Dos'")
    cur.execute("insert into crm.expense (month, spent_on, category, amount_clp, paid_by) values ('2026-12-01', '2026-12-01', 'otros', 25000, 'partner_b'), "
                "('2026-12-01', '2026-12-04', 'arriendo', 875000, 'partner_a')")  # distinct days: a tie has no fixed order
    cur.execute("insert into crm.expense (month, category, amount_clp, paid_by, removed_at, remove_reason, removed_by_operator_id) values "
                "('2026-12-01', 'otros', 12000, 'partner_a', '2026-12-05 12:00+00', 'duplicado', %s)", (op,))
    exp = one("select id from crm.expense where category = 'otros' and amount_clp = 25000")
    cur.execute("insert into crm.domain_event (aggregate_kind, aggregate_id, seq, event_type, payload_version, payload, actor_kind, actor_operator_id) values "
                "('expense', %s, 1, 'expense.created', 1, '{\"category\": \"otros\", \"amount_clp\": 25000}'::jsonb, 'operator', %s), "
                "('row_payment', gen_random_uuid(), 1, 'row_payment.added', 1, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object("
                "'subject_kind', 'expense', 'subject_id', %s::text))), 'operator', %s)", (exp, op, exp, op))
    cur.execute("insert into crm.tax_period (period, ppm_rate) values ('2026-11-01', 0.0025)")
    cur.execute("insert into crm.partner_rule (valid_from, rule_name, arriendo_clp, split_pct, set_by_operator_id) values ('2026-01-01', 'actual_50_50', 875000, 0.5, %s)", (op,))
    cur.execute("insert into crm.purchase_document (id, doc_type, supplier_rut, supplier_name, folio, issued_on, net_amount, vat_recoverable, classification, total_amount, source_file_sha256) "
                "values ('ffffffff-ffff-4fff-8fff-ffffffffffff', 33, '77000000-7', 'Proveedor Ruta Uno', 4001, '2026-12-02', 100000, 19000, 'mercaderia', 119000, repeat('0', 64))")
    cur.execute("insert into platform.command_receipt (operator_id, idempotency_key, command_name, request_digest, status, response_status, completed_at) "
                "values (%s, 'rt-key', 'import_sii_giros', repeat('a', 64), 'completed', 200, '2026-12-06 12:00+00')", (op,))
    return cases


def _sheets(xlsx: bytes) -> dict[str, Any]:
    """The workbook's cells (its bytes carry the save time)."""
    import io

    from openpyxl import load_workbook

    sheets = {ws.title: [list(row) for row in ws.iter_rows(values_only=True)] for ws in load_workbook(io.BytesIO(xlsx)).worksheets}
    sheets["Registro"] = [[row[0] and "<now>", *row[1:]] for row in sheets["Registro"]]  # «Cuándo»: the seeding moment
    sheets = {k: sorted(v, key=repr) for k, v in sheets.items()}  # a tie in the sort (two expenses of one day) has no fixed order
    return sheets


def _reads(cases: dict[str, str]) -> dict[str, Any]:
    from origenlab_api.v2.finance.hoy import read_hoy
    from origenlab_api.v2.finance.importaciones import read_importaciones
    from origenlab_api.v2.finance.iva import read_iva
    from origenlab_api.v2.finance.ocs import read_ocs
    from origenlab_api.v2.finance.reparto import read_reparto
    from origenlab_api.v2.finance.venta import read_venta, read_ventas
    from origenlab_api.v2.finance.export import read_export
    from origenlab_api.v2.finance.gastos import read_compras, read_gastos, read_separar_candidatos
    from origenlab_api.v2.finance.mi_plata import read_mi_plata
    from origenlab_api.v2.finance.caja import read_caja
    from origenlab_api.v2.finance.registro import read_quitadas, read_registro
    from origenlab_api.v2.finance.ventas_facturas import read_facturas_venta
    from origenlab_api.v2.invoices.reads import InvoiceReadRepository

    return {
        "hoy": read_hoy, "resumen": lambda r: r.resumen(), "mes": lambda r: r.mes(), "calendario": lambda r: r.calendario(),
        "pronostico": lambda r: r.pronostico(), "iva": read_iva, "ventas": read_ventas,
        "venta": lambda r: read_venta(r, cases["a"]), "reparto": lambda r: read_reparto(r, "2026-12"),
        "expenses": lambda r: r.expenses(month="2026-12-01"), "supplier-orders": lambda r: r.supplier_orders(),
        "ocs": read_ocs, "importaciones": read_importaciones, "settings": lambda r: r.settings(),
        "invoices": lambda r: InvoiceReadRepository(r._connect, r._dsn, clock=r._clock).list(),
        "mi-plata": lambda r: read_mi_plata(r, None), "mi-plata-mes": lambda r: read_mi_plata(r, "2026-12"),
        "gastos": lambda r: read_gastos(r, None), "compras": lambda r: read_compras(r, None),
        "facturas-venta": lambda r: read_facturas_venta(r, None), "registro": lambda r: read_registro(r, None, None, 200),
        "quitadas": read_quitadas, "caja": lambda r: read_caja(r, None), "separar-candidatos": read_separar_candidatos,
        "export": lambda r: _sheets(read_export(r, None)),
    }


#: the most round trips each read may cost
BUDGET = {"hoy": 2, "resumen": 1, "mes": 1, "calendario": 1, "pronostico": 1, "iva": 1, "ventas": 1, "venta": 1, "reparto": 2,
          "expenses": 1, "supplier-orders": 1, "ocs": 1, "importaciones": 1, "settings": 1, "invoices": 1,
          "mi-plata": 2, "mi-plata-mes": 2, "gastos": 1, "compras": 1, "facturas-venta": 1, "registro": 1, "quitadas": 1, "caja": 1, "separar-candidatos": 1, "export": 2}


def _normal(out: Any, ids: dict[str, str]) -> str:
    text = json.dumps(TypeAdapter(Any).dump_python(out, mode="json"), sort_keys=True, ensure_ascii=False, indent=1, default=str)
    text = _STAMP.sub("<now>", text)
    return _UUID.sub(lambda m: ids.setdefault(m.group(0), f"id{len(ids) + 1}"), text)


@needs_db
def test_every_finance_read_is_byte_identical_and_within_its_round_trips(db) -> None:
    from origenlab_api.v2.finance.reads import FinanceReadRepository

    cases = _seed(db)
    golden: dict[str, str] = {}
    trips: dict[str, int] = {}
    for name, read in _reads(cases).items():
        golden[name] = _normal(read(FinanceReadRepository(psycopg.connect, runtime_dsn(db), clock=lambda: TODAY)), {})
        counted = Counted()  # the real clock: what a request pays, the day of the database included
        read(FinanceReadRepository(counted, runtime_dsn(db), clock=None))
        trips[name] = counted.trips
    print("ROUND TRIPS", json.dumps(trips))
    if os.environ.get("UPDATE_GOLDEN"):
        GOLDEN.write_text(json.dumps(golden, sort_keys=True, indent=1, ensure_ascii=False) + "\n")
    expected = json.loads(GOLDEN.read_text())
    assert {k: v for k, v in golden.items() if v != expected[k]} == {}, "a read's JSON changed"
    assert {k: n for k, n in trips.items() if n > BUDGET[k]} == {}, f"round trips over budget: {trips}"


#: a command's round trips: claim + write + event + receipt + commit, with BEGIN and the timeout sent as one
COMMAND_BUDGET = 5


@needs_db
def test_a_finance_command_costs_few_round_trips_and_a_replay_returns_the_same_answer(db) -> None:
    from origenlab_api.v2.commands import request_digest
    from origenlab_api.v2.finance.commands import UPSERT_EXPENSE, UpsertExpenseBody, validated_finance
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.identity import OperatorIdentity

    owner = psycopg.connect(db, autocommit=True)
    owner.execute("set role origenlab_owner")
    [(op,)] = owner.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) values "
                            "(gen_random_uuid(), 'cmd-' || gen_random_uuid() || '@example.test', 'Admin Ficticia', 'admin', 'active') "
                            "returning id::text").fetchall()
    operator = OperatorIdentity(operator_id=op, email_norm="admin@example.test", display_name="Admin Ficticia", role="admin", status="active")
    body = UpsertExpenseBody(month=date(2026, 12, 1), category="servidores", amount_clp=45000, paid_by="sebastian", note="hosting")
    counted = Counted()
    repo = FinanceCommandRepository(counted, runtime_dsn(db))

    def run(key: str) -> dict[str, Any]:
        return repo.execute(command_name=UPSERT_EXPENSE, operator=operator, fields=validated_finance(UPSERT_EXPENSE, body),
                            idempotency_key=key, digest=request_digest(UPSERT_EXPENSE, body))

    first = run("rt-cmd-1")
    written = counted.trips
    again = run("rt-cmd-1")
    assert again["replayed"] is True and again["expense_id"] == first["expense_id"]
    assert written <= COMMAND_BUDGET, f"a command cost {written} round trips"
    assert owner.execute("select count(*) from crm.expense where amount_clp = 45000 and category = 'servidores'").fetchone() == (1,)
    assert owner.execute("select count(*) from crm.domain_event where aggregate_kind = 'expense' and aggregate_id = %s",
                         (first["expense_id"],)).fetchone() == (1,)
