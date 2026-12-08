"""`set_won_amount` — «Monto según la OC» on a won case (database). Fictitious values only.

Reuses the fixtures and helpers of `test_v2_case_won_command.py`.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from origenlab_api.v2.case_commands import SET_WON_AMOUNT, SetWonAmountBody, validated_case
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


def _set(db, world, case_id, version, won_net, note="la OC pide 3 equipos", key=None):
    cases, _ = _repos(db)
    body = SetWonAmountBody(opportunity_id=case_id, opportunity_version=version, won_net=won_net, note=note)
    return cases.execute(command_name=SET_WON_AMOUNT, operator=_operator(world),
                         fields=validated_case(SET_WON_AMOUNT, body),
                         idempotency_key=key or f"pytest-won-amount-{case_id[:8]}-{version}-{won_net}",
                         digest=request_digest(SET_WON_AMOUNT, body))


def test_the_amount_is_set_changed_and_cleared_with_one_event_each(db, world) -> None:
    case_id, version = _won_case(db, world)
    done = _set(db, world, case_id, version, 3_000_000)
    assert (done["won_net"], done["opportunity_version"]) == (3_000_000, version + 1)
    assert _one(db, "select won_net_override from crm.opportunity where id = %s", case_id)[0] == 3_000_000
    done = _set(db, world, case_id, version + 1, 2_500_000)
    done = _set(db, world, case_id, version + 2, None, note="era un error")
    assert _one(db, "select won_net_override from crm.opportunity where id = %s", case_id)[0] is None
    events = _one(db, "select array_agg(payload order by seq) from crm.domain_event "
                      "where aggregate_id = %s and event_type = 'opportunity.won_amount_set'", case_id)[0]
    assert events == [
        {"won_net": 3_000_000, "previous_won_net": None, "note": "la OC pide 3 equipos"},
        {"won_net": 2_500_000, "previous_won_net": 3_000_000, "note": "la OC pide 3 equipos"},
        {"won_net": None, "previous_won_net": 2_500_000, "note": "era un error"}]
    assert done["opportunity_version"] == version + 3


def test_only_a_won_case_has_an_amount_and_nothing_changes_to_the_same_value(db, world) -> None:
    case_id, version = _won_case(db, world)
    _set(db, world, case_id, version, 3_000_000)
    with pytest.raises(CommandRefused) as same:
        _set(db, world, case_id, version + 1, 3_000_000, key="pytest-same-amount")
    assert (same.value.status_code, same.value.code) == (409, "won_amount_unchanged")
    with pytest.raises(CommandRefused) as clear_nothing:
        _set(db, world, case_id, version + 1, None, key="pytest-clear-amount")
        _set(db, world, case_id, version + 2, None, key="pytest-clear-amount-again")
    assert clear_nothing.value.code == "won_amount_unchanged"
    # A case that is not won has no won amount (the database also says so: opportunity_won_net_override_won).
    _undo(db, world, case_id, version + 2)
    with pytest.raises(CommandRefused) as open_case:
        _set(db, world, case_id, version + 3, 1_000_000)
    assert (open_case.value.status_code, open_case.value.code) == (409, "case_not_won")


def test_a_stale_version_is_refused_and_nothing_is_written(db, world) -> None:
    case_id, version = _won_case(db, world)
    with pytest.raises(CommandRefused) as stale:
        _set(db, world, case_id, version - 1, 3_000_000)
    assert (stale.value.status_code, stale.value.code) == (409, "case_version_conflict")
    assert _one(db, "select won_net_override, version from crm.opportunity where id = %s", case_id) == (None, version)


def test_the_same_key_replays_the_answer_and_writes_one_event(db, world) -> None:
    case_id, version = _won_case(db, world)
    first = _set(db, world, case_id, version, 3_000_000, key="pytest-won-amount-replay")
    again = _set(db, world, case_id, version, 3_000_000, key="pytest-won-amount-replay")
    assert again["opportunity_version"] == first["opportunity_version"] == version + 1
    assert _one(db, "select count(*) from crm.domain_event where aggregate_id = %s "
                    "and event_type = 'opportunity.won_amount_set'", case_id)[0] == 1


def test_undoing_the_win_clears_the_amount(db, world) -> None:
    case_id, version = _won_case(db, world)
    _set(db, world, case_id, version, 3_000_000)
    _undo(db, world, case_id, version + 1)
    assert _one(db, "select stage, won_net_override from crm.opportunity where id = %s", case_id) == ("negotiating", None)


def test_the_body_wants_a_positive_whole_amount_and_a_reason_and_has_no_default() -> None:
    for bad in (0, -5):
        with pytest.raises(ValidationError):
            SetWonAmountBody(opportunity_id="x", opportunity_version=1, won_net=bad, note="n")
    with pytest.raises(ValidationError):
        SetWonAmountBody(opportunity_id="x", opportunity_version=1, note="n")  # won_net left out
    with pytest.raises(ValidationError):
        SetWonAmountBody(opportunity_id="x", opportunity_version=1, won_net=1000, note="  ")
