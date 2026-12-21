"""add-note as a typed «Llamada»: the outcome and next step are `crm.note` columns.

The body shape is checked without a database (a bad request is a 422 before it reaches Postgres);
the stored row, the event and the three note read models are proven against the disposable
database as the real `origenlab_api` role. Every name is invented.
"""

from __future__ import annotations

import uuid

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from origenlab_api.v2.call_outcome import CALL_OUTCOMES, NOTE_KIND_LLAMADA
from origenlab_api.v2.commands import request_digest
from origenlab_api.v2.crm_authoring import V2CrmAuthoringRepository
from origenlab_api.v2.crm_authoring_routes import AddNoteBody, crm_authoring_router
from origenlab_api.v2.crm_workspace import CrmWorkspaceRepository
from origenlab_api.v2.identity import OperatorIdentity
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

SUBJECT = "00000000-0000-4000-8000-0000000000aa"


def _body(**over) -> dict:
    return {"subject_kind": "opportunity", "subject_id": SUBJECT, "body": "Hablé con el laboratorio.", **over}


# ───────────────────────────────────────────────────────────── the five outcomes ──


def test_the_six_outcomes_are_defined_once() -> None:
    assert CALL_OUTCOMES == ("contesto", "no_contesto", "buzon", "numero_malo", "reunion", "whatsapp")
    assert NOTE_KIND_LLAMADA == "llamada"


def test_dashboard_names_the_same_outcomes_as_the_api() -> None:
    """`callOutcome.ts` repeats these five values and the 500-character limit (it cannot import them)."""
    import re
    from pathlib import Path

    from origenlab_api.v2.call_outcome import CALL_NEXT_STEP_MAX

    ts = (Path(__file__).resolve().parents[2] / "dashboard/src/crm/callOutcome.ts").read_text(encoding="utf-8")
    block = re.search(r"export const CALL_OUTCOMES = \[(.*?)\] as const;", ts, re.S)
    assert block is not None
    assert re.findall(r'"([a-z_]+)"', block.group(1)) == list(CALL_OUTCOMES)
    limit = re.search(r"export const CALL_NEXT_STEP_MAX = (\d+);", ts)
    assert limit is not None and int(limit.group(1)) == CALL_NEXT_STEP_MAX


# ─────────────────────────────────────────────────────────────── body validation ──


@pytest.mark.parametrize("outcome", CALL_OUTCOMES)
def test_every_outcome_makes_a_valid_llamada(outcome: str) -> None:
    body = AddNoteBody(**_body(note_kind="llamada", call_outcome=outcome))
    assert (body.note_kind, body.call_outcome, body.call_next_step) == ("llamada", outcome, None)


def test_a_llamada_carries_its_next_step() -> None:
    body = AddNoteBody(**_body(note_kind="llamada", call_outcome="contesto",
                               call_next_step="Llamar la semana que viene"))
    assert body.call_next_step == "Llamar la semana que viene"


@pytest.mark.parametrize("blank", ["", "   ", "\n\t "])
def test_a_blank_next_step_is_none(blank: str) -> None:
    body = AddNoteBody(**_body(note_kind="llamada", call_outcome="buzon", call_next_step=blank))
    assert body.call_next_step is None


def test_an_ordinary_note_has_no_call_fields() -> None:
    body = AddNoteBody(**_body())
    assert (body.note_kind, body.call_outcome, body.call_next_step) == (None, None, None)


def test_an_outcome_without_a_kind_is_refused() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(call_outcome="contesto"))


def test_a_next_step_without_a_kind_is_refused() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(call_next_step="Llamar"))


def test_a_kind_without_an_outcome_is_refused() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada"))


def test_an_unknown_outcome_or_kind_is_refused() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="colgó"))
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="visita", call_outcome="contesto"))


def test_a_next_step_is_at_most_500_characters() -> None:
    AddNoteBody(**_body(note_kind="llamada", call_outcome="contesto", call_next_step="x" * 500))
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="contesto", call_next_step="x" * 501))


class _Stub:
    """Stands in for the repository: the route's job is validation and hand-over."""

    def __init__(self) -> None:
        self.fields: dict | None = None

    def execute(self, **kwargs) -> dict:
        self.fields = kwargs["fields"]
        return {"ok": True, "note_id": str(uuid.uuid4()), "version": 1}


def _client() -> tuple[_Stub, TestClient]:
    from origenlab_api.v2 import command_routes

    stub = _Stub()
    app = FastAPI()
    app.include_router(crm_authoring_router)
    app.state.crm_authoring_repository = stub
    operator = OperatorIdentity(operator_id="00000000-0000-4000-8000-000000000001", email_norm="op@example.test",
                                display_name="Op", role="sales", status="active")
    app.dependency_overrides[command_routes.deciding_operator] = lambda: operator
    return stub, TestClient(app)


def _post(client: TestClient, body: dict):
    return client.post("/v2/commands/add-note", json=body, headers={"Idempotency-Key": uuid.uuid4().hex})


@pytest.mark.parametrize("bad", [
    {"call_outcome": "contesto"},
    {"note_kind": "llamada"},
    {"note_kind": "llamada", "call_outcome": "colgó"},
    {"note_kind": "llamada", "call_outcome": "contesto", "call_next_step": "x" * 501},
])
def test_the_route_answers_422_before_the_database(bad: dict) -> None:
    stub, client = _client()
    assert _post(client, _body(**bad)).status_code == 422
    assert stub.fields is None


def test_the_route_hands_the_call_fields_to_the_repository() -> None:
    stub, client = _client()
    r = _post(client, _body(note_kind="llamada", call_outcome="reunion", call_next_step="  Visitar el lunes "))
    assert r.status_code == 200, r.text
    assert stub.fields is not None
    assert (stub.fields["note_kind"], stub.fields["call_outcome"], stub.fields["call_next_step"]) == (
        "llamada", "reunion", "Visitar el lunes")


# ───────────────────────────────────────────────────────────────── the database ──


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


@pytest.fixture(scope="module")
def operator(db) -> OperatorIdentity:
    tag = uuid.uuid4().hex[:8]
    with psycopg.connect(db, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute("set role origenlab_owner")
        cur.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                    "values (gen_random_uuid(), %s, 'Vendedora Ficticia', 'sales', 'active') returning id::text",
                    (f"llamada-{tag}@example.invalid",))
        op_id = cur.fetchone()[0]
    return OperatorIdentity(operator_id=op_id, email_norm=f"llamada-{tag}@example.invalid",
                            display_name="Vendedora Ficticia", role="sales", status="active")


def _owner(dsn: str, sql: str, params: tuple = ()):
    with psycopg.connect(dsn, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute("set role origenlab_owner")
        cur.execute(sql, params)
        return cur.fetchall() if cur.description else None


def _person(dsn: str) -> str:
    return _owner(dsn, "insert into crm.person (display_name, confirmation) "
                       "values ('Persona Ficticia', 'machine_proposed') returning id::text")[0][0]


def _org(dsn: str) -> str:
    return _owner(dsn, "insert into crm.organization (kind, name, confirmation) "
                       "values ('unknown', 'Instituto Ficticio', 'machine_proposed') returning id::text")[0][0]


def _case(dsn: str, operator: OperatorIdentity) -> str:
    return _owner(dsn, "insert into crm.opportunity (title, stage, owner_operator_id) "
                       "values ('Equipo de laboratorio', 'lead', %s) returning id::text", (operator.operator_id,))[0][0]


def _add(dsn: str, operator: OperatorIdentity, **raw) -> dict:
    body = AddNoteBody(**raw)
    return V2CrmAuthoringRepository(psycopg.connect, runtime_dsn(dsn)).execute(
        command_name="add-note", operator=operator, fields=body.model_dump(),
        idempotency_key=uuid.uuid4().hex, digest=request_digest("add-note", body))


def _row(dsn: str, note_id: str) -> tuple:
    return _owner(dsn, "select note_kind, call_outcome, call_next_step, body from crm.note where id = %s",
                  (note_id,))[0]


def _events(dsn: str, note_id: str) -> list[tuple[str, dict]]:
    return _owner(dsn, "select event_type, payload from crm.domain_event "
                       "where aggregate_kind = 'note' and aggregate_id = %s order by seq", (note_id,))


@needs_db
def test_a_llamada_is_stored_in_columns_and_the_event_carries_them(db, operator) -> None:
    pid = _person(db)
    out = _add(db, operator, subject_kind="person", subject_id=pid, body="Hablé con ella.",
               note_kind="llamada", call_outcome="contesto", call_next_step="Llamar la semana que viene")
    assert _row(db, out["note_id"]) == ("llamada", "contesto", "Llamar la semana que viene", "Hablé con ella.")
    [(event_type, payload)] = _events(db, out["note_id"])
    assert event_type == "note.created"
    assert payload["note_kind"] == "llamada" and payload["call_outcome"] == "contesto"
    assert payload["call_next_step"] == "Llamar la semana que viene"


@needs_db
def test_a_blank_next_step_is_stored_as_null(db, operator) -> None:
    out = _add(db, operator, subject_kind="person", subject_id=_person(db), body="Buzón de voz.",
               note_kind="llamada", call_outcome="buzon", call_next_step="   ")
    assert _row(db, out["note_id"])[:3] == ("llamada", "buzon", None)
    [(_, payload)] = _events(db, out["note_id"])
    assert "call_next_step" not in payload


@needs_db
def test_an_ordinary_note_stores_nulls_and_an_unchanged_event(db, operator) -> None:
    pid = _person(db)
    out = _add(db, operator, subject_kind="person", subject_id=pid, body="Una anotación.")
    assert _row(db, out["note_id"]) == (None, None, None, "Una anotación.")
    [(_, payload)] = _events(db, out["note_id"])
    assert payload == {"subject_kind": "person", "subject_id": pid}


@needs_db
def test_a_revision_keeps_the_call_record_of_the_note_it_revises(db, operator) -> None:
    pid = _person(db)
    out = _add(db, operator, subject_kind="person", subject_id=pid, body="Primera versión.",
               note_kind="llamada", call_outcome="no_contesto", call_next_step="Insistir mañana")
    revised = V2CrmAuthoringRepository(psycopg.connect, runtime_dsn(db)).execute(
        command_name="revise-note", operator=operator,
        fields={"note_id": out["note_id"], "expected_version": 1, "body": "Segunda versión."},
        idempotency_key=uuid.uuid4().hex, digest="e" * 64)
    assert _row(db, revised["note_id"]) == ("llamada", "no_contesto", "Insistir mañana", "Segunda versión.")


@needs_db
def test_the_note_read_models_expose_the_call_fields(db, operator) -> None:
    pid, oid, cid = _person(db), _org(db), _case(db, operator)
    for kind, subject in (("person", pid), ("organization", oid), ("opportunity", cid)):
        _add(db, operator, subject_kind=kind, subject_id=subject, body="Ordinaria.")
        _add(db, operator, subject_kind=kind, subject_id=subject, body="Llamada.",
             note_kind="llamada", call_outcome="numero_malo", call_next_step="Buscar otro teléfono")
    reads = CrmWorkspaceRepository(psycopg.connect, runtime_dsn(db))
    person_notes = reads.person_authoring(pid)["notes"]
    org_notes = reads.organization_authoring(oid)["notes"]
    case_notes = reads.opportunity_notes(cid)["notes"]
    for notes in (person_notes, org_notes, case_notes):
        by_body = {n["body"]: n for n in notes}
        assert (by_body["Ordinaria."]["note_kind"], by_body["Ordinaria."]["call_outcome"],
                by_body["Ordinaria."]["call_next_step"]) == (None, None, None)
        assert (by_body["Llamada."]["note_kind"], by_body["Llamada."]["call_outcome"],
                by_body["Llamada."]["call_next_step"]) == ("llamada", "numero_malo", "Buscar otro teléfono")


def _calls_today(reads: CrmWorkspaceRepository) -> dict[str, int]:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    today = datetime.now(ZoneInfo("America/Santiago")).date().isoformat()
    return {row["outcome"]: row["count"] for row in reads.pipeline()["calls"] if row["day"] == today}


@needs_db
def test_pipeline_counts_live_calls_by_santiago_day_and_outcome(db, operator) -> None:
    """Hoy's «Alcance» counts the team's calls per Santiago day and outcome. An edited call counts
    once, on the day it was first logged; an ordinary note is not a call. The module database is
    shared, so the test reads the counts before and after."""
    reads = CrmWorkspaceRepository(psycopg.connect, runtime_dsn(db))
    before = _calls_today(reads)
    pid, oid, cid = _person(db), _org(db), _case(db, operator)
    first = _add(db, operator, subject_kind="opportunity", subject_id=cid, body="Contestó.",
                 note_kind="llamada", call_outcome="contesto")
    _add(db, operator, subject_kind="person", subject_id=pid, body="Contestó ella.",
         note_kind="llamada", call_outcome="contesto")
    _add(db, operator, subject_kind="organization", subject_id=oid, body="Nadie.",
         note_kind="llamada", call_outcome="no_contesto")
    _add(db, operator, subject_kind="opportunity", subject_id=cid, body="Ordinaria.")
    V2CrmAuthoringRepository(psycopg.connect, runtime_dsn(db)).execute(
        command_name="revise-note", operator=operator,
        fields={"note_id": first["note_id"], "expected_version": 1, "body": "Contestó, corregido."},
        idempotency_key=uuid.uuid4().hex, digest="f" * 64)

    after = _calls_today(reads)
    assert after.get("contesto", 0) - before.get("contesto", 0) == 2
    assert after.get("no_contesto", 0) - before.get("no_contesto", 0) == 1
    assert {k for k in after if after[k] != before.get(k, 0)} == {"contesto", "no_contesto"}

    payload = reads.pipeline()
    [card] = [c for c in payload["items"] if c["opportunity_id"] == cid]
    assert card["requested_at"] is not None
    # The case's answered call is a follow-up touch: one, at the time it was first logged.
    assert card["last_call"] is not None and card["last_call"]["outcome"] == "contesto"
    assert card["last_call"]["at"].endswith("Z")


@needs_db
def test_an_unanswered_call_is_not_the_cards_last_call(db, operator) -> None:
    cid = _case(db, operator)
    _add(db, operator, subject_kind="opportunity", subject_id=cid, body="Buzón.",
         note_kind="llamada", call_outcome="buzon")
    reads = CrmWorkspaceRepository(psycopg.connect, runtime_dsn(db))
    [card] = [c for c in reads.pipeline()["items"] if c["opportunity_id"] == cid]
    assert card["last_call"] is None


@needs_db
def test_a_malformed_origin_sent_at_falls_back_to_acquired_at(db, operator) -> None:
    """`2026-13-40T99:99` has a timestamp's shape but is no date: the pipeline still answers, and
    the case's `requested_at` is when the origin email was captured."""
    from datetime import datetime

    tag = uuid.uuid4().hex[:10]
    [(sr_id,)] = _owner(
        db,
        "insert into evidence.source_record (kind, dedupe_key, payload, source_uri, acquired_at)"
        " values ('gmail_message', %s, %s::jsonb, %s, '2026-01-02T03:04:05+00:00') returning id::text",
        (f"pytest-bad-date:{tag}", '{"sent_at": "2026-13-40T99:99", "subject_raw": "Consulta"}',
         f"gmail://msg/{tag}"),
    )
    [(cid,)] = _owner(
        db,
        "insert into crm.opportunity (title, stage, owner_operator_id, origin_source_record_id)"
        " values ('Equipo con fecha rota', 'lead', %s, %s) returning id::text",
        (operator.operator_id, sr_id),
    )
    reads = CrmWorkspaceRepository(psycopg.connect, runtime_dsn(db))
    [card] = [c for c in reads.pipeline()["items"] if c["opportunity_id"] == cid]
    assert datetime.fromisoformat(card["requested_at"]) == datetime.fromisoformat("2026-01-02T03:04:05+00:00")


@needs_db
def test_a_closed_cases_call_is_not_its_last_call(db, operator) -> None:
    """Only live cases carry a last call, like their last note."""
    cid = _case(db, operator)
    _add(db, operator, subject_kind="opportunity", subject_id=cid, body="Contestó.",
         note_kind="llamada", call_outcome="contesto")
    _owner(db, "update crm.opportunity set stage = 'abandoned', closed_at = now(),"
               " close_reason = 'Sin respuesta' where id = %s", (cid,))
    reads = CrmWorkspaceRepository(psycopg.connect, runtime_dsn(db))
    cards = [c for c in reads.pipeline()["items"] if c["opportunity_id"] == cid]
    assert all(c["last_call"] is None for c in cards)


# ─────────────────────────────────────────── phone prospecting (2026-12-21): the three new outcomes ──

_Q_OK = {"necesidad": {"valor": "si", "nota": "Necesitan una balanza"},
         "quien_decide": {"valor": "parcial", "nota": "La jefa del laboratorio"}}
_LATER = "2030-01-15T10:00:00-03:00"


def test_prospecting_outcomes_are_db_values_but_not_the_case_form() -> None:
    from origenlab_api.v2.call_outcome import ALL_CALL_OUTCOMES, CALL_REASONS

    assert ALL_CALL_OUTCOMES == CALL_OUTCOMES + ("volver_llamar", "no_interesa", "interesado")
    assert CALL_REASONS == ("no_compra_equipos", "ya_tiene_proveedor", "sin_presupuesto", "otro")


def test_volver_llamar_needs_a_date_with_a_zone() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="volver_llamar"))
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="volver_llamar", call_next_at="2030-01-15T10:00:00"))
    body = AddNoteBody(**_body(note_kind="llamada", call_outcome="volver_llamar", call_next_at=_LATER))
    assert body.call_next_at is not None


def test_no_interesa_needs_a_known_reason() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="no_interesa"))
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="no_interesa", call_reason="caro"))
    assert AddNoteBody(**_body(note_kind="llamada", call_outcome="no_interesa",
                               call_reason="ya_tiene_proveedor")).call_reason == "ya_tiene_proveedor"


def test_interesado_needs_need_and_decider() -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="interesado"))
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="interesado",
                            qualification={"necesidad": _Q_OK["necesidad"]}))
    AddNoteBody(**_body(note_kind="llamada", call_outcome="interesado", qualification=_Q_OK))


@pytest.mark.parametrize("bad", [
    {"otra_cosa": {"valor": "si", "nota": ""}},
    {"necesidad": {"valor": "tal_vez", "nota": ""}},
    {"necesidad": {"valor": "si", "nota": "x" * 501}},
    {"necesidad": "si"},
])
def test_a_malformed_qualification_is_refused(bad: dict) -> None:
    with pytest.raises(ValidationError):
        AddNoteBody(**_body(note_kind="llamada", call_outcome="contesto", qualification=bad))


def test_prospecting_fields_only_on_a_llamada() -> None:
    for extra in ({"call_next_at": _LATER}, {"call_reason": "otro"}, {"qualification": _Q_OK}):
        with pytest.raises(ValidationError):
            AddNoteBody(**_body(**extra))


@needs_db
def test_add_note_on_org_accepts_new_fields(db, operator) -> None:
    oid = _org(db)
    out = _add(db, operator, subject_kind="organization", subject_id=oid, body="Pidió que llame en enero.",
               note_kind="llamada", call_outcome="volver_llamar", call_next_at=_LATER, qualification=_Q_OK)
    [(outcome, next_at, reason, qualification)] = _owner(
        db, "select call_outcome, call_next_at, call_reason, qualification from crm.note where id = %s",
        (out["note_id"],))
    assert outcome == "volver_llamar" and next_at.isoformat().startswith("2030-01-15T13:00:00")
    assert reason is None and qualification == _Q_OK


@needs_db
def test_a_revision_keeps_the_prospecting_columns(db, operator) -> None:
    oid = _org(db)
    repo = V2CrmAuthoringRepository(psycopg.connect, runtime_dsn(db))
    for raw in ({"call_outcome": "volver_llamar", "call_next_at": _LATER},
                {"call_outcome": "no_interesa", "call_reason": "sin_presupuesto", "qualification": _Q_OK}):
        out = _add(db, operator, subject_kind="organization", subject_id=oid, body="Primera.",
                   note_kind="llamada", **raw)
        revised = repo.execute(command_name="revise-note", operator=operator,
                               fields={"note_id": out["note_id"], "expected_version": 1, "body": "Segunda."},
                               idempotency_key=uuid.uuid4().hex, digest="e" * 64)
        cols = "call_outcome, call_next_at, call_reason, qualification"
        assert (_owner(db, f"select {cols} from crm.note where id = %s", (revised["note_id"],))  # noqa: S608
                == _owner(db, f"select {cols} from crm.note where id = %s", (out["note_id"],)))  # noqa: S608
