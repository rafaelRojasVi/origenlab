"""«Monto según la OC»: what a won case sold for, when the client's OC says more than the quote.

`set_won_amount` is the one writer of `crm.opportunity.won_net_override` (null clears it), with one
`opportunity.won_amount_set` event carrying the new and the previous value. Every finance reader takes the
amount through `finance/won_amount.py`. Only a won case has one: undoing the win clears it.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.case_commands import SET_WON_AMOUNT
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.identity import OperatorIdentity


def set_won_amount(
    repo: Any, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
) -> dict[str, Any]:
    case = repo._live_case(cur, fields["opportunity_id"], fields["opportunity_version"], allow_closed=True)
    if case["stage"] != "won":
        raise CommandRefused(409, "case_not_won", f"the case is at '{case['stage']}': only a won case has a won amount")
    cur.execute("select won_net_override from crm.opportunity where id = %s", (case["id"],))
    previous = cur.fetchone()[0]
    won_net = fields["won_net"]
    if won_net == previous:
        raise CommandRefused(409, "won_amount_unchanged", "this case already has that won amount")
    cur.execute(
        "update crm.opportunity set won_net_override = %s, version = version + 1, updated_at = now() "
        "where id = %s and version = %s",
        (won_net, case["id"], int(case["version"])),
    )
    if cur.rowcount != 1:
        raise CommandRefused(
            409, "case_version_conflict", "this case changed while the command ran; re-read it and decide again"
        )
    event = repo._append_event(
        cur, aggregate_kind="opportunity", aggregate_id=case["id"], event_type="opportunity.won_amount_set",
        payload={"won_net": won_net, "previous_won_net": previous, "note": fields["note"]},
        operator=operator, receipt_id=receipt_id,
    )
    return {
        "command": SET_WON_AMOUNT, "opportunity_id": case["id"], "opportunity_version": int(case["version"]) + 1,
        "won_net": won_net, "created": [], "event_ids": [event],
    }
