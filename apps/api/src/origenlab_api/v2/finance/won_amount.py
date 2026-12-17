"""What a won case sold for: ONE definition, used by every Finanzas reader (owner spec 2026-12-07).

A won case takes its amount from the won quote revision (`tax_base`, CLP quotes) unless the client's OC says
otherwise: `crm.opportunity.won_net_override` (CLP net, set by `set-won-amount`) wins when it is set. IVA is the
revision's own rate (0 for an exempt quote), 19 % when the revision has none.

The quote's cost estimate (`frozen_economics`) is per the QUOTED quantity. When the OC sold more than the quote
priced, the estimate is scaled by override / quoted net (`estimate_factor`), never kept at the one-unit figure.
shortcut: a smaller override than the quote does not scale the estimate down (a discount is not fewer units);
upgrade if the owner wants fewer-units overrides.
"""

from __future__ import annotations

from decimal import Decimal


def won_net_sql(o: str = "o", qr: str = "qr") -> str:
    """SQL: the won case's net — the override, else the won revision's `tax_base` when it is a CLP quote (else null)."""
    return f"coalesce({o}.won_net_override, case when {qr}.quote_currency = 'CLP' then {qr}.tax_base end)"


def won_total_sql(o: str = "o", qr: str = "qr") -> str:
    """SQL: the won case's total with IVA, at the revision's own rate (19 % when it has none)."""
    return f"round({won_net_sql(o, qr)} * (1 + coalesce({qr}.tax_rate, 0.19)))"


def estimate_factor_sql(o: str = "o", qr: str = "qr") -> str:
    """SQL: how many times the quote's per-quoted-quantity cost estimate must be multiplied (>= 1)."""
    # A USD quote's `tax_base` is dollars: the OC's pesos over it is no quantity ratio, so only a CLP quote scales.
    return f"(case when {qr}.quote_currency = 'CLP' then greatest(1, {o}.won_net_override::numeric / nullif({qr}.tax_base, 0)) else 1 end)"


def estimate_factor(override: int | None, quoted_net: int | Decimal | None) -> Decimal:
    """Python twin of `estimate_factor_sql`."""
    if not override or not quoted_net or override <= quoted_net:
        return Decimal(1)
    return Decimal(override) / Decimal(quoted_net)
