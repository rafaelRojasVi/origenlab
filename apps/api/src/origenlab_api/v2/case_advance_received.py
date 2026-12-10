"""«Anticipo recibido»: the advance a client paid with the OC, before any factura exists.

`set_case_advance_received` is the one writer of `crm.opportunity.advance_received_on` / `advance_received_clp`
(both null takes it back), with one `opportunity.advance_received_set` event carrying the new and the previous
values. Only a won case has one: undoing the win clears it. The finance reads (`hoy`, `calendario`, `venta`) take
it from there.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.case_commands import SET_CASE_ADVANCE_RECEIVED
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.identity import OperatorIdentity


def set_case_advance_received(
    repo: Any, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
) -> dict[str, Any]:
    case = repo._live_case(cur, fields["opportunity_id"], fields["opportunity_version"], allow_closed=True)
    if case["stage"] != "won":
        raise CommandRefused(409, "case_not_won", f"the case is at '{case['stage']}': only a won case has an advance")
    cur.execute(
        "select advance_received_on::text, advance_received_clp, (now() at time zone 'America/Santiago')::date "
        "from crm.opportunity where id = %s",
        (case["id"],),
    )
    previous_on, previous_clp, today = cur.fetchone()
    day, amount = fields["advance_received_on"], fields["advance_received_clp"]
    if day is not None and day > today:
        raise CommandRefused(422, "advance_received_in_future", "the advance cannot have been received in the future")
    day_text = day.isoformat() if day is not None else None
    if (day_text, amount) == (previous_on, previous_clp):
        raise CommandRefused(409, "advance_received_unchanged", "this case already has that advance")
    cur.execute(
        "update crm.opportunity set advance_received_on = %s, advance_received_clp = %s, "
        "version = version + 1, updated_at = now() where id = %s and version = %s",
        (day, amount, case["id"], int(case["version"])),
    )
    if cur.rowcount != 1:
        raise CommandRefused(
            409, "case_version_conflict", "this case changed while the command ran; re-read it and decide again"
        )
    event = repo._append_event(
        cur, aggregate_kind="opportunity", aggregate_id=case["id"], event_type="opportunity.advance_received_set",
        payload={
            "advance_received_on": day_text, "advance_received_clp": amount,
            "previous_advance_received_on": previous_on, "previous_advance_received_clp": previous_clp,
            "note": fields["note"],
        },
        operator=operator, receipt_id=receipt_id,
    )
    return {
        "command": SET_CASE_ADVANCE_RECEIVED, "opportunity_id": case["id"],
        "opportunity_version": int(case["version"]) + 1,
        "advance_received_on": day_text, "advance_received_clp": amount, "created": [], "event_ids": [event],
    }
