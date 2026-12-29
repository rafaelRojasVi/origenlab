"""Small helpers every finance read shares: the one «paid» rule for a supplier order, and the row/number helpers."""
from __future__ import annotations

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any


def order_paid_on(alias: str = "so") -> str:
    """SQL for the day a supplier order was paid, or null while it is still owed: the day someone said, or, once its live
    row payments (`add-row-payment`) reach the order's pesos, the day of the last one. Every read that asks «is this owed?»
    uses this one expression, so an order paid by payments never shows as owed on one screen and paid on another."""
    return (f"coalesce({alias}.paid_on, (select case when sum(rp.amount) >= {alias}.amount_clp then max(rp.paid_on) end "
            f"from crm.row_payment rp where rp.subject_kind = 'supplier_order' and rp.subject_id = {alias}.id and rp.removed_at is null))")


def order_paid_clp(alias: str = "so") -> str:
    """SQL for the pesos of a supplier order already paid: all of it when paid_on says so, else its live row payments (never more than the
    order). The owed part of an order is `amount_clp - order_paid_clp`: a part payment lowers what is owed everywhere, not only on Gastos."""
    return (f"(case when {alias}.paid_on is not null then {alias}.amount_clp else coalesce((select least(coalesce(sum(rp.amount), 0), {alias}.amount_clp) "
            f"from crm.row_payment rp where rp.subject_kind = 'supplier_order' and rp.subject_id = {alias}.id and rp.removed_at is null), 0) end)")


def order_owed_original(alias: str = "so") -> str:
    """SQL for the part of `amount_original` still owed (the same share as the pesos left), in the order's own currency."""
    return f"({alias}.amount_original::float8 * ({alias}.amount_clp - {order_paid_clp(alias)}) / nullif({alias}.amount_clp, 0))"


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


# Chilean public holidays that fall in the calendar's window (ley 2.977 and 19.973: 1 January, Viernes Santo, 25 December).
# shortcut: only the ones that matter until the end of March 2027; add each year's list (the dashboard keeps one on another branch).
FERIADOS = frozenset({date(2026, 12, 25), date(2027, 1, 1), date(2027, 3, 26)})


def business_day(d: date) -> date:
    """`d`, or the next Monday-to-Friday day that is not a holiday (a due date or an expected payment never sits on a weekend or a holiday)."""
    while d.weekday() >= 5 or d in FERIADOS:
        d += timedelta(days=1)
    return d
