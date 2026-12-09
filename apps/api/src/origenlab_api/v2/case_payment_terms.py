"""«Condición de pago» of a case and its estimated delivery day — the finance calendar's inputs.

`set_case_payment_terms` is the one writer of `crm.opportunity.payment_terms` / `expected_delivery_on`:
the full pair, with one `opportunity.payment_terms_set` event carrying the new and the previous values.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.case_commands import DEFAULT_PAYMENT_TERMS, SET_CASE_PAYMENT_TERMS
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.identity import OperatorIdentity


def set_case_payment_terms(
    repo: Any, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
) -> dict[str, Any]:
    """Set the payment terms and the estimated delivery day of a case, with one event.

    `repo` is the `V2CaseCommandRepository` whose transaction this runs on: the case is read through
    its `_live_case` (compare-and-set on the version). A won case is allowed — that is where the
    cobros are asked — but a lost or abandoned one is not.
    """
    case = repo._live_case(cur, fields["opportunity_id"], fields["opportunity_version"], allow_closed=True)
    if case["closed_at"] is not None and case["stage"] != "won":
        raise CommandRefused(409, "case_is_closed", f"this case ended at stage '{case['stage']}'; it has no payment terms")
    cur.execute(
        "select payment_terms, expected_delivery_on::text from crm.opportunity where id = %s", (case["id"],)
    )
    previous_terms, previous_delivery = cur.fetchone()
    terms = fields["payment_terms"]
    delivery = fields["expected_delivery_on"]
    delivery_text = delivery.isoformat() if delivery is not None else None
    # A null stored term means the default rule, so choosing the default on a case that has none is no change.
    if (terms, delivery_text) == (previous_terms or DEFAULT_PAYMENT_TERMS, previous_delivery):
        raise CommandRefused(409, "case_payment_terms_unchanged", "this case already has those payment terms and delivery day")
    cur.execute(
        """
        update crm.opportunity
           set payment_terms = %s, expected_delivery_on = %s, version = version + 1, updated_at = now()
         where id = %s and version = %s
        """,
        (terms, delivery, case["id"], int(case["version"])),
    )
    if cur.rowcount != 1:
        raise CommandRefused(
            409, "case_version_conflict", "this case changed while the command ran; re-read it and decide again"
        )
    event = repo._append_event(
        cur,
        aggregate_kind="opportunity",
        aggregate_id=case["id"],
        event_type="opportunity.payment_terms_set",
        payload={
            "payment_terms": terms, "expected_delivery_on": delivery_text,
            "previous_payment_terms": previous_terms, "previous_expected_delivery_on": previous_delivery,
            "note": fields["note"],
        },
        operator=operator,
        receipt_id=receipt_id,
    )
    return {
        "command": SET_CASE_PAYMENT_TERMS,
        "opportunity_id": case["id"],
        "opportunity_version": int(case["version"]) + 1,
        "payment_terms": terms,
        "expected_delivery_on": delivery_text,
        "created": [],
        "event_ids": [event],
    }
