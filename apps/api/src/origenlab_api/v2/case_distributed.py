"""«Marcar repartida»: the day the profit of a won sale was shared out between the partners.

`set_case_distributed` is the one writer of `crm.opportunity.distributed_on` (null takes it back), with one
`opportunity.distributed_set` event carrying the new and the previous day. Only a won case has one: undoing the
win clears it. A sale is shared out only when the client has paid all of it (the Ventas pipeline's «Cobrado»
rule: collected reaches the sale total with IVA, within `INVOICE_TOLERANCE`) and its cost is on record (a
supplier order, a purchase allocation or a purchase document of its own), so the profit is not an estimate.

shortcut: the amounts each partner took are not stored, the ficha computes them (`finance/venta.py`); a cost
added after the day changes what the ficha shows. Upgrade to a stored snapshot if the owner needs the history.
"""

from __future__ import annotations

from typing import Any

from origenlab_api.v2.case_commands import SET_CASE_DISTRIBUTED
from origenlab_api.v2.commands import CommandRefused
from origenlab_api.v2.finance.calendario import INVOICE_TOLERANCE
from origenlab_api.v2.finance.won_amount import won_total_sql
from origenlab_api.v2.identity import OperatorIdentity
from origenlab_api.v2.invoices.balance import INVOICE_BALANCE_SQL

_STATE_SQL = f"""
with invoice_balance as ({INVOICE_BALANCE_SQL})
select o.distributed_on, {won_total_sql()} as total,
       (select coalesce(sum(b.paid), 0) from crm.invoice i join invoice_balance b on b.invoice_id = i.id
         where i.opportunity_id = o.id) as collected,
       (exists (select 1 from crm.supplier_order so where so.opportunity_id = o.id)
        or exists (select 1 from crm.purchase_allocation a where a.opportunity_id = o.id and a.removed_at is null)
        or exists (select 1 from crm.purchase_document pd where pd.opportunity_id = o.id)) as has_cost,
       (now() at time zone 'America/Santiago')::date as today
  from crm.opportunity o
  left join crm.quote_revision qr on qr.quote_id = o.won_quote_id and qr.revision_no = o.won_revision_no
 where o.id = %s
"""


def set_case_distributed(
    repo: Any, cur: Any, operator: OperatorIdentity, fields: dict[str, Any], receipt_id: str
) -> dict[str, Any]:
    case = repo._live_case(cur, fields["opportunity_id"], fields["opportunity_version"], allow_closed=True)
    if case["stage"] != "won":
        raise CommandRefused(409, "case_not_won", f"the case is at '{case['stage']}': only a won sale is shared out")
    cur.execute(_STATE_SQL, (case["id"],))
    previous, total, collected, has_cost, today = cur.fetchone()
    day = fields["distributed_on"]
    if day == previous:
        raise CommandRefused(409, "distributed_unchanged", "this sale already has that reparto day")
    if day is not None:
        if day > today:
            raise CommandRefused(422, "distributed_on_in_future", "the reparto day cannot be in the future")
        if total is None or collected < total - INVOICE_TOLERANCE:
            raise CommandRefused(409, "sale_not_collected", "the client has not paid all of this sale yet")
        if not has_cost:
            raise CommandRefused(409, "sale_without_cost", "this sale has no cost on record: its profit is an estimate")
    cur.execute(
        "update crm.opportunity set distributed_on = %s, version = version + 1, updated_at = now() "
        "where id = %s and version = %s",
        (day, case["id"], int(case["version"])),
    )
    if cur.rowcount != 1:
        raise CommandRefused(
            409, "case_version_conflict", "this case changed while the command ran; re-read it and decide again"
        )
    iso = lambda d: d.isoformat() if d is not None else None  # noqa: E731
    event = repo._append_event(
        cur, aggregate_kind="opportunity", aggregate_id=case["id"], event_type="opportunity.distributed_set",
        payload={"distributed_on": iso(day), "previous_distributed_on": iso(previous), "note": fields["note"]},
        operator=operator, receipt_id=receipt_id,
    )
    return {
        "command": SET_CASE_DISTRIBUTED, "opportunity_id": case["id"], "opportunity_version": int(case["version"]) + 1,
        "distributed_on": iso(day), "created": [], "event_ids": [event],
    }
