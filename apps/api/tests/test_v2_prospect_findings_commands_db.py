"""`review-prospect` and `contact-prospect` («Prospectos») against a disposable database, as `origenlab_api`.

`contact-prospect` is the promotion of DOMAIN.md §5: the person, their email, the institution and its
`prospect` role, in one transaction, re-checking Bajas at the moment of the click. Every value is
invented (public repository).
"""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timedelta

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_v2_prospect_findings_reads_db import (
    SANTIAGO,
    _Lookup,
    _owner,
    blocked,
    finding,
    known_contact,
    organization,
    verdict,
)
from v2_command_harness import build_disposable_database, needs_db, runtime_dsn

from origenlab_api.commercial_operator_identity import OPERATOR_EMAIL_HEADER
from origenlab_api.v2.identity import LocalDevIdentity, OperatorIdentity
from origenlab_api.v2.prospect_findings.commands import V2ProspectCommandRepository
from origenlab_api.v2.prospect_findings.reads import ProspectFindingReadRepository
from origenlab_api.v2.prospect_findings.routes import prospect_command_router, prospect_read_router

pytestmark = needs_db
LOOPBACK = "postgresql://origenlab_api:pw@127.0.0.1:54332/origenlab_dev"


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
                    (f"{role}-contactar@example.test", f"Operador {role}", role)).fetchone()[0],
                email_norm=f"{role}-contactar@example.test", display_name=f"Operador {role}", role=role,
                status="active")
    return out


@pytest.fixture
def client(db, operators) -> TestClient:
    app = FastAPI()
    app.include_router(prospect_read_router)
    app.include_router(prospect_command_router)
    app.state.v2_prospect_read_repository = ProspectFindingReadRepository(psycopg.connect, runtime_dsn(db))
    app.state.v2_prospect_command_repository = V2ProspectCommandRepository(psycopg.connect, runtime_dsn(db))
    app.state.v2_identity = LocalDevIdentity(LOOPBACK, _Lookup(operators))
    return TestClient(app)


def _post(client, operators, path, body, *, role="sales", key=None):
    return client.post(f"/v2/commands/{path}", json=body,
                       headers={OPERATOR_EMAIL_HEADER: operators[role].email_norm,
                                "Idempotency-Key": key or str(uuid.uuid4())})


def _one(db, sql, params=()):
    with _owner(db) as conn:
        return conn.execute(sql, params).fetchone()


def _count(db, sql, params=()):
    return _one(db, sql, params)[0]


def _crm_rows(db):
    return _count(db, "select (select count(*) from crm.person) + (select count(*) from crm.contact_point)"
                      " + (select count(*) from crm.organization) + (select count(*) from crm.affiliation)"
                      " + (select count(*) from crm.organization_relationship)")


# ── review-prospect ──────────────────────────────────────────────────────────────────────────

def test_review_descartar_requires_reason(client, db, operators):
    rid = finding(db, email="r1@example.test")
    r = _post(client, operators, "review-prospect", {"finding_id": rid, "verdict": "descartar"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "reason_required"
    ok = _post(client, operators, "review-prospect",
               {"finding_id": rid, "verdict": "descartar", "reason": "No es nuestro rubro"})
    assert ok.status_code == 200, ok.text
    assert _one(db, "select verdict, reason from crm.prospect_review where source_record_id = %s", (rid,)) == (
        "descartar", "No es nuestro rubro")
    assert _count(db, "select count(*) from crm.domain_event where aggregate_id = %s and "
                      "event_type = 'source_record.prospect_reviewed'", (rid,)) == 1


def test_review_mas_tarde_requires_future_date(client, db, operators):
    rid = finding(db, email="r2@example.test")
    today = datetime.now(SANTIAGO).date()
    for remind in (None, today.isoformat()):
        r = _post(client, operators, "review-prospect", {"finding_id": rid, "verdict": "mas_tarde", "remind_on": remind})
        assert r.status_code == 422 and r.json()["detail"]["code"] == "remind_on_must_be_future"
    ok = _post(client, operators, "review-prospect",
               {"finding_id": rid, "verdict": "mas_tarde", "remind_on": (today + timedelta(days=7)).isoformat()})
    assert ok.status_code == 200


def test_review_reabrir_after_descartar_and_not_twice(client, db, operators):
    rid = finding(db, email="r3@example.test")
    _post(client, operators, "review-prospect", {"finding_id": rid, "verdict": "descartar", "reason": "Otro"})
    assert _post(client, operators, "review-prospect", {"finding_id": rid, "verdict": "reabrir"}).status_code == 200
    again = _post(client, operators, "review-prospect", {"finding_id": rid, "verdict": "reabrir"})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "prospect_already_open"


def test_review_viewer_refused_403(client, db, operators):
    rid = finding(db, email="r4@example.test")
    r = _post(client, operators, "review-prospect", {"finding_id": rid, "verdict": "descartar", "reason": "x"},
              role="viewer")
    assert r.status_code == 403


def test_review_unknown_finding_404(client, operators):
    r = _post(client, operators, "review-prospect",
              {"finding_id": str(uuid.uuid4()), "verdict": "descartar", "reason": "x"})
    assert r.status_code == 404 and r.json()["detail"]["code"] == "prospect_not_found"


# ── contact-prospect ─────────────────────────────────────────────────────────────────────────

def test_contact_creates_person_email_org_and_prospect_role(client, db, operators):
    rid = finding(db, email="nueva.persona@nuevo.example.test", org="Instituto Ficticio Nuevo",
                  person="Nueva Persona")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    body = r.json()
    person = _one(db, "select display_name from crm.person where id = %s", (body["person_id"],))
    assert person == ("Nueva Persona",)
    assert _one(db, "select person_id::text from crm.contact_point where kind = 'email' and value_norm = %s",
                ("nueva.persona@nuevo.example.test",)) == (body["person_id"],)
    assert _one(db, "select name from crm.organization where id = %s", (body["organization_id"],)) == (
        "Instituto Ficticio Nuevo",)
    assert _count(db, "select count(*) from crm.organization_relationship where organization_id = %s "
                      "and role = 'prospect' and valid_to is null", (body["organization_id"],)) == 1
    assert _count(db, "select count(*) from crm.affiliation where person_id = %s and organization_id = %s",
                  (body["person_id"], body["organization_id"])) == 1
    assert _one(db, "select review_status from evidence.source_record where id = %s", (rid,)) == ("promoted",)
    assert _count(db, "select count(*) from evidence.assertion where source_record_id = %s "
                      "and resolution = 'unresolved'", (rid,)) == 0
    review = _one(db, "select verdict, reason from crm.prospect_review where source_record_id = %s", (rid,))
    assert review == ("contactar", "fuente: https://example.test/paper")


def test_contact_links_org_by_domain_when_name_differs(client, db, operators):
    oid = organization(db, "Universidad Ficticia de Prueba", "ufp.example.test")
    rid = finding(db, email="investigadora@ufp.example.test", org="U. Ficticia de Prueba")
    before = _count(db, "select count(*) from crm.organization")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == oid
    assert _count(db, "select count(*) from crm.organization") == before


def test_contact_refuses_ambiguous_org_with_candidates(client, db, operators):
    a = organization(db, "Instituto Ficticio Gemelo", "gemelo.example.test")
    b = organization(db, "Instituto Ficticio Gemelo")
    rid = finding(db, email="p@gemelo.example.test", org="Instituto Ficticio Gemelo")
    before = _crm_rows(db)
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "organization_ambiguous"
    assert {c["id"] for c in detail["candidates"]} == {a, b}
    assert _crm_rows(db) == before


def test_contact_with_chosen_org_id_links_it(client, db, operators):
    organization(db, "Instituto Ficticio Elegido", "elegido.example.test")
    chosen = organization(db, "Instituto Ficticio Elegido")
    rid = finding(db, email="q@elegido.example.test", org="Instituto Ficticio Elegido")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid, "organization_id": chosen})
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == chosen


def test_contact_create_new_organization_when_asked(client, db, operators):
    organization(db, "Instituto Ficticio Otro", "otro.example.test")
    organization(db, "Instituto Ficticio Otro")
    rid = finding(db, email="z@otro.example.test", org="Instituto Ficticio Otro")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid, "create_new_organization": True})
    assert r.status_code == 200, r.text
    assert _count(db, "select count(*) from crm.organization where name = 'Instituto Ficticio Otro'") == 3


def test_contact_does_not_add_prospect_role_to_customer(client, db, operators):
    oid = organization(db, "Cliente Ficticio Existente", "cliente.example.test")
    with _owner(db) as conn:
        conn.execute("insert into crm.organization_relationship (organization_id, role, valid_from) "
                     "values (%s, 'customer', current_date - 30)", (oid,))
    rid = finding(db, email="nuevo@cliente.example.test", org="Cliente Ficticio Existente")
    assert _post(client, operators, "contact-prospect", {"finding_id": rid}).status_code == 200
    assert _count(db, "select count(*) from crm.organization_relationship where organization_id = %s "
                      "and role = 'prospect'", (oid,)) == 0


def test_contact_refused_when_blocked_since_listing(client, db, operators):
    rid = finding(db, email="se.dio.de.baja@example.test")
    listed = client.get("/v2/prospect-findings", params={"limit": 200},
                        headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm}).json()
    assert rid in [i["id"] for i in listed["items"]]
    blocked(db, "se.dio.de.baja@example.test")
    before = _crm_rows(db)
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "prospect_blocked"
    assert "Bajas" in r.json()["detail"]["message"]
    assert _crm_rows(db) == before
    assert _count(db, "select count(*) from crm.prospect_review where source_record_id = %s", (rid,)) == 0


def test_contact_is_idempotent_on_replay(client, db, operators):
    rid = finding(db, email="doble.clic@example.test")
    key = str(uuid.uuid4())
    first = _post(client, operators, "contact-prospect", {"finding_id": rid}, key=key)
    second = _post(client, operators, "contact-prospect", {"finding_id": rid}, key=key)
    assert first.status_code == second.status_code == 200
    assert second.json()["replayed"] is True
    assert {k: v for k, v in first.json().items() if k != "replayed"} == {
        k: v for k, v in second.json().items() if k != "replayed"}
    assert _count(db, "select count(*) from crm.contact_point where value_norm = 'doble.clic@example.test'") == 1
    assert _count(db, "select count(*) from crm.prospect_review where source_record_id = %s", (rid,)) == 1


def test_contact_twice_with_new_key_is_refused(client, db, operators):
    rid = finding(db, email="ya.contactado@example.test")
    assert _post(client, operators, "contact-prospect", {"finding_id": rid}).status_code == 200
    again = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "prospect_already_contacted"


def test_contact_known_email_links_existing_person(client, db, operators):
    with _owner(db) as conn:
        pid = conn.execute("insert into crm.person (display_name, confirmation, status) values "
                           "('Persona Ya Conocida', 'machine_proposed', 'active') returning id::text").fetchone()[0]
        conn.execute("insert into crm.contact_point (kind, value_norm, value_display, person_id, usage, confirmation) "
                     "values ('email', 'ya.conocida@example.test', 'ya.conocida@example.test', %s, 'personal', "
                     "'machine_proposed')", (pid,))
    rid = finding(db, email="ya.conocida@example.test", org="Instituto Ficticio Conocida")
    before = _count(db, "select count(*) from crm.person")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["person_id"] == pid
    assert _count(db, "select count(*) from crm.person") == before
    assert _count(db, "select count(*) from crm.affiliation where person_id = %s", (pid,)) == 1


def test_contact_unattributed_email_is_claimed_by_new_person(client, db, operators):
    known_contact(db, "sin.duenio@example.test")
    rid = finding(db, email="sin.duenio@example.test")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert _count(db, "select count(*) from crm.contact_point where value_norm = 'sin.duenio@example.test'") == 1
    assert _one(db, "select person_id::text from crm.contact_point where value_norm = 'sin.duenio@example.test'") == (
        r.json()["person_id"],)


def test_contact_without_email_creates_person_and_org_only(client, db, operators):
    rid = finding(db, email=None, org="Laboratorio Ficticio Sin Correo")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert _count(db, "select count(*) from crm.contact_point where person_id = %s", (r.json()["person_id"],)) == 0


def test_contact_viewer_refused_403(client, db, operators):
    rid = finding(db, email="viewer.no@example.test")
    assert _post(client, operators, "contact-prospect", {"finding_id": rid}, role="viewer").status_code == 403


def test_contacted_finding_moves_to_contactados(client, db, operators):
    rid = finding(db, email="movido@example.test")
    _post(client, operators, "contact-prospect", {"finding_id": rid})
    body = client.get("/v2/prospect-findings", params={"view": "contactados", "limit": 200},
                      headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm}).json()
    assert rid in [i["id"] for i in body["items"]]
    assert date.fromisoformat(body["items"][0]["latest_verdict"]["reviewed_at"][:10])


# ── institution matching (final review #2, #3) ───────────────────────────────────────────────

def test_contact_links_org_by_website_when_email_is_free_mail(client, db, operators):
    oid = organization(db, "Universidad Ficticia Web", "ufweb.example.test")
    rid = finding(db, email="investigador.web@gmail.com", org="U. Ficticia Web", website="https://www.ufweb.example.test")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == oid


def test_contact_links_org_by_parent_domain_of_faculty_subdomain(client, db, operators):
    oid = organization(db, "Universidad Ficticia Madre", "umadre.example.test")
    rid = finding(db, email="docente@quimica.umadre.example.test", org="Facultad de Química Ficticia")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == oid


def test_most_specific_domain_wins_over_its_parent(client, db, operators):
    organization(db, "Universidad Ficticia Grande", "ugrande.example.test")
    faculty = organization(db, "Facultad Ficticia de Ciencias", "ciencias.ugrande.example.test")
    rid = finding(db, email="p@ciencias.ugrande.example.test", org="Facultad de Ciencias")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] == faculty


def test_removed_domain_does_not_match(client, db, operators):
    oid = organization(db, "Instituto Ficticio Mudado", "mudado.invalid")
    with _owner(db) as conn:
        conn.execute("update crm.organization_domain set removed_at = now(), remove_reason = 'ya no es suyo', "
                     "removed_by_operator_id = %s where organization_id = %s", (operators["sales"].operator_id, oid))
    rid = finding(db, email="alguien@mudado.invalid", org="Otro Instituto Ficticio")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["organization_id"] != oid


def test_new_org_from_free_mail_registers_the_website_domain(client, db, operators):
    rid = finding(db, email="labx@gmail.com", org="Laboratorio Ficticio Equis", website="https://www.labequis.invalid/contacto")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert _count(db, "select count(*) from crm.organization_domain where organization_id = %s and domain_norm = %s",
                  (r.json()["organization_id"], "labequis.invalid")) == 1


# ── a finding with no person (final review #4) ───────────────────────────────────────────────

def test_contact_without_person_promotes_only_the_institution(client, db, operators):
    with _owner(db) as conn:
        rid = conn.execute(
            "insert into evidence.source_record (kind, dedupe_key, payload, source_uri, review_status) values "
            "('prospect_finding', 'prospect:manual:sin-persona:lab', %s::jsonb, 'https://example.test/r', 'pending') "
            "returning id::text",
            (json.dumps({"source": "industria_sag", "external_id": "sin-persona", "person_name": None,
                         "organization_name": "Laboratorio Ficticio Sin Persona", "why_now": "Registro SAG",
                         "email": "contacto@lsp.example.test", "email_source_url": "https://example.test/r",
                         "sources": [["registro", "https://example.test/r"]]}),)).fetchone()[0]
    people = _count(db, "select count(*) from crm.person")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert r.json()["person_id"] is None
    assert _count(db, "select count(*) from crm.person") == people
    assert _count(db, "select count(*) from crm.person where display_name = 'Laboratorio Ficticio Sin Persona'") == 0
    assert _one(db, "select organization_id::text, person_id from crm.contact_point where value_norm = 'contacto@lsp.example.test'") == (
        r.json()["organization_id"], None)


def test_hosting_platform_parent_is_never_the_institution(client, db, operators):
    organization(db, "Proveedor de Sitios Ficticio", "wixsite.com")
    rid = finding(db, email="lab@gmail.com", org="Laboratorio Ficticio Alojado", website="https://labalojado.wixsite.com/inicio")
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert _one(db, "select name from crm.organization where id = %s", (r.json()["organization_id"],)) == (
        "Laboratorio Ficticio Alojado",)


# ──────────────────────────────────────────────────────────── edit-prospect ──


def test_edit_adds_the_found_email_and_contactar_uses_it(client, db, operators):
    """Owner 2026-10-25: the person's email was found by hand — the card carries it, the legal trail
    names where it came from, and «Contactar» creates the contact with it. The finding is untouched."""
    rid = finding(db, org="Instituto Ficticio Editado", person="Persona Sin Correo")
    r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {
        "email": "  Persona.Hallada@editado.example.test ", "email_source_note": "sitio del instituto",
        "role": "Directora", "person_name": "Persona Sin Correo"}})
    assert r.status_code == 200, r.text
    assert r.json()["fields"] == ["email", "email_source_note", "role"]  # the unchanged name is not stored
    assert _one(db, "select payload->>'email' from evidence.source_record where id = %s", (rid,)) == (None,)
    card = client.get(f"/v2/prospect-findings/{rid}", headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm}).json()
    assert (card["email"], card["role"], card["email_source_note"]) == (
        "persona.hallada@editado.example.test", "Directora", "sitio del instituto")
    assert card["email_source_url"] is None and card["edited"]["by"] == "Operador sales"
    r = _post(client, operators, "contact-prospect", {"finding_id": rid})
    assert r.status_code == 200, r.text
    assert _one(db, "select person_id::text from crm.contact_point where kind = 'email' and value_norm = %s",
                ("persona.hallada@editado.example.test",)) == (r.json()["person_id"],)
    assert _one(db, "select reason from crm.prospect_review where source_record_id = %s and verdict = 'contactar'",
                (rid,)) == ("fuente: sitio del instituto",)


def test_an_edited_email_is_classified_again(client, db, operators):
    rid = finding(db, org="Instituto Reclasificado")
    known_contact(db, "ya.conocida@reclasificado.example.test")
    _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {
        "email": "ya.conocida@reclasificado.example.test", "email_source_url": "https://example.test/equipo"}})
    card = client.get(f"/v2/prospect-findings/{rid}", headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm}).json()
    assert card["state"] == "known" and "El correo ya está en el CRM" in card["reasons"]


def test_edit_refusals(client, db, operators):
    rid = finding(db, email="con.correo@refusal.example.test")
    for changes, code in (
        ({"email": "otra@refusal.example.test"}, "email_source_required"),
        ({"score": 99}, "invalid_field"),
        ({"email": "no-es-correo"}, "invalid_field"),
        ({"website": "ftp://x"}, "invalid_field"),
        ({"organization_name": " "}, "invalid_field"),
        ({"role": "Investigadora"}, "no_changes"),
    ):
        r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": changes})
        assert r.status_code == 422, (changes, r.text)
        assert r.json()["detail"]["code"] == code, (changes, r.text)
    assert _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {"role": "x"}},
                 role="viewer").status_code == 403
    verdict(db, operators, rid, "contactar", reason="fuente: x")
    r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {"role": "x"}})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "prospect_already_contacted"
    assert _count(db, "select count(*) from crm.prospect_edit where source_record_id = %s", (rid,)) == 0


def test_a_null_clears_a_field_and_the_later_correction_wins(client, db, operators):
    rid = finding(db, email="limpiar@campos.example.test")
    _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {"unit": None, "phone": "+56 2 2222 0000",
                                                                            "phone_source_url": "https://example.test/tel"}})
    _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {"phone": "+56 9 1111 0000",
                                                                            "phone_source_url": "https://example.test/tel2",
                                                                            "equipment": ["Balanzas", " ", "Hornos"]}})
    card = client.get(f"/v2/prospect-findings/{rid}", headers={OPERATOR_EMAIL_HEADER: operators["sales"].email_norm}).json()
    assert (card["unit"], card["phone"], card["equipment"]) == (None, "+56911110000", ["Balanzas", "Hornos"])
    assert card["email_source_url"] == "https://example.test/paper"  # the email was not edited


def test_edit_phone_requires_source_url(client, db, operators):
    rid = finding(db)
    for changes in ({"phone": "+56900000010"}, {"phone": "+56900000010", "phone_source_url": "no-es-enlace"},
                    {"phone": "12", "phone_source_url": "https://example.invalid/tel"}):
        r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": changes})
        assert r.status_code == 422, (changes, r.text)
    assert _count(db, "select count(*) from crm.prospect_edit where source_record_id = %s", (rid,)) == 0


def test_edit_phone_normalises_e164(client, db, operators):
    rid = finding(db)
    r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {
        "phone": " +56 9 0000 0011 ", "phone_source_url": "https://example.invalid/tel"}})
    assert r.status_code == 200, r.text
    assert _one(db, "select changes->>'phone', changes->>'phone_source_url' from crm.prospect_edit "
                    "where source_record_id = %s", (rid,)) == ("+56900000011", "https://example.invalid/tel")


def test_a_phone_found_after_a_call_joins_the_institution(client, db, operators):
    from test_v2_prospect_calls_db import contact_assertion, org_finding, promote
    rid = org_finding(db, phone=None)
    org = promote(db, operators, rid)
    contact_assertion(db, rid, "phone", "+56900000012", "https://example.invalid/prop")
    # «Confirmar» the proposal = the same edit with its number and page
    r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": {
        "phone": "+56900000012", "phone_source_url": "https://example.invalid/prop"}})
    assert r.status_code == 200, r.text
    assert _one(db, "select usage, confirmation, note, origin_source_record_id::text from crm.contact_point "
                    "where kind = 'phone' and value_norm = '+56900000012' and organization_id = %s", (org,)) == (
        "individual_owner_unknown", "confirmed", "fuente: https://example.invalid/prop", rid)


def test_the_relaxed_lock_covers_only_phone_edits_on_org_prospects(client, db, operators):
    from test_v2_prospect_calls_db import org_finding, promote
    person = finding(db)
    verdict(db, operators, person, "contactar", reason="fuente: x")
    org = org_finding(db)
    promote(db, operators, org)
    verdict(db, operators, org, "contactar", reason="fuente: x")
    url = "https://example.invalid/tel"
    for rid, changes in (
        (person, {"phone": "+56900000030", "phone_source_url": url}),  # a person finding stays locked
        (org, {"role": "x"}),  # so does any other field
        (org, {"phone_source_url": url}),  # a page without a number
        (org, {"phone": None, "phone_source_url": url}),
    ):
        r = _post(client, operators, "edit-prospect", {"finding_id": rid, "changes": changes})
        assert r.status_code == 409 and r.json()["detail"]["code"] == "prospect_already_contacted", (changes, r.text)
    assert _post(client, operators, "edit-prospect", {"finding_id": org, "changes": {
        "phone": "+56900000031", "phone_source_url": url}}).status_code == 200


# ──────────────────────────────────────────────────────────── «¿Ya lo tenemos?» ──


def test_lookup_finds_an_email_everywhere_it_is(db, operators):
    from origenlab_api.v2.crm_workspace import CrmWorkspaceRepository
    from test_v2_prospect_findings_reads_db import mailed

    repo = CrmWorkspaceRepository(connect=psycopg.connect, dsn=runtime_dsn(db))
    oid = organization(db, "Universidad Ficticia Buscada", "buscada.example.test")
    known_contact(db, "alguien@buscada.example.test")
    mailed(db, "alguien@buscada.example.test", times=2)
    blocked(db, "alguien@buscada.example.test")
    rid = finding(db, email="alguien@buscada.example.test", org="Universidad Ficticia Buscada")
    out = repo.lookup("  Alguien@Buscada.example.test ")
    assert out["kind"] == "email" and out["found"] is True
    assert [o["organization_id"] for o in out["organizations"]] == [oid], (oid, out["organizations"], out["people"])
    assert out["mail"]["messages"] == 2
    assert [c["kind"] for c in out["controls"]] == ["block"]
    assert rid in [p["finding_id"] for p in out["prospects"]]

    by_domain = repo.lookup("@buscada.example.test")
    assert by_domain["kind"] == "domain" and by_domain["query"] == "buscada.example.test"
    assert "alguien@buscada.example.test" in [a["email"] for a in by_domain["addresses"]]
    assert by_domain["mail"]["messages"] >= 2

    by_name = repo.lookup("ficticia buscada")
    assert by_name["kind"] == "name" and oid in [o["organization_id"] for o in by_name["organizations"]]

    assert repo.lookup("nadie@ninguno-ficticio.invalid")["found"] is False
    assert repo.lookup("ab")["kind"] is None
