"""The prospect finding contract (`origenlab_worker.prospects.finding`): what a loader line must
carry before it may become evidence. Every value is invented."""

from __future__ import annotations

import pytest

from origenlab_worker.prospects.finding import FindingRefused, dedupe_key, parse_finding


def _raw(**over):
    base = {
        "source": "fondequip", "external_id": "EQM-0000", "person_name": "Ana Prueba",
        "organization_name": "Instituto Ficticio", "why_now": "Ganó un fondo de equipamiento",
        "email": "ana@example.test", "email_source_url": "https://example.test/paper",
        "equipment": ["Centrífuga"], "sources": [["fondo", "https://example.test/fondo"]],
        "confidence": "alta", "score": 80,
    }
    base.update(over)
    return base


def test_parse_finding_normalises_email():
    f = parse_finding(_raw(email=" MAILTO:Ana@Example.TEST "))
    assert f.email == "ana@example.test"


def test_parse_refuses_email_without_source():
    with pytest.raises(FindingRefused) as exc:
        parse_finding(_raw(email_source_url=None))
    assert exc.value.reason == "email_without_source"


def test_parse_refuses_non_linkedin_url_in_linkedin_field():
    with pytest.raises(FindingRefused) as exc:
        parse_finding(_raw(linkedin_person="https://example.test/in/ana"))
    assert exc.value.reason == "linkedin_not_linkedin"


def test_parse_refuses_non_http_link():
    with pytest.raises(FindingRefused) as exc:
        parse_finding(_raw(website="javascript:alert(1)"))
    assert exc.value.reason == "link_not_http"


def test_parse_refuses_unknown_source():
    with pytest.raises(FindingRefused) as exc:
        parse_finding(_raw(source="linkedin_scrape"))
    assert exc.value.reason == "unknown_source"


def test_parse_keeps_links_and_score():
    f = parse_finding(_raw(website="https://example.test", linkedin_org="https://www.linkedin.com/company/x",
                           score=120))
    assert f.website == "https://example.test"
    assert f.linkedin_org == "https://www.linkedin.com/company/x"
    assert f.score == 100  # clamped to 0–100
    assert f.equipment == ("Centrífuga",)
    assert f.sources == (("fondo", "https://example.test/fondo"),)


def test_dedupe_key_folds_accents():
    a = parse_finding(_raw(person_name=None, organization_name="Universidad de Concepción"))
    b = parse_finding(_raw(person_name=None, organization_name="universidad  de concepcion"))
    assert dedupe_key(a) == dedupe_key(b) == "prospect:fondequip:EQM-0000:universidad de concepcion"


def test_dedupe_key_prefers_person():
    assert dedupe_key(parse_finding(_raw())) == "prospect:fondequip:EQM-0000:ana prueba"


def _org(**over):
    base = {"source": "registro_publico", "kind": "organizacion", "external_id": "abc123",
            "organization_name": "Instituto Ficticio", "why_now": "ISO 17025", "segment": "agua_ambiente",
            "fit": "alta"}
    base.update(over)
    return base


def test_org_finding_minimal():
    f = parse_finding(_org())
    assert dedupe_key(f) == "prospect:registro_publico:abc123:instituto ficticio"
    assert (f.kind, f.segment, f.fit, f.person_name) == ("organizacion", "agua_ambiente", "alta", None)


def test_org_phone_normalised():
    f = parse_finding(_org(phone="(41) 200 0000", phone_source_registry="Directorio INN"))
    assert (f.phone, f.phone_source, f.phone_source_url) == ("+56412000000", "Directorio INN", None)


def test_org_phone_with_url_source():
    f = parse_finding(_org(phone="+56 9 0000 0000", phone_source_url="https://example.test/contacto"))
    assert (f.phone, f.phone_source, f.phone_source_url) == (
        "+56900000000", "https://example.test/contacto", "https://example.test/contacto")


def test_org_phone_without_source_is_sin_fuente():
    assert parse_finding(_org(phone="412000000")).phone_source == "sin_fuente"


def test_org_bad_segment_refused():
    with pytest.raises(ValueError, match="bad_segment"):
        parse_finding(_org(segment="x"))


def test_org_email_still_needs_source():
    with pytest.raises(FindingRefused) as exc:
        parse_finding(_org(email="info@example.invalid"))
    assert exc.value.reason == "email_without_source"


def test_org_rut_validated():
    assert parse_finding(_org(rut="12.345.678-5")).rut == "12345678-5"
    with pytest.raises(FindingRefused) as exc:
        parse_finding(_org(rut="12.345.678-4"))
    assert exc.value.reason == "bad_rut"


def test_org_malformed_rut_is_bad_rut():
    for rut in ("abc", "x-1", "-"):
        with pytest.raises(FindingRefused) as exc:
            parse_finding(_org(rut=rut))
        assert exc.value.reason == "bad_rut"


def test_org_is_lab_only_boolean():
    assert parse_finding(_org()).is_lab is False
    assert parse_finding(_org(is_lab=True)).is_lab is True
    for bad in ("true", 1, None):
        with pytest.raises(FindingRefused) as exc:
            parse_finding(_org(is_lab=bad))
        assert exc.value.reason == "bad_is_lab"


def test_org_incomplete_chilean_phone_is_dropped():
    f = parse_finding(_org(phone="12345", phone_alt="+56 41 200", phone_source_url="https://example.test/c"))
    assert (f.phone, f.phone_alt, f.phones_dropped) == (None, None, 2)
    assert parse_finding(_org(phone="412000000")).phone == "+56412000000"


def test_org_bad_phone_is_dropped_not_refused():
    f = parse_finding(_org(phone="no es un fono", phone_alt="+56900000000", phone_source_url="https://example.test/c"))
    assert (f.phone, f.phone_source, f.phone_source_url, f.phone_alt, f.phones_dropped) == (
        None, None, None, "+56900000000", 1)
