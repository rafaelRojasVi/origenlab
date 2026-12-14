"""Small helpers every finance read shares: the one «paid» rule for a supplier order, and the row/number helpers."""
from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any


def order_paid_on(alias: str = "so") -> str:
    """SQL for the day a supplier order was paid, or null while it is still owed: the day someone said, or, once its live
    row payments (`add-row-payment`) reach the order's pesos, the day of the last one. Every read that asks «is this owed?»
    uses this one expression, so an order paid by payments never shows as owed on one screen and paid on another."""
    return (f"coalesce({alias}.paid_on, (select case when sum(rp.amount) >= {alias}.amount_clp then max(rp.paid_on) end "
            f"from crm.row_payment rp where rp.subject_kind = 'supplier_order' and rp.subject_id = {alias}.id and rp.removed_at is null))")


def _r(x: Decimal | int | float) -> int:
    """Whole pesos, half up."""
    return int(Decimal(x).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _rows(cur: Any) -> list[dict[str, Any]]:
    names = [d.name for d in cur.description]
    return [dict(zip(names, r, strict=True)) for r in cur.fetchall()]


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


def _next_month(d: date) -> date:
    return date(d.year + (d.month == 12), d.month % 12 + 1, 1)
