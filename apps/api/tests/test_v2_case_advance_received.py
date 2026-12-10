"""`set_case_advance_received` — «Anticipo recibido» on a won case (database). Fictitious values only.

Reuses the fixtures and helpers of `test_v2_case_won_command.py`.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from origenlab_api.v2.case_commands import SET_CASE_ADVANCE_RECEIVED, SetCaseAdvanceReceivedBody, validated_case
from origenlab_api.v2.commands import CommandRefused, request_digest
from v2_command_harness import needs_db

from test_v2_case_win_undo import _undo, _won_case  # noqa: F401 - helpers
from test_v2_case_won_command import (  # noqa: F401 - fixtures and helpers
    _one,
    _operator,
    _repos,
    db,
    world,
)

pytestmark = needs_db
DAY = date(2026, 12, 1)


def _set(db, world, case_id, version, day=DAY, clp=500_000, note="Anticipo del 50 %", key=None):
    cases, _ = _repos(db)
    body = SetCaseAdvanceReceivedBody(opportunity_id=case_id, opportunity_version=version,
                                      advance_received_on=day, advance_received_clp=clp, note=note)
    return cases.execute(command_name=SET_CASE_ADVANCE_RECEIVED, operator=_operator(world),
                         fields=validated_case(SET_CASE_ADVANCE_RECEIVED, body),
                         idempotency_key=key or f"pytest-advance-{case_id[:8]}-{version}-{day}-{clp}",
                         digest=request_digest(SET_CASE_ADVANCE_RECEIVED, body))


def test_set_changed_and_cleared_with_one_event_each(db, world) -> None:
    case_id, version = _won_case(db, world)
    done = _set(db, world, case_id, version)
    assert (done["advance_received_clp"], done["opportunity_version"]) == (500_000, version + 1)
    _set(db, world, case_id, version + 1, clp=600_000)
    done = _set(db, world, case_id, version + 2, day=None, clp=None, note="era un error")
    assert _one(db, "select advance_received_on, advance_received_clp from crm.opportunity where id = %s",
                case_id) == (None, None)
    events = _one(db, "select array_agg(payload order by seq) from crm.domain_event "
                      "where aggregate_id = %s and event_type = 'opportunity.advance_received_set'", case_id)[0]
    assert events[0] == {"advance_received_on": "2026-12-01", "advance_received_clp": 500_000,
                         "previous_advance_received_on": None, "previous_advance_received_clp": None,
                         "note": "Anticipo del 50 %"}
    assert events[2]["previous_advance_received_clp"] == 600_000 and events[2]["advance_received_on"] is None
    assert done["opportunity_version"] == version + 3


def test_unchanged_future_not_won_and_stale_are_refused(db, world) -> None:
    case_id, version = _won_case(db, world)
    _set(db, world, case_id, version)
    with pytest.raises(CommandRefused) as same:
        _set(db, world, case_id, version + 1, key="pytest-advance-same")
    assert (same.value.status_code, same.value.code) == (409, "advance_received_unchanged")
    with pytest.raises(CommandRefused) as future:
        _set(db, world, case_id, version + 1, day=date.today() + timedelta(days=3), key="pytest-advance-future")
    assert (future.value.status_code, future.value.code) == (422, "advance_received_in_future")
    with pytest.raises(CommandRefused) as stale:
        _set(db, world, case_id, version, clp=700_000, key="pytest-advance-stale")
    assert (stale.value.status_code, stale.value.code) == (409, "case_version_conflict")
    # Taking the win back clears the advance, and a case that is not won has none.
    _undo(db, world, case_id, version + 1)
    assert _one(db, "select advance_received_on from crm.opportunity where id = %s", case_id)[0] is None
    with pytest.raises(CommandRefused) as open_case:
        _set(db, world, case_id, version + 2, key="pytest-advance-open")
    assert (open_case.value.status_code, open_case.value.code) == (409, "case_not_won")


def test_the_body_wants_a_day_and_a_positive_amount_together_and_has_no_default() -> None:
    base = {"opportunity_id": "x", "opportunity_version": 1}
    for bad in ({"advance_received_on": DAY, "advance_received_clp": 0},
                {"advance_received_on": DAY, "advance_received_clp": None},
                {"advance_received_on": None, "advance_received_clp": 5},
                {"advance_received_on": DAY}):
        with pytest.raises(ValidationError):
            SetCaseAdvanceReceivedBody(**base, **bad)
    SetCaseAdvanceReceivedBody(**base, advance_received_on=None, advance_received_clp=None)
