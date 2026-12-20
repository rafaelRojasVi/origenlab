"""«Llamadas», «Buscar teléfono» and «Embudo» (`/v2/prospect-calls/*`) against a disposable database.

Organisation findings are seeded as the worker's batch load leaves them (payload `kind: organizacion`, a
phone `contact_address` assertion); a finding reaches its CRM organisation through its resolved
`organization_name` assertion (ruling R3), and calls are `crm.note` llamada rows on that organisation.
Every value is invented (public repository): «Instituto Ficticio …», `.invalid` domains, +569000000xx.
"""

from __future__ import annotations

import itertools
import json
import uuid
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

from origenlab_api.commercial_operator_identity import OPERATOR_EMAIL_HEADER
from origenlab_api.v2.identity import LocalDevIdentity, OperatorIdentity, OperatorLookup
from origenlab_api.v2.prospect_findings.calls import funnel, list_call_queue, list_no_phone
from origenlab_api.v2.prospect_findings.commands import V2ProspectCommandRepository
from origenlab_api.v2.prospect_findings.reads import ProspectFindingReadRepository
from origenlab_api.v2.prospect_findings.routes import prospect_calls_router, prospect_command_router

pytestmark = needs_db
LOOPBACK = "postgresql://origenlab_api:pw@127.0.0.1:54332/origenlab_dev"
SANTIAGO = ZoneInfo("America/Santiago")
_N = itertools.count(1)


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


def _owner(db):
    conn = psycopg.connect(db, autocommit=True)
    conn.execute("set role origenlab_owner")
    return conn


@pytest.fixture(scope="module")
def operators(db):
    out = {}
    with _owner(db) as conn:
        for role in ("sales", "viewer"):
            out[role] = OperatorIdentity(
                operator_id=conn.execute(
                    "insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                    "values (gen_random_uuid(), %s, %s, %s, 'active') returning id::text",
                    (f"{role}-llamadas@example.invalid", f"Operador {role}", role)).fetchone()[0],
                email_norm=f"{role}-llamadas@example.invalid", display_name=f"Operador {role}", role=role,
                status="active")
    return out


class _Lookup(OperatorLookup):
    def __init__(self, operators) -> None:
        self._by_email = {o.email_norm: o for o in operators.values()}

    def by_email(self, email_norm: str):
        return self._by_email.get(email_norm)


@pytest.fixture
def client(db, operators) -> TestClient:
    app = FastAPI()
    app.include_router(prospect_calls_router)
    app.include_router(prospect_command_router)
    app.state.v2_prospect_command_repository = V2ProspectCommandRepository(psycopg.connect, runtime_dsn(db))
    app.state.v2_prospect_read_repository = ProspectFindingReadRepository(psycopg.connect, runtime_dsn(db))
    app.state.v2_identity = LocalDevIdentity(LOOPBACK, _Lookup(operators))
    return TestClient(app)


def _today() -> date:
    return datetime.now(SANTIAGO).date()


def _at(day: date, hour: int = 11) -> datetime:
    return datetime.combine(day, time(hour), SANTIAGO)


def org_finding(db, *, segment: str = "agua_ambiente", fit: str = "alta", is_lab: bool = True,
                phone: str | None = "+56900000001", phone_source: str | None = "Registro Ficticio",
                phone_source_url: str | None = None, signals: dict | None = None,
                prior_status: str = "nunca_contactado", website: str | None = None, email: str | None = None) -> str:
    """One organisation finding as `prospects-load` stores it. Returns its id."""
    n = next(_N)
    name = f"Instituto Ficticio Llamadas {n}"
    payload = {"source": "registro_publico", "kind": "organizacion", "external_id": f"o-{n}",
               "organization_name": name, "person_name": None, "email": email, "website": website,
               "segment": segment, "is_lab": is_lab, "region": "Región Ficticia", "comuna": "Comuna Ficticia",
               "signals": signals or {}, "fit": fit, "fit_why": "Encaje ficticio", "prior_status": prior_status,
               "phone": phone, "rut": "12345678-5", "equipment": [], "sources": [], "score": 0}
    if phone:
        payload["phone_source"] = phone_source
        if phone_source_url:
            payload["phone_source_url"] = phone_source_url
    with _owner(db) as conn:
        rid = conn.execute(
            "insert into evidence.source_record (kind, dedupe_key, payload, source_uri, review_status) "
            "values ('prospect_finding', %s, %s::jsonb, null, 'pending') returning id::text",
            (f"prospect:registro_publico:o-{n}:{name.lower()}", json.dumps(payload))).fetchone()[0]
        conn.execute("insert into evidence.assertion (source_record_id, kind, value_norm, value) "
                     "values (%s, 'organization_name', %s, %s::jsonb)",
                     (rid, name.lower(), json.dumps({"organization_name": name})))
        if phone:
            contact_assertion(db, rid, "phone", phone, phone_source_url, conn=conn)
    return rid


def contact_assertion(db, rid: str, kind: str, value: str, source_url: str | None, *, conn=None,
                      at: datetime | None = None) -> None:
    sql = ("insert into evidence.assertion (source_record_id, kind, value_norm, value, created_at) "
           "values (%s, 'contact_address', %s, %s::jsonb, coalesce(%s, now()))")
    args = (rid, f"{value}#{next(_N)}", json.dumps({"kind": kind, "value": value, "source_url": source_url,
                                                     "confirmation": "machine_proposed"}), at)
    if conn is not None:
        conn.execute(sql, args)
    else:
        with _owner(db) as c:
            c.execute(sql, args)


def promote(db, operators, rid: str) -> str:
    """The Contactar link (R3): a CRM organisation and the finding's resolved name assertion."""
    with _owner(db) as conn:
        oid = conn.execute("insert into crm.organization (kind, name, confirmation) values ('unknown', "
                           "'Instituto Ficticio Promovido', 'machine_proposed') returning id::text").fetchone()[0]
        conn.execute("update evidence.assertion set resolution = 'linked', resolved_kind = 'organization', "
                     "resolved_id = %s, resolved_at = now(), resolved_by_operator_id = %s "
                     "where source_record_id = %s and kind = 'organization_name'",
                     (oid, operators["sales"].operator_id, rid))
    return oid


def call(db, operator_id: str, org: str, outcome: str, at: datetime, *, next_at: datetime | None = None,
         reason: str | None = None, qualification: dict | None = None) -> None:
    with _owner(db) as conn:
        conn.execute(
            "insert into crm.note (subject_kind, subject_id, body, author_operator_id, note_kind, call_outcome, "
            "occurred_at, created_at, call_next_at, call_reason, qualification) "
            "values ('organization', %s, 'Llamada ficticia', %s, 'llamada', %s, %s, %s, %s, %s, %s::jsonb)",
            (org, operator_id, outcome, at, at, next_at, reason, json.dumps(qualification) if qualification else None))


def case(db, operators, org: str | None, *, origin: str | None = None, stage: str = "lead") -> str:
    op = operators["sales"].operator_id
    with _owner(db) as conn, conn.transaction():  # the requesting institution agrees at commit
        opp = conn.execute(
            "insert into crm.opportunity (title, stage, owner_operator_id, organization_id, origin) "
            "values ('Equipo ficticio', %s, %s, %s, %s) returning id::text", (stage, op, org, origin)).fetchone()[0]
        if org:
            conn.execute("insert into crm.opportunity_organization (opportunity_id, organization_id, role, valid_from, "
                         "confirmation, confirmed_by_operator_id) values (%s, %s, 'requesting_institution', "
                         "current_date, 'confirmed', %s)", (opp, org, op))
    return opp


def sent_quote(db, opp: str) -> None:
    n = next(_N)
    with _owner(db) as conn:
        mail = conn.execute("insert into evidence.source_record (kind, dedupe_key, payload, review_status) values "
                            "('gmail_message', %s, '{}'::jsonb, 'pending') returning id::text",
                            (f"gmail_message:llamadas-{n}",)).fetchone()[0]
        quote = conn.execute("insert into crm.quote (opportunity_id, quote_number) values (%s, %s) returning id::text",
                             (opp, f"Q-LL{n:04d}")).fetchone()[0]
        conn.execute("insert into crm.quote_revision (quote_id, revision_no, status, origin, pdf_sha256, sent_at, "
                     "origin_source_record_id, quote_currency, tax_rate, tax_base) values (%s, 1, 'sent', "
                     "'historical_import', %s, now(), %s, 'CLP', 0.19, 1000000)", (quote, "c" * 64, mail))


def blocked_domain(db, domain: str) -> None:
    with _owner(db) as conn:
        conn.execute("insert into outbound.contact_control (scope, value_norm, kind, purpose, reason, source) "
                     "values ('domain', %s, 'block', 'all', 'Se dio de baja', 'operator_command')", (domain,))


def _queue(db, **kw) -> dict:
    with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
        return list_call_queue(cur, today=kw.pop("today", _today()), segment=kw.pop("segment", None),
                               fit=kw.pop("fit", None), limit=kw.pop("limit", 500), offset=kw.pop("offset", 0))


def _ids(body: dict) -> list[str]:
    return [i["finding_id"] for i in body["items"]]


def test_queue_order(db, operators):
    today, op = _today(), operators["sales"].operator_id
    overdue, due = org_finding(db), org_finding(db, is_lab=False, fit="baja")
    call(db, op, promote(db, operators, overdue), "volver_llamar", _at(today - timedelta(days=3)),
         next_at=_at(today - timedelta(days=1)))
    call(db, op, promote(db, operators, due), "volver_llamar", _at(today - timedelta(days=2)), next_at=_at(today, 16))
    lab_alta = org_finding(db, phone_source="https://example.invalid/contacto",
                           phone_source_url="https://example.invalid/contacto")
    non_lab_alta = org_finding(db, is_lab=False)
    lab_baja = org_finding(db, fit="baja")
    lab_alta_unsourced = org_finding(db, phone_source="sin_fuente")
    later = org_finding(db)
    call(db, op, promote(db, operators, later), "volver_llamar", _at(today - timedelta(days=1)),
         next_at=_at(today + timedelta(days=2)))
    ids = _ids(_queue(db))
    expected = [overdue, due, lab_alta, lab_alta_unsourced, lab_baja, non_lab_alta]
    assert [i for i in ids if i in expected] == expected
    assert later not in ids  # a future «volver a llamar» waits for its day
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == overdue)
    assert item["last_call"]["outcome"] == "volver_llamar" and item["next_at"] is not None
    assert item["organization_id"] is not None
    unsourced = next(i for i in _queue(db)["items"] if i["finding_id"] == lab_alta_unsourced)
    assert unsourced["phone_source"] == "sin_fuente" and unsourced["phone_verified"] is False
    sourced = next(i for i in _queue(db)["items"] if i["finding_id"] == lab_alta)
    assert sourced["phone_source"] == "https://example.invalid/contacto" and sourced["phone_verified"] is True


def test_later_phone_stays_a_proposal(db):
    """R9: a phone that arrives after the load never replaces the loaded one in the queue."""
    rid = org_finding(db, phone="+56900000002", phone_source="Registro Ficticio")
    contact_assertion(db, rid, "phone", "+56900000003", "https://example.invalid/nuevo",
                      at=datetime.now(SANTIAGO) + timedelta(seconds=1))
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == rid)
    assert item["phone"] == "+56900000002" and item["phone_source"] == "Registro Ficticio"
    with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
        assert rid not in {i["finding_id"] for i in list_no_phone(cur, limit=200, offset=0)["items"]}


def test_queue_excludes(db, operators):
    today, op = _today(), operators["sales"].operator_id
    with_case = org_finding(db)
    case(db, operators, promote(db, operators, with_case))
    not_interested = org_finding(db)
    call(db, op, promote(db, operators, not_interested), "no_interesa", _at(today - timedelta(days=1)),
         reason="ya_tiene_proveedor")
    bad_number = org_finding(db)
    call(db, op, promote(db, operators, bad_number), "numero_malo", datetime.now(SANTIAGO))  # after the load
    no_phone = org_finding(db, phone=None)
    excluded = org_finding(db, prior_status="excluido_proveedor")
    bad_then_new = org_finding(db)
    call(db, op, promote(db, operators, bad_then_new), "numero_malo", datetime.now(SANTIAGO))
    contact_assertion(db, bad_then_new, "phone", "+56900000009", "https://example.invalid/otro")
    ids = _ids(_queue(db))
    assert not {with_case, not_interested, bad_number, no_phone, excluded, bad_then_new} & set(ids)
    # an unconfirmed newer phone is a proposal in «Buscar teléfono», not a way back into the queue
    with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
        proposals = {i["finding_id"]: i for i in list_no_phone(cur, limit=200, offset=0)["items"]}
    assert proposals[bad_then_new]["proposed_phone"] == "+56900000009"
    assert proposals[bad_then_new]["proposed_source"] == "https://example.invalid/otro"
    assert proposals[bad_number]["proposed_phone"] is None  # a bad number always goes to «Buscar teléfono»


def test_queue_hides_domain_blocked_after_load(db):
    rid = org_finding(db, website="https://www.bloqueado-llamadas.invalid/")
    assert rid in _ids(_queue(db))
    blocked_domain(db, "bloqueado-llamadas.invalid")
    assert rid not in _ids(_queue(db))


def test_queue_reason_text(db):
    rid = org_finding(db, signals={"iso17025": True, "compras_publicas": 3})
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == rid)
    assert "ISO 17025" in item["reason"]
    assert item["place"] == "Comuna Ficticia, Región Ficticia"
    assert item["is_lab"] is True and item["fit"] == "alta" and item["segment"] == "agua_ambiente"


def test_queue_filters(db):
    rid = org_finding(db, segment="mineria", fit="media")
    assert rid in _ids(_queue(db, segment="mineria", fit="media"))
    assert rid not in _ids(_queue(db, segment="clinico"))
    assert all(i["segment"] == "mineria" for i in _queue(db, segment="mineria")["items"])


def test_counts(db, operators):
    today, op = _today(), operators["sales"].operator_id
    before = _queue(db)["counts"]
    org_finding(db, fit="alta")
    org_finding(db, fit="baja")
    org_finding(db, phone=None, fit="alta")
    org_finding(db, phone=None, fit="media")
    overdue = org_finding(db, fit="media")
    call(db, op, promote(db, operators, overdue), "volver_llamar", _at(today - timedelta(days=4)),
         next_at=_at(today - timedelta(days=2)))
    due = org_finding(db, fit="baja")
    call(db, op, promote(db, operators, due), "volver_llamar", _at(today - timedelta(days=1)), next_at=_at(today, 9))
    bad = org_finding(db, fit="alta")
    call(db, op, promote(db, operators, bad), "numero_malo", datetime.now(SANTIAGO))
    after = _queue(db)["counts"]
    assert {k: after[k] - before[k] for k in after} == {
        "vencidas": 1, "hoy": 1, "llamables": 4, "llamables_alta": 1, "sin_telefono": 3, "sin_telefono_alta": 2}


def test_queue_route(client, operators, db):
    rid = org_finding(db)
    r = client.get("/v2/prospect-calls/queue", params={"limit": 200, "segment": "agua_ambiente"},
                   headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm})
    assert r.status_code == 200, r.text
    assert rid in _ids(r.json())
    assert client.get("/v2/prospect-calls/queue", params={"fit": "x"},
                      headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm}).status_code == 422
    assert client.get("/v2/prospect-calls/queue").status_code in {401, 403}


def test_no_phone_lists_proposed_assertion(db, client, operators):
    rid = org_finding(db, phone=None, website="https://lab.example.invalid")
    contact_assertion(db, rid, "phone", "+56900000007", "https://example.invalid/serper")
    with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
        body = list_no_phone(cur, limit=500, offset=0)
    item = next(i for i in body["items"] if i["finding_id"] == rid)
    assert item["proposed_phone"] == "+56900000007"
    assert item["proposed_source"] == "https://example.invalid/serper"
    assert item["website"] == "https://lab.example.invalid"
    assert body["total"] >= len(body["items"])
    plain = org_finding(db, phone=None)
    with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
        assert next(i for i in list_no_phone(cur, limit=500, offset=0)["items"]
                    if i["finding_id"] == plain)["proposed_phone"] is None
    r = client.get("/v2/prospect-calls/no-phone", headers={OPERATOR_EMAIL_HEADER: operators["viewer"].email_norm})
    assert r.status_code == 200, r.text
    masked = next(i for i in r.json()["items"] if i["finding_id"] == rid)
    assert masked["proposed_phone"] != "+56900000007"  # a viewer never reads a phone


def test_funnel_counts(db, operators, client):
    since = _today() - timedelta(days=30)
    with _owner(db) as conn:
        op = conn.execute("insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                          "values (gen_random_uuid(), 'embudo@example.invalid', 'Operadora Embudo', 'sales', "
                          "'active') returning id::text").fetchone()[0]

    def read() -> dict:
        with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
            return funnel(cur, since=since)

    before = read()
    qual = {"necesidad": {"valor": "si", "nota": ""}, "quien_decide": {"valor": "si", "nota": ""}}
    now = datetime.now(SANTIAGO)  # no minute back: at 00:00 it would land on yesterday
    for outcome, q in (("no_contesto", None), ("contesto", qual), ("interesado", qual), ("reunion", None)):
        call(db, op, promote(db, operators, org_finding(db)), outcome, now, qualification=q)
    sent_quote(db, case(db, operators, None, origin="llamada"))
    after = read()
    keys = ("calls", "reached", "conversations", "interested", "quotes", "won")
    assert {k: after[k] - before[k] for k in keys} == {
        "calls": 4, "reached": 3, "conversations": 2, "interested": 1, "quotes": 1, "won": 0}
    # «Llamadas hoy n / 30» picks the signed-in operator's own entry by id (the profile's operator writes the note)
    assert {"operator": "Operadora Embudo", "operator_id": op, "calls": 4} in after["per_operator"]
    assert sum(d["calls"] for d in after["per_day"]) == after["calls"]
    call(db, op, promote(db, operators, org_finding(db)), "no_interesa", now, reason="sin_presupuesto")
    reasons = read()["no_interesa_reasons"]
    assert reasons["sin_presupuesto"] == after["no_interesa_reasons"].get("sin_presupuesto", 0) + 1
    r =client.get("/v2/prospect-calls/funnel", params={"days": 30},
                   headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm})
    assert r.status_code == 200 and r.json()["calls"] == after["calls"] + 1
    # days=0 is today only (Santiago): the daily goal does not count yesterday's calls
    call(db, op, promote(db, operators, org_finding(db)), "no_contesto", now - timedelta(days=1))
    today = client.get("/v2/prospect-calls/funnel", params={"days": 0},
                       headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm})
    assert today.status_code == 200, today.text
    mine = next(o for o in today.json()["per_operator"] if o["operator_id"] == op)
    assert mine["calls"] == 5


def _edit(client, operators, rid, phone, url):
    r = client.post("/v2/commands/edit-prospect", json={"finding_id": rid, "changes": {
        "phone": phone, "phone_source_url": url}}, headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm,
                                                          "Idempotency-Key": str(uuid.uuid4())})
    assert r.status_code == 200, r.text


def test_confirmed_proposal_becomes_the_callable_phone(client, db, operators):
    """R4: after the edit the queue phone is the edited one, its source the page, verified; no longer a proposal."""
    rid = org_finding(db, phone="+56900000020", phone_source="sin_fuente")
    contact_assertion(db, rid, "phone", "+56900000021", "https://example.invalid/prop")
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == rid)
    assert (item["phone"], item["phone_verified"]) == ("+56900000020", False)
    _edit(client, operators, rid, "+56900000021", "https://example.invalid/prop")
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == rid)
    assert (item["phone"], item["phone_source"], item["phone_verified"]) == (
        "+56900000021", "https://example.invalid/prop", True)


def test_bad_number_returns_with_a_phone_found_after_it(client, db, operators):
    op = operators["sales"].operator_id
    rid = org_finding(db, phone="+56900000022")
    org = promote(db, operators, rid)
    call(db, op, org, "numero_malo", datetime.now(SANTIAGO) - timedelta(minutes=5))
    assert rid not in _ids(_queue(db))
    _edit(client, operators, rid, "+56900000023", "https://example.invalid/nuevo")
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == rid)
    assert (item["phone"], item["phone_source"]) == ("+56900000023", "https://example.invalid/nuevo")
    with _owner(db) as conn:  # the confirmed contact point of the institution is the callable phone too
        assert conn.execute("select count(*) from crm.contact_point where organization_id = %s and kind = 'phone' "
                            "and value_norm = '+56900000023' and confirmation = 'confirmed'", (org,)).fetchone()[0] == 1


def _review(db, operators, rid: str, verdict: str, remind_on: date | None = None) -> None:
    with _owner(db) as conn:
        conn.execute("insert into crm.prospect_review (source_record_id, verdict, reason, remind_on, "
                     "reviewed_by_operator_id) values (%s, %s, %s, %s, %s)",
                     (rid, verdict, "Motivo ficticio" if verdict == "descartar" else None, remind_on,
                      operators["sales"].operator_id))


def _no_phone(db, **kw) -> dict:
    with psycopg.connect(runtime_dsn(db)) as conn, conn.cursor() as cur:
        return list_no_phone(cur, limit=kw.get("limit", 500), offset=kw.get("offset", 0))


def test_queue_honours_the_latest_review(db, operators):
    """`view_of`: descartar is never listed, mas_tarde waits for its day; reabrir and a due reminder are back."""
    today = _today()
    discarded, later, due, reopened = (org_finding(db) for _ in range(4))
    discarded_no_phone = org_finding(db, phone=None)
    _review(db, operators, discarded, "descartar")
    _review(db, operators, discarded_no_phone, "descartar")
    _review(db, operators, later, "mas_tarde", today + timedelta(days=1))
    _review(db, operators, due, "mas_tarde", today)
    _review(db, operators, reopened, "descartar")
    _review(db, operators, reopened, "reabrir")
    ids = set(_ids(_queue(db)))
    assert due in ids and reopened in ids
    assert not {discarded, later} & ids
    assert discarded_no_phone not in {i["finding_id"] for i in _no_phone(db)["items"]}


def test_edited_email_and_name_are_the_ones_used(db, operators):
    """An edited email is the one checked against Bajas — the address log-call checks."""
    def edit(rid, changes):
        with _owner(db) as conn:
            conn.execute("insert into crm.prospect_edit (source_record_id, changes, edited_by_operator_id) "
                         "values (%s, %s::jsonb, %s)", (rid, json.dumps(changes), operators["sales"].operator_id))

    moved_away = org_finding(db, email="info@viejo-bloq-llamadas.invalid")
    edit(moved_away, {"email": "info@nuevo-libre-llamadas.invalid", "organization_name": "Instituto Corregido"})
    moved_into = org_finding(db, email="info@viejo-libre-llamadas.invalid")
    edit(moved_into, {"email": "info@nuevo-bloq-llamadas.invalid"})
    blocked_domain(db, "viejo-bloq-llamadas.invalid")
    blocked_domain(db, "nuevo-bloq-llamadas.invalid")
    items = {i["finding_id"]: i for i in _queue(db)["items"]}
    assert moved_into not in items
    assert items[moved_away]["name"] == "Instituto Corregido"


def test_no_phone_total_survives_a_page_past_the_end(db):
    org_finding(db, phone=None)
    total = _no_phone(db)["total"]
    past = _no_phone(db, limit=5, offset=total)
    assert past == {"total": total, "items": []}


def test_restored_phone_is_no_proposal(db, operators):
    """A→B→A: the latest asserted phone is the loaded one again, so B is no longer proposed."""
    rid = org_finding(db, phone="+56900000021")
    call(db, operators["sales"].operator_id, promote(db, operators, rid), "numero_malo", datetime.now(SANTIAGO))
    now = datetime.now(SANTIAGO)
    contact_assertion(db, rid, "phone", "+56900000022", None, at=now + timedelta(seconds=1))
    assert next(i for i in _no_phone(db)["items"] if i["finding_id"] == rid)["proposed_phone"] == "+56900000022"
    contact_assertion(db, rid, "phone", "+56900000021", None, at=now + timedelta(seconds=2))
    assert next(i for i in _no_phone(db)["items"] if i["finding_id"] == rid)["proposed_phone"] is None


def test_queue_has_more_counts_rows_before_bajas(db):
    """A page whose every row is in Bajas comes back empty but not finished."""
    rid = org_finding(db, segment="otro", website="https://www.todo-bloq-llamadas.invalid/")
    org_finding(db, segment="otro")
    blocked_domain(db, "todo-bloq-llamadas.invalid")
    first = _queue(db, segment="otro", limit=1)
    assert first["has_more"] is True and rid not in _ids(first)
    assert _queue(db, segment="otro", limit=1, offset=10_000)["has_more"] is False
