"""Prospect findings into evidence: one `prospect_finding` source record per finding and the
assertions a later `contact-prospect` promotion resolves. Rerunning a file writes nothing new."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from dataclasses import asdict
from pathlib import Path
from typing import Any, Literal

from origenlab_worker.prospects.finding import FindingRefused, ProspectFinding, dedupe_key, fold, parse_finding
from origenlab_worker.prospects.logo import fetch_logo

PROSPECTS_REQUIRED_PRIVILEGES: tuple[tuple[str, str], ...] = (
    ("evidence.source_record", "SELECT"), ("evidence.source_record", "INSERT"),
    ("evidence.assertion", "SELECT"), ("evidence.assertion", "INSERT"),
)
PROSPECTS_REQUIRED_POLICIES: frozenset[tuple[str, str, str]] = frozenset({
    ("evidence", "source_record", "origenlab_worker_select"),
    ("evidence", "source_record", "origenlab_worker_insert"),
    ("evidence", "assertion", "origenlab_worker_select"),
    ("evidence", "assertion", "origenlab_worker_insert"),
})

_INSERT_RECORD = """
insert into evidence.source_record (kind, dedupe_key, payload, source_uri, review_status)
values ('prospect_finding', %s, %s, %s, 'pending')
on conflict (dedupe_key) do nothing
returning id::text
"""
_INSERT_RECORD_NO_RETURN = """
insert into evidence.source_record (kind, dedupe_key, payload, source_uri, review_status)
values ('prospect_finding', %s, %s, %s, 'pending')
on conflict (dedupe_key) do nothing
"""
_INSERT_ASSERTION = """
insert into evidence.assertion (source_record_id, kind, value_norm, value)
values (%s, %s, %s, %s)
on conflict (source_record_id, kind, value_norm) do nothing
"""
# Batch form: the record is found by its dedupe key, so no ids travel back to Python.
_INSERT_ASSERTION_BY_KEY = """
insert into evidence.assertion (source_record_id, kind, value_norm, value)
select id, %s, %s, %s from evidence.source_record where dedupe_key = %s
on conflict (source_record_id, kind, value_norm) do nothing
"""
# One statement: for each key already loaded, the contact values it already has an assertion for.
_KNOWN = """
select s.dedupe_key,
       coalesce(array_agg(a.value_norm) filter (where a.kind = 'contact_address'), '{}')
from evidence.source_record s
left join evidence.assertion a on a.source_record_id = s.id
where s.dedupe_key = any(%s)
group by s.dedupe_key
"""

Fetch = Callable[[str], tuple[str, bytes] | None]
_ORG_ONLY = ("kind", "rut", "segment", "is_lab", "region", "comuna", "signals", "fit", "fit_why", "prior_status",
             "prior_detail", "phone_source", "phone_source_url", "phone_alt")


def _payload(f: ProspectFinding, logo: tuple[str, bytes] | None) -> dict[str, Any]:
    body = asdict(f)
    body["awarded_on"] = f.awarded_on.isoformat() if f.awarded_on else None
    body["equipment"] = list(f.equipment)
    body["keywords"] = list(f.keywords)
    body["sources"] = [[fact, url] for fact, url in f.sources]
    body["logo"] = ({"content_type": logo[0], "b64": base64.b64encode(logo[1]).decode("ascii")}
                    if logo else None)
    # Strip None optional fields to keep payloads compact; hidden_reason kept when set
    for key in ("salutation_sex", "program", "hidden_reason", *_ORG_ONLY):
        if body.get(key) is None:
            body.pop(key, None)
    return body


def _contact_rows(f: ProspectFinding) -> list[tuple[str, str, dict[str, Any]]]:
    """Assertions for the phone and email a finding carries. Organisations use the machine-proposed
    shape the queue reads (latest by created_at wins); people keep the original email-only shape."""
    if f.kind != "organizacion":
        return [("contact_address", f.email, {"address": f.email, "source_url": f.email_source_url,
                                              "source_year": f.email_source_year})] if f.email else []
    rows = []
    for kind, value, url in (("phone", f.phone, f.phone_source_url), ("email", f.email, f.email_source_url)):
        if value:
            rows.append(("contact_address", value, {"kind": kind, "value": value, "source_url": url,
                                                    "confirmation": "machine_proposed"}))
    return rows


def _assertion_rows(f: ProspectFinding) -> list[tuple[str, str, dict[str, Any]]]:
    return [("organization_name", fold(f.organization_name), {"organization_name": f.organization_name}),
            ("affiliation", fold(f"{f.person_name or ''}|{f.organization_name}"),
             {"person_name": f.person_name, "organization_name": f.organization_name, "role": f.role,
              "unit": f.unit}),
            *_contact_rows(f)]


def _first_source(f: ProspectFinding) -> str | None:
    return f.sources[0][1] if f.sources else f.email_source_url or f.website


def store_finding(cur: Any, f: ProspectFinding, logo: tuple[str, bytes] | None) -> Literal["inserted", "unchanged"]:
    cur.execute(_INSERT_RECORD, (dedupe_key(f), json.dumps(_payload(f, logo), ensure_ascii=False), _first_source(f)))
    row = cur.fetchone()
    if row is None:
        return "unchanged"
    for kind, value_norm, value in _assertion_rows(f):
        cur.execute(_INSERT_ASSERTION, (row[0], kind, value_norm, json.dumps(value, ensure_ascii=False)))
    return "inserted"


def _read(path: Path) -> tuple[list[ProspectFinding], list[dict[str, Any]]]:
    findings: list[ProspectFinding] = []
    refused: list[dict[str, Any]] = []
    for number, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            findings.append(parse_finding(json.loads(line)))
        except FindingRefused as exc:
            refused.append({"line": number, "reason": exc.reason})
        except (ValueError, TypeError):
            refused.append({"line": number, "reason": "not_json_object"})
    return findings, refused


def _classify(cur: Any, findings: list[ProspectFinding]) -> tuple[list[ProspectFinding], list[ProspectFinding]]:
    """(new findings, loaded ones whose phone/email has no assertion yet) — one statement."""
    cur.execute(_KNOWN, ([dedupe_key(f) for f in findings],))
    known = {key: set(norms) for key, norms in cur.fetchall()}
    new = [f for f in findings if dedupe_key(f) not in known]
    refresh = [f for f in findings if dedupe_key(f) in known and f.kind == "organizacion"
               and any(norm not in known[dedupe_key(f)] for _, norm, _ in _contact_rows(f))]
    return new, refresh


def load_findings(conn: Any, path: Path, *, apply: bool, fetch: Fetch = fetch_logo, batch: int = 500,
                  logos: bool = False) -> dict[str, Any]:
    """Read a JSON-lines file of findings. Dry run counts in one query; `apply` writes `batch` findings
    per transaction. A finding already loaded is never rewritten, but a new phone or email on it is
    added as one more contact assertion (the latest wins when read)."""
    findings, refused = _read(path)
    # the same key twice in one file is one finding: the first line
    first: dict[str, ProspectFinding] = {}
    for f in findings:
        first.setdefault(dedupe_key(f), f)
    findings = list(first.values())
    if not apply:
        with conn.cursor() as cur:
            new, refresh = _classify(cur, findings)
        return {"valid": len(findings), "would_insert": len(new), "would_update_contact": len(refresh),
                "refused": refused}
    counts = {"inserted": 0, "unchanged": 0, "updated_contact": 0}
    for start in range(0, len(findings), batch):
        chunk = findings[start:start + batch]
        with conn.transaction(), conn.cursor() as cur:
            new, refresh = _classify(cur, chunk)
            records = [(dedupe_key(f), json.dumps(_payload(f, fetch(f.website) if logos and f.website else None),
                                                  ensure_ascii=False), _first_source(f)) for f in new]
            cur.executemany(_INSERT_RECORD_NO_RETURN, records)
            cur.executemany(_INSERT_ASSERTION_BY_KEY, [
                (kind, norm, json.dumps(value, ensure_ascii=False), dedupe_key(f))
                for f, rows in [*((f, _assertion_rows(f)) for f in new), *((f, _contact_rows(f)) for f in refresh)]
                for kind, norm, value in rows])
        counts["inserted"] += len(new)
        counts["updated_contact"] += len(refresh)
        counts["unchanged"] += len(chunk) - len(new)
    return {**counts, "refused": refused}
