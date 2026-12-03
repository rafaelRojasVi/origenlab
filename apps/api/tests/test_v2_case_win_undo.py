"""`undo_case_win` — an admin takes a person's win back to the stage it came from (database).

Reuses the fixtures and helpers of `test_v2_case_won_command.py`. Every value is fictitious.
"""

from __future__ import annotations

import pytest

from origenlab_api.v2.case_commands import UNDO_CASE_WIN, UndoCaseWinBody
from origenlab_api.v2.commands import CommandRefused, request_digest
from origenlab_api.v2.identity import OperatorIdentity
from v2_command_harness import needs_db

from test_v2_case_won_command import (  # noqa: F401 - fixtures and helpers
    _one,
    _operator,
    _quoted_case,
    _repos,
    _won,
    db,
    world,
)

pytestmark = needs_db


def _undo(db, world, case_id, version, role="admin", note="se marcó por error"):
    cases, _ = _repos(db)
    body = UndoCaseWinBody(opportunity_id=case_id, opportunity_version=version, note=note)
    from origenlab_api.v2.case_commands import validated_case

    op = _operator(world)
    op = OperatorIdentity(operator_id=op.operator_id, email_norm=op.email_norm, display_name=op.display_name,
                          role=role, status="active")
    return cases.execute(command_name=UNDO_CASE_WIN, operator=op, fields=validated_case(UNDO_CASE_WIN, body),
                         idempotency_key=f"pytest-undo-{case_id[:8]}-{version}-{role}",
                         digest=request_digest(UNDO_CASE_WIN, body))


def _won_case(db, world):
    case_id, version, quote_id = _quoted_case(db, world)
    won = _won(db, world, case_id, version, quote_id, 2)
    return case_id, won["opportunity_version"]


def test_an_admin_undoes_a_win_back_to_negotiating(db, world) -> None:
    case_id, version = _won_case(db, world)
    result = _undo(db, world, case_id, version)
    assert (result["stage"], result["previous_stage"], result["opportunity_version"]) == (
        "negotiating", "won", version + 1)
    assert _one(db, "select stage, closed_at, won_quote_id, won_revision_no from crm.opportunity where id = %s",
                case_id) == ("negotiating", None, None, None)
    payload = _one(db, "select payload from crm.domain_event where aggregate_id = %s "
                       "and event_type = 'opportunity.stage_corrected'", case_id)[0]
    assert payload == {"from_stage": "won", "to_stage": "negotiating", "note": "se marcó por error", "undo_win": True}


def test_only_an_admin_and_only_a_won_case(db, world) -> None:
    case_id, version = _won_case(db, world)
    with pytest.raises(CommandRefused) as excinfo:
        _undo(db, world, case_id, version, role="sales")
    assert excinfo.value.status_code == 403
    _undo(db, world, case_id, version)
    with pytest.raises(CommandRefused) as excinfo:
        _undo(db, world, case_id, version + 1)
    assert (excinfo.value.status_code, excinfo.value.code) == (409, "case_not_won")


def test_a_case_with_an_invoice_is_not_un_won(db, world) -> None:
    import psycopg

    case_id, version = _won_case(db, world)
    with psycopg.connect(db) as conn:
        conn.execute("set role origenlab_owner")
        conn.execute("insert into crm.invoice (doc_type, folio, issued_on, client_rut, client_name, total_amount, "
                     "opportunity_id, case_link) values (33, %s, '2026-12-01', '76000000-1', 'CLIENTE FICTICIO SPA', "
                     "1190, %s, 'operator')", (int(case_id[:6], 16) + 1, case_id))
    with pytest.raises(CommandRefused) as excinfo:
        _undo(db, world, case_id, version)
    assert (excinfo.value.status_code, excinfo.value.code) == (409, "case_has_invoice")
    assert _one(db, "select stage from crm.opportunity where id = %s", case_id)[0] == "won"
