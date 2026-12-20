"""How a phone call ended — `crm.note.call_outcome`, said once.

A «Llamada» is an ordinary `crm.note` with `note_kind = 'llamada'`: the owner wants to count calls
by outcome, so the outcome and the agreed next step are columns, not text folded into the body.
The six values spell the `note_call_outcome_check` constraint of migrations
`20261110100000_slice8_note_kind.sql` and `20261123100000_slice9_note_call_whatsapp.sql` (a WhatsApp sent) and `docs/DOMAIN.md` §7.17 exactly.

The columns are written once, when the note is inserted (`note_guard()` freezes them after), and
the shape is all or nothing: a call record is `note_kind = 'llamada'` **with** an outcome (the next
step is optional); an ordinary note has none of the three. `check_call_shape` is that rule in
Python so a bad request is a 422 before it reaches the database.

Phone prospecting (migration `20261221100000_slice9_prospeccion_telefono.sql`) adds three outcomes
the case form does not offer (`CALL_OUTCOMES` stays the six `callOutcome.ts` mirrors) and three
call-only columns: `call_next_at` (required by `volver_llamar`), `call_reason` (required by
`no_interesa`) and `qualification` (`interesado` needs `necesidad` and `quien_decide`).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Literal, get_args

NoteKind = Literal["llamada"]
NOTE_KIND_LLAMADA: NoteKind = "llamada"

CaseCallOutcome = Literal["contesto", "no_contesto", "buzon", "numero_malo", "reunion", "whatsapp"]
#: The outcomes the case form offers (mirrored by the dashboard's `callOutcome.ts`).
CALL_OUTCOMES: tuple[str, ...] = get_args(CaseCallOutcome)
ProspectCallOutcome = Literal["volver_llamar", "no_interesa", "interesado"]
#: Every `note_call_outcome_check` value.
CallOutcome = Literal[CaseCallOutcome, ProspectCallOutcome]
ALL_CALL_OUTCOMES: tuple[str, ...] = get_args(CallOutcome)

CallReason = Literal["no_compra_equipos", "ya_tiene_proveedor", "sin_presupuesto", "otro"]
CALL_REASONS: tuple[str, ...] = get_args(CallReason)
QUALIFICATION_KEYS = ("necesidad", "presupuesto_ciclo", "plazo", "quien_decide")
QUALIFICATION_VALUES = ("si", "parcial", "no", "nose")
QUALIFICATION_NOTE_MAX = 500

#: `note_call_next_step_check`: at most this many characters.
CALL_NEXT_STEP_MAX = 500


def check_call_shape(note_kind: str | None, call_outcome: str | None, call_next_step: str | None,
                     call_next_at: datetime | None = None, call_reason: str | None = None,
                     qualification: dict[str, Any] | None = None) -> None:
    """Raise `ValueError` unless the values are a call record or an ordinary note."""
    if note_kind == NOTE_KIND_LLAMADA:
        if call_outcome is None:
            raise ValueError("call_outcome is required when note_kind is 'llamada'")
        if call_outcome == "volver_llamar" and call_next_at is None:
            raise ValueError("volver_llamar needs call_next_at")
        if call_next_at is not None and call_next_at.tzinfo is None:
            raise ValueError("call_next_at must carry a time zone")
        if call_outcome == "no_interesa" and call_reason is None:
            raise ValueError("no_interesa needs call_reason")
        if qualification is not None:
            _check_qualification(qualification)
        if call_outcome == "interesado" and not all(k in (qualification or {}) for k in ("necesidad", "quien_decide")):
            raise ValueError("interesado needs qualification.necesidad and qualification.quien_decide")
        return
    if any(v is not None for v in (call_outcome, call_next_step, call_next_at, call_reason, qualification)):
        raise ValueError("call fields are only allowed when note_kind is 'llamada'")


def _check_qualification(qualification: dict[str, Any]) -> None:
    for key, answer in qualification.items():
        if key not in QUALIFICATION_KEYS:
            raise ValueError(f"qualification: unknown key {key!r}")
        if (not isinstance(answer, dict) or set(answer) - {"valor", "nota"}
                or answer.get("valor") not in QUALIFICATION_VALUES
                or not isinstance(answer.get("nota", ""), str)
                or len(answer.get("nota", "")) > QUALIFICATION_NOTE_MAX):
            raise ValueError(f"qualification.{key} must be {{valor: si|parcial|no|nose, nota: text}}")


#: How far back a call logged after the fact may be dated (the request rule; the table only
#: refuses the future: migration `20261119100000_slice8_note_call_occurred_at.sql`).
CALL_BACKDATE_MAX = timedelta(days=60)
#: Clock slack for «now» between the browser and the API (`note_occurred_at_not_future`).
CALL_CLOCK_SLACK = timedelta(minutes=5)


def check_call_time(note_kind: str | None, occurred_at: datetime | None, now: datetime | None = None) -> None:
    """Raise `ValueError` unless `occurred_at` is absent, or a call's time within the last 60 days."""
    if occurred_at is None:
        return
    if note_kind != NOTE_KIND_LLAMADA:
        raise ValueError("occurred_at is only allowed when note_kind is 'llamada'")
    if occurred_at.tzinfo is None:
        raise ValueError("occurred_at must carry a time zone")
    now = now or datetime.now(UTC)
    if occurred_at > now + CALL_CLOCK_SLACK:
        raise ValueError("occurred_at must not be in the future")
    if occurred_at < now - CALL_BACKDATE_MAX:
        raise ValueError("occurred_at must be within the last 60 days")
