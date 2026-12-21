"""`POST /v2/prospect-findings/log-call` («Llamadas»): log a call on an organisation finding, promoting
it into the CRM on the first call, and hand an «Interesado» to a case — one transaction, one receipt.

Organisation findings are seeded as the worker's batch load leaves them (`test_v2_prospect_calls_db`).
Every value is invented (public repository): «Instituto Ficticio …», `.invalid` domains, +569000000xx.
"""

from __future__ import annotations

import uuid

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_v2_prospect_calls_db import _ids, _Lookup, _owner, _queue, blocked_domain, case, org_finding, promote
from test_v2_prospect_findings_reads_db import finding
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

from origenlab_api.commercial_operator_identity import OPERATOR_EMAIL_HEADER
from origenlab_api.v2.identity import LocalDevIdentity, OperatorIdentity
from origenlab_api.v2.prospect_findings.commands import V2ProspectCommandRepository
from origenlab_api.v2.prospect_findings.routes import prospect_command_router, prospect_read_router

pytestmark = needs_db
LOOPBACK = "postgresql://origenlab_api:pw@127.0.0.1:54332/origenlab_dev"
_Q = {"necesidad": {"valor": "si", "nota": "Una balanza analítica"},
      "quien_decide": {"valor": "si", "nota": "La jefa del laboratorio"}}
_CONTACT = {"person_name": "Persona Ficticia Interesada", "role_title": "Jefa de laboratorio",
            "buyer_role": "technical", "email": "jefa@ficticio-interesado.invalid",
            "source_note": "Lo dio por teléfono"}


@pytest.fixture(scope="module")
def db():
    yield from build_disposable_database()


@pytest.fixture(scope="module")
def operators(db):
    out = {}
    with _owner(db) as conn:
        for role in ("sales", "viewer"):
            out[role] = OperatorIdentity(
                operator_id=conn.execute(
                    "insert into platform.operator (auth_user_id, email_norm, display_name, role, status) "
                    "values (gen_random_uuid(), %s, %s, %s, 'active') returning id::text",
                    (f"{role}-logcall@example.invalid", f"Operador {role}", role)).fetchone()[0],
                email_norm=f"{role}-logcall@example.invalid", display_name=f"Operador {role}", role=role,
                status="active")
    return out


@pytest.fixture
def client(db, operators) -> TestClient:
    app = FastAPI()
    app.include_router(prospect_read_router)
    app.include_router(prospect_command_router)
    app.state.v2_prospect_command_repository = V2ProspectCommandRepository(psycopg.connect, runtime_dsn(db))
    app.state.v2_identity = LocalDevIdentity(LOOPBACK, _Lookup(operators))
    return TestClient(app)


def _log(client, operators, finding_id, outcome, *, role="sales", key=None, **extra):
    body = {"finding_id": finding_id, "outcome": outcome, "body": f"Llamada: {outcome}", **extra}
    return client.post("/v2/prospect-findings/log-call", json=body,
                       headers={OPERATOR_EMAIL_HEADER: operators[role].email_norm,
                                "Idempotency-Key": key or str(uuid.uuid4())})


def _one(db, sql, params=()):
    with _owner(db) as conn:
        return conn.execute(sql, params).fetchone()


def _counts(db) -> tuple:
    return _one(db, "select (select count(*) from crm.organization), (select count(*) from crm.person), "
                    "(select count(*) from crm.contact_point), (select count(*) from crm.note), "
                    "(select count(*) from crm.opportunity), (select count(*) from crm.opportunity_participant), "
                    "(select count(*) from crm.prospect_review)")


def _phone(db, value: str) -> tuple:
    return _one(db, "select usage, organization_id::text, person_id, origin_source_record_id::text, confirmation, "
                    "status, note from crm.contact_point where kind = 'phone' and value_norm = %s", (value,))


def test_first_call_promotes_and_logs(client, db, operators):
    rid = org_finding(db, phone="+56900000101")
    r = _log(client, operators, rid, "no_contesto")
    assert r.status_code == 200, r.text
    out = r.json()
    org = out["organization_id"]
    assert out["opportunity_id"] is None and out["linked_existing_case"] is False
    assert _one(db, "select count(*) from crm.organization_relationship where organization_id = %s "
                    "and role = 'prospect'", (org,)) == (1,)
    usage, owner, person, origin, confirmation, status, _ = _phone(db, "+56900000101")
    assert (usage, owner, person, origin, confirmation, status) == (
        "individual_owner_unknown", org, None, rid, "machine_proposed", "active")
    assert _one(db, "select subject_kind, subject_id::text, note_kind, call_outcome from crm.note where id = %s",
                (out["note_id"],)) == ("organization", org, "llamada", "no_contesto")
    assert _one(db, "select review_status from evidence.source_record where id = %s", (rid,)) == ("promoted",)
    assert _one(db, "select resolved_id::text from evidence.assertion where source_record_id = %s "
                    "and kind = 'organization_name'", (rid,)) == (org,)
    assert _one(db, "select verdict from crm.prospect_review where source_record_id = %s", (rid,)) == ("contactar",)
    # a second call reuses the organisation and the phone
    again = _log(client, operators, rid, "buzon")
    assert again.status_code == 200, again.text
    assert again.json()["organization_id"] == org
    assert _one(db, "select count(*) from crm.contact_point where value_norm = '+56900000101'") == (1,)
    assert _one(db, "select count(*) from crm.prospect_review where source_record_id = %s", (rid,)) == (1,)


def test_call_links_existing_org(client, db, operators):
    with _owner(db) as conn:
        oid = conn.execute("insert into crm.organization (kind, name, confirmation) values ('laboratory', "
                           "'Laboratorio Ficticio Ya Cliente', 'confirmed') returning id::text").fetchone()[0]
        conn.execute("insert into crm.organization_domain (organization_id, domain_norm, scope) "
                     "values (%s, 'ficticio-existente.invalid', 'exclusive')", (oid,))
    rid = org_finding(db, phone="+56900000102", website="https://www.ficticio-existente.invalid")
    before = _one(db, "select count(*) from crm.organization")
    r = _log(client, operators, rid, "no_contesto")
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == oid
    assert _one(db, "select count(*) from crm.organization") == before


def test_already_promoted_finding_uses_its_organisation(client, db, operators):
    rid = org_finding(db, phone="+56900000103")
    oid = promote(db, operators, rid)
    r = _log(client, operators, rid, "buzon")
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == oid


def test_reached_call_confirms_phone(client, db, operators):
    rid = org_finding(db, phone="+56900000104")
    r = _log(client, operators, rid, "contesto", phone="+56 9 0000 0104")  # the number dialled
    assert r.status_code == 200, r.text
    *_, confirmation, status, note = _phone(db, "+56900000104")
    assert (confirmation, status) == ("confirmed", "active")
    assert note.startswith("confirmado por llamada ")


def test_numero_malo_deactivates_phone(client, db, operators):
    rid = org_finding(db, phone="+56900000105")
    r = _log(client, operators, rid, "numero_malo", phone="+56900000105")
    assert r.status_code == 200, r.text
    assert _phone(db, "+56900000105")[5] == "inactive"


def test_volver_llamar_requires_date(client, db, operators):
    rid = org_finding(db, phone="+56900000106")
    before = _counts(db)
    assert _log(client, operators, rid, "volver_llamar").status_code == 422
    assert _counts(db) == before
    ok = _log(client, operators, rid, "volver_llamar", call_next_at="2030-01-15T10:00:00-03:00")
    assert ok.status_code == 200, ok.text
    assert _one(db, "select call_next_at is not null from crm.note where id = %s", (ok.json()["note_id"],)) == (True,)


def test_no_interesa_requires_reason(client, db, operators):
    rid = org_finding(db, phone="+56900000107")
    assert _log(client, operators, rid, "no_interesa").status_code == 422
    ok = _log(client, operators, rid, "no_interesa", call_reason="no_compra_equipos")
    assert ok.status_code == 200, ok.text


@pytest.mark.parametrize("extra", [
    {"contact": _CONTACT, "qualification": {"necesidad": _Q["necesidad"]}},  # no quien_decide
    {"qualification": _Q},  # no contact
    {"contact": {k: v for k, v in _CONTACT.items() if k != "buyer_role"}, "qualification": _Q},
])
def test_interesado_requires_contact_need_decider(client, db, operators, extra):
    rid = org_finding(db, phone="+56900000108")
    before = _counts(db)
    r = _log(client, operators, rid, "interesado", **extra)
    assert r.status_code == 422, r.text
    assert _counts(db) == before


def test_interesado_opens_case(client, db, operators):
    rid = org_finding(db, phone="+56900000109")
    r = _log(client, operators, rid, "interesado", qualification=_Q,
             contact={**_CONTACT, "phone": "+56 9 0000 0110"})
    assert r.status_code == 200, r.text
    out = r.json()
    org, opp = out["organization_id"], out["opportunity_id"]
    assert opp and out["linked_existing_case"] is False
    assert _one(db, "select stage, origin, origin_source_record_id::text, organization_id::text "
                    "from crm.opportunity where id = %s", (opp,)) == ("lead", "llamada", rid, org)
    assert _one(db, "select count(*) from crm.quote where opportunity_id = %s", (opp,)) == (0,)  # Hoy «Cotizar»
    assert _one(db, "select role from crm.opportunity_organization where opportunity_id = %s and valid_to is null",
                (opp,)) == ("requesting_institution",)
    person = _one(db, "select id::text from crm.person where display_name = %s", (_CONTACT["person_name"],))[0]
    assert _one(db, "select role_title from crm.affiliation where person_id = %s and organization_id = %s",
                (person, org)) == ("Jefa de laboratorio",)
    assert _one(db, "select person_id::text from crm.contact_point where kind = 'email' and value_norm = %s",
                (_CONTACT["email"],)) == (person,)
    assert _one(db, "select person_id::text from crm.contact_point where kind = 'phone' and value_norm = %s",
                ("+56900000110",)) == (person,)
    assert _one(db, "select role, person_id::text, confirmation from crm.opportunity_participant "
                    "where opportunity_id = %s", (opp,)) == ("technical", person, "confirmed")
    assert _one(db, "select qualification from crm.note where id = %s", (out["note_id"],)) == (_Q,)
    assert _one(db, "select count(*) from crm.note where subject_kind = 'opportunity' and subject_id = %s "
                    "and note_kind is null", (opp,)) == (1,)


def test_interesado_links_open_case(client, db, operators):
    rid = org_finding(db, phone="+56900000111")
    oid = promote(db, operators, rid)
    opp = case(db, operators, oid)
    opportunities = _one(db, "select count(*) from crm.opportunity")
    contact = {**_CONTACT, "person_name": "Persona Ficticia Caso Abierto", "email": "caso@ficticio-abierto.invalid",
               "buyer_role": "purchasing"}
    r = _log(client, operators, rid, "interesado", qualification=_Q, contact=contact)
    assert r.status_code == 200, r.text
    out = r.json()
    assert (out["opportunity_id"], out["linked_existing_case"]) == (opp, True)
    assert _one(db, "select count(*) from crm.opportunity") == opportunities
    assert _one(db, "select role from crm.opportunity_participant where opportunity_id = %s", (opp,)) == (
        "purchasing",)
    assert _one(db, "select count(*) from crm.note where subject_kind = 'opportunity' and subject_id = %s",
                (opp,)) == (1,)


def test_idempotent_double_submit(client, db, operators):
    rid = org_finding(db, phone="+56900000112")
    key = str(uuid.uuid4())
    first = _log(client, operators, rid, "no_contesto", key=key)
    before = _counts(db)
    second = _log(client, operators, rid, "no_contesto", key=key)
    assert first.status_code == second.status_code == 200, second.text
    assert second.json()["note_id"] == first.json()["note_id"] and second.json()["replayed"] is True
    assert _counts(db) == before


def test_blocked_finding_refused(client, db, operators):
    rid = org_finding(db, phone="+56900000113", website="https://ficticio-bloqueado.invalid")
    blocked_domain(db, "ficticio-bloqueado.invalid")
    before = _counts(db)
    r = _log(client, operators, rid, "no_contesto")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "prospect_blocked"
    assert _counts(db) == before


def test_viewer_cannot_log(client, db, operators):
    rid = org_finding(db, phone="+56900000114")
    assert _log(client, operators, rid, "no_contesto", role="viewer").status_code == 403


def _two_same_name_orgs(db, name: str) -> list[str]:
    with _owner(db) as conn:
        return [conn.execute("insert into crm.organization (kind, name, confirmation) values ('laboratory', %s, "
                             "'confirmed') returning id::text", (name,)).fetchone()[0] for _ in range(2)]


def test_ambiguous_org_lists_candidates_and_can_be_chosen(client, db, operators):
    rid = org_finding(db, phone="+56900000115")
    name = _one(db, "select payload->>'organization_name' from evidence.source_record where id = %s", (rid,))[0]
    a, b = _two_same_name_orgs(db, name)
    before = _counts(db)
    r = _log(client, operators, rid, "no_contesto")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "organization_ambiguous"
    assert sorted(c["organization_id"] for c in r.json()["detail"]["candidates"]) == sorted([a, b])
    assert all(c["name"] == name for c in r.json()["detail"]["candidates"])
    assert _counts(db) == before
    ok = _log(client, operators, rid, "no_contesto", organization_id=b)
    assert ok.status_code == 200, ok.text
    assert ok.json()["organization_id"] == b


def test_chosen_org_must_be_a_candidate(client, db, operators):
    rid = org_finding(db, phone="+56900000116")
    with _owner(db) as conn:
        other = conn.execute("insert into crm.organization (kind, name, confirmation) values ('laboratory', "
                             "'Otra Institución Ficticia', 'confirmed') returning id::text").fetchone()[0]
    before = _counts(db)
    r = _log(client, operators, rid, "no_contesto", organization_id=other)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "organization_not_candidate"
    assert _counts(db) == before


@pytest.mark.parametrize("scope, value", [("address", "jefa@ficticio-optout.invalid"),
                                          ("domain", "ficticio-optout.invalid")])
def test_interesado_contact_blocked(client, db, operators, scope, value):
    rid = org_finding(db, phone="+56900000117" if scope == "address" else "+56900000118")
    with _owner(db) as conn:
        conn.execute("insert into outbound.contact_control (scope, value_norm, kind, purpose, reason, source) "
                     "values (%s, %s, 'block', 'all', 'Se dio de baja', 'operator_command') on conflict do nothing",
                     (scope, value))
    before = _counts(db)
    r = _log(client, operators, rid, "interesado", qualification=_Q,
             contact={**_CONTACT, "email": "jefa@ficticio-optout.invalid"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "contact_blocked"
    assert _counts(db) == before


@pytest.mark.parametrize("phone", [None, "+56900000120"])
def test_repeat_interesado_without_email_reuses_the_person(client, db, operators, phone):
    rid = org_finding(db, phone="+56900000119" if phone is None else "+56900000121")
    name = f"Persona Ficticia Sin Correo {phone or 'sin fono'}"
    contact = {k: v for k, v in _CONTACT.items() if k != "email"} | {"person_name": name}
    if phone:
        contact["phone"] = phone
    first = _log(client, operators, rid, "interesado", qualification=_Q, contact=contact)
    assert first.status_code == 200, first.text
    # the second call writes the name with other spacing/case: still the same person
    second = _log(client, operators, rid, "interesado", qualification=_Q,
                  contact={**contact, "person_name": f"  {name.upper()} "})
    assert second.status_code == 200, second.text
    opp = first.json()["opportunity_id"]
    assert second.json()["opportunity_id"] == opp and second.json()["linked_existing_case"] is True
    assert _one(db, "select count(*) from crm.person where lower(btrim(display_name)) = lower(%s)", (name,)) == (1,)
    assert _one(db, "select count(*) from crm.opportunity_participant where opportunity_id = %s", (opp,)) == (1,)


def test_interesado_new_email_lands_on_the_known_person(client, db, operators):
    rid = org_finding(db, phone="+56900000122")
    name = "Persona Ficticia Correo Después"
    contact = {k: v for k, v in _CONTACT.items() if k != "email"} | {"person_name": name}
    first = _log(client, operators, rid, "interesado", qualification=_Q, contact=contact)
    assert first.status_code == 200, first.text
    second = _log(client, operators, rid, "interesado", qualification=_Q,
                  contact={**contact, "email": "despues@ficticio-correo.invalid"})
    assert second.status_code == 200, second.text
    (person,) = _one(db, "select id::text from crm.person where display_name = %s", (name,))
    assert _one(db, "select count(*) from crm.person where display_name = %s", (name,)) == (1,)
    assert _one(db, "select person_id::text from crm.contact_point where kind = 'email' and value_norm = %s",
                ("despues@ficticio-correo.invalid",)) == (person,)
    assert _one(db, "select count(*) from crm.opportunity_participant where opportunity_id = %s",
                (first.json()["opportunity_id"],)) == (1,)


def test_account_view_reads_the_call(client, db, operators):
    """«Cuenta»: the org page shows each person's buying role, the call's qualification and next date,
    and «¿Ya lo tenemos?» names an organisation finding as such, with its CRM institution."""
    from origenlab_api.v2.crm_workspace import CrmWorkspaceRepository

    rid = org_finding(db, phone="+56900000124")
    name = "Persona Ficticia Cuenta"
    r = _log(client, operators, rid, "interesado", qualification=_Q,
             contact={**_CONTACT, "person_name": name, "email": "cuenta@ficticio-cuenta.invalid"})
    assert r.status_code == 200, r.text
    org = r.json()["organization_id"]
    repo = CrmWorkspaceRepository(psycopg.connect, runtime_dsn(db))
    card = repo.organization_authoring(org)
    person = next(p for p in card["people"] if p["display_name"] == name)
    assert person["buyer_roles"] == ["technical"]
    call = next(n for n in card["notes"] if n["note_kind"] == "llamada")
    assert call["qualification"] == _Q and call["call_reason"] is None and call["call_next_at"] is None

    (org_name,) = _one(db, "select payload->>'organization_name' from evidence.source_record where id = %s", (rid,))
    hit = next(p for p in repo.lookup(org_name)["prospects"] if p["finding_id"] == rid)
    assert hit["kind"] == "organizacion" and hit["organization_id"] == org


# ── the call changes only the number dialled, on this organisation ──────────────────────────

def _edit_phone(client, operators, rid, phone, url="https://example.invalid/contacto"):
    r = client.post("/v2/commands/edit-prospect", json={"finding_id": rid, "changes": {
        "phone": phone, "phone_source_url": url}}, headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm,
                                                          "Idempotency-Key": str(uuid.uuid4())})
    assert r.status_code == 200, r.text


def _cp(db, value):
    return _one(db, "select confirmation, status, note, version from crm.contact_point "
                    "where kind = 'phone' and value_norm = %s", (value,))


def test_numero_malo_on_a_hand_found_phone_takes_the_org_out(client, db, operators):
    rid = org_finding(db, phone="+56900000130")
    assert _log(client, operators, rid, "numero_malo", phone="+56900000130").status_code == 200
    assert rid not in _ids(_queue(db))
    _edit_phone(client, operators, rid, "+56900000131")
    item = next(i for i in _queue(db)["items"] if i["finding_id"] == rid)
    assert item["phone"] == "+56900000131"
    r = _log(client, operators, rid, "numero_malo", phone=item["phone"])
    assert r.status_code == 200, r.text
    assert _cp(db, "+56900000131")[1] == "inactive"
    assert rid not in _ids(_queue(db))


def test_a_number_of_another_subject_is_never_touched(client, db, operators):
    with _owner(db) as conn:
        other = conn.execute("insert into crm.organization (kind, name, confirmation) values ('laboratory', "
                             "'Central Ficticia Compartida', 'confirmed') returning id::text").fetchone()[0]
        person = conn.execute("insert into crm.person (display_name, confirmation) values "
                              "('Persona Ficticia Ajena', 'confirmed') returning id::text").fetchone()[0]
        conn.execute("insert into crm.contact_point (kind, value_norm, value_display, organization_id, usage, "
                     "confirmation, note) values ('phone', '+56900000132', '+56900000132', %s, "
                     "'individual_owner_unknown', 'machine_proposed', 'nota ajena')", (other,))
        conn.execute("insert into crm.contact_point (kind, value_norm, value_display, person_id, usage, "
                     "confirmation, note) values ('phone', '+56900000133', '+56900000133', %s, 'personal', "
                     "'machine_proposed', 'móvil ajeno')", (person,))
    before = {v: _cp(db, v) for v in ("+56900000132", "+56900000133")}
    rid = org_finding(db, phone="+56900000132")  # the load carries the shared switchboard
    for outcome in ("contesto", "numero_malo"):
        assert _log(client, operators, rid, outcome, phone="+56900000132").status_code == 200
    assert _log(client, operators, rid, "contesto", phone="+56900000133").status_code == 200
    _edit_phone(client, operators, rid, "+56900000133")
    _edit_phone(client, operators, rid, "+56900000132")
    assert {v: _cp(db, v) for v in before} == before


def test_a_reached_call_confirms_only_the_number_dialled(client, db, operators):
    rid = org_finding(db, phone="+56900000135")  # P2, loaded
    oid = promote(db, operators, rid)
    with _owner(db) as conn:  # P1, already confirmed on the institution
        conn.execute("insert into crm.contact_point (kind, value_norm, value_display, organization_id, usage, "
                     "confirmation) values ('phone', '+56900000134', '+56900000134', %s, "
                     "'individual_owner_unknown', 'confirmed')", (oid,))
    assert _log(client, operators, rid, "contesto", phone="+56900000134").status_code == 200
    assert _cp(db, "+56900000135")[0] == "machine_proposed"


def test_a_confirmation_keeps_the_earlier_note(client, db, operators):
    rid = org_finding(db, phone="+56900000136")
    oid = promote(db, operators, rid)
    with _owner(db) as conn:
        conn.execute("insert into crm.contact_point (kind, value_norm, value_display, organization_id, usage, "
                     "confirmation, note) values ('phone', '+56900000136', '+56900000136', %s, "
                     "'individual_owner_unknown', 'machine_proposed', 'nota previa')", (oid,))
    assert _log(client, operators, rid, "contesto", phone="+56900000136").status_code == 200
    confirmation, _, note, _ = _cp(db, "+56900000136")
    assert confirmation == "confirmed" and note.startswith("nota previa · confirmado por llamada ")


def test_a_person_finding_is_not_called(client, db, operators):
    rid = finding(db, email="persona@ficticio-llamada.invalid")
    before = _counts(db)
    r = _log(client, operators, rid, "no_contesto")
    assert r.status_code == 422 and r.json()["detail"]["code"] == "not_an_organization"
    assert _counts(db) == before
