"""«Deshacer ganada»: an admin takes a person's win back to the stage it came from.

The stage guard (migration 20261203100000) allows exactly this move, when the transaction declares
`origenlab.case_win_undo` = the case id. The undo is recorded as `opportunity.stage_corrected` with
`undo_win`. A case with an invoice is not un-won: the invoice already follows the sale.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.case_commands import UNDO_CASE_WIN
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.identity import OperatorIdentity


def undo_case_win(
    repo: Any, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
) -> dict[str, Any]:
    if operator.role != "admin":
        raise CommandRefused(403, "admin_required", "only an admin undoes a win")
    case = repo._live_case(cur, fields["opportunity_id"], fields["opportunity_version"], allow_closed=True)
    if case["stage"] != "won":
        raise CommandRefused(409, "case_not_won", f"the case is at '{case['stage']}', not won")
    cur.execute("select 1 from crm.invoice where opportunity_id = %s limit 1", (case["id"],))
    if cur.fetchone() is not None:
        raise CommandRefused(409, "case_has_invoice", "this case has an invoice; a facturado case is not un-won")
    cur.execute(
        """
        select payload ->> 'from_stage' from crm.domain_event
         where aggregate_kind = 'opportunity' and aggregate_id = %s
           and event_type = 'opportunity.staged' and payload ->> 'to_stage' = 'won'
         order by seq desc limit 1
        """,
        (case["id"],),
    )
    row = cur.fetchone()
    if row is None or row[0] is None:
        raise CommandRefused(409, "win_origin_unknown", "no record of the stage this win came from")
    to_stage = row[0]
    cur.execute("select set_config('origenlab.case_win_undo', %s, true)", (case["id"],))
    cur.execute(
        """
        update crm.opportunity
           set stage = %s, closed_at = null, close_reason = null,
               won_quote_id = null, won_revision_no = null, won_net_override = null, distributed_on = null,
               distributed_sebastian = null, distributed_tatiana = null,
               advance_received_on = null, advance_received_clp = null,
               version = version + 1, updated_at = now()
         where id = %s and version = %s
        """,
        (to_stage, case["id"], int(case["version"])),
    )
    if cur.rowcount != 1:
        raise CommandRefused(409, "case_version_conflict", "this case changed while the command ran; re-read it")
    cur.execute("select set_config('origenlab.case_win_undo', '', true)")
    event = repo._append_event(
        cur, aggregate_kind="opportunity", aggregate_id=case["id"], event_type="opportunity.stage_corrected",
        payload={"from_stage": "won", "to_stage": to_stage, "note": fields["note"], "undo_win": True},
        operator=operator, receipt_id=receipt_id,
    )
    return {
        "command": UNDO_CASE_WIN, "opportunity_id": case["id"],
        "opportunity_version": int(case["version"]) + 1, "stage": to_stage,
        "previous_stage": "won", "created": [], "event_ids": [event],
    }
