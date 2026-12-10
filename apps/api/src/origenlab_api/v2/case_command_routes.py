"""The commercial-case command boundary — `POST /v2/commands/*`.

| Route | Records |
|---|---|
| `POST /v2/commands/open-commercial-case` | a case, and the document that is the reason it exists |
| `POST /v2/commands/link-case-evidence` | why this case believes something — including against it |
| `POST /v2/commands/add-case-organization` | an institution is on this case, in this part |
| `POST /v2/commands/set-case-organization-role` | an institution's part is confirmed, or it is this other part now |
| `POST /v2/commands/record-case-interest` | what the case is seeking |
| `POST /v2/commands/advance-case-stage` | the case moved, and the rules for moving it were met |
| `POST /v2/commands/record-case-won` | the case was won, against this sent, current quote revision |
| `POST /v2/commands/resolve-current-revision` | of this quote's current revisions, this one is the current one |
| `POST /v2/commands/record-case-quotation` | this quote was already sent on this case, by this Gmail message |
| `POST /v2/commands/set-case-follow-up` | The case's encargado (an operator or none) and next channel (`llamada`, `correo`, `whatsapp` or none) |
| `POST /v2/commands/set-case-payment-terms` | the case's payment terms and estimated delivery day (finance calendar) |
| `POST /v2/commands/set-won-amount` | the net a won case sold for, from the client's OC (null clears it) |
| `POST /v2/commands/set-case-distributed` | «Marcar repartida»: the day a won sale's profit was shared out (null takes it back) |
| `POST /v2/commands/set-case-advance-received` | «Anticipo recibido»: the day and amount (CLP with IVA) of the advance a client paid with the OC (both null takes it back) |
| `POST /v2/commands/set-case-pause` | «En pausa hasta…» (a day and a reason) or its end (both null); cancels the case's legacy «Retomar» task |
| `POST /v2/commands/set-case-origin` | the channel this case came from, set or corrected (null clears it) |

**Why a third router.** `routes.py` is the read boundary and a test over its own methods
asserts it has no POST; `command_routes.py` is the evidence-review write path. This is the
case write path, and it is separate for the same reason those two are: "what can write to
`crm.opportunity*`?" should have a one-file answer, and adding nine routes to a module whose
docstring says *four evidence-review commands* would have made that answer a paragraph.

All three mount together behind the same switch. `ORIGENLAB_V2_COMMANDS_ENABLED` is what
turns a configured read surface into one that records durable decisions, and nothing here
changes that: off, every path below is a 404.

**Four requirements, on every route, before anything runs.** An active operator whose role is
`sales` or `admin`; an `Idempotency-Key` header; the case the decision is about, with the
version of it the operator was shown; and a non-blank `note` saying why. Three of the four
are in the request and the fourth is not — the operator comes from the verified identity,
never from the body, so a caller cannot decide *as* somebody else.

**The dashboard reaches six of these routes, and only six.** `apps/dashboard-proxy` lists
`advance-case-stage`, `record-case-won`, `resolve-current-revision` and `record-case-quotation`
and `add-case-organization` / `set-case-organization-role` by name (`CASE_COMMAND_POST_PATHS`), behind the same Origin / JSON / `Idempotency-Key` guard as
the other browser commands: they back the case drawer's «Cambiar etapa», «Marcar ganada»,
«Elegir revisión vigente» and «Registrar cotización» / «Nueva revisión». The other three — opening a case, linking evidence, and
recording an interest — stay refused at the
Worker; a test in its suite names every case command path and asserts exactly that split, so
widening it is a reviewed change rather than an accident.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from origenlab_api.v2.case_command_repository import V2CaseCommandRepository
from origenlab_api.v2.case_commands import (
    ADD_CASE_ORGANIZATION,
    ADVANCE_CASE_STAGE,
    COMPLETE_CASE_FROM_SENT_QUOTE,
    CREATE_REQUEST_FROM_FORWARD,
    DISMISS_FORWARDED_REQUEST,
    LINK_CASE_EVIDENCE,
    OPEN_COMMERCIAL_CASE,
    RECORD_CASE_INTEREST,
    RECORD_CASE_QUOTATION,
    RECORD_CASE_WON,
    RESOLVE_CURRENT_REVISION,
    SET_CASE_ORGANIZATION_ROLE,
    SET_CASE_ORIGIN,
    SET_CASE_FOLLOW_UP,
    SET_CASE_PAYMENT_TERMS,
    SET_CASE_PAUSE,
    SET_WON_AMOUNT,
    SET_CASE_DISTRIBUTED,
    SET_CASE_ADVANCE_RECEIVED,
    UNDO_CASE_WIN,
    AddCaseOrganizationBody,
    AdvanceCaseStageBody,
    CompleteCaseFromSentQuoteBody,
    CreateRequestFromForwardBody,
    DismissForwardedRequestBody,
    LinkCaseEvidenceBody,
    OpenCommercialCaseBody,
    RecordCaseInterestBody,
    RecordCaseQuotationBody,
    RecordCaseWonBody,
    ResolveCurrentRevisionBody,
    SetCaseOrganizationRoleBody,
    SetCaseOriginBody,
    SetCaseFollowUpBody,
    SetCasePaymentTermsBody,
    SetCasePauseBody,
    SetWonAmountBody,
    SetCaseDistributedBody,
    SetCaseAdvanceReceivedBody,
    UndoCaseWinBody,
    validated_case,
)
from origenlab_api.v2.command_routes import Deciding, IdempotencyKey, _detail
from origenlab_api.v2.commands import CommandRefused, request_digest, require_idempotency_key
from origenlab_api.v2.identity import OperatorIdentity

case_command_router = APIRouter(prefix="/v2/commands", tags=["v2-commands"])


def get_case_command_repository(request: Request) -> V2CaseCommandRepository:
    repo = getattr(request.app.state, "v2_case_command_repository", None)
    if repo is None:  # pragma: no cover - the router is not mounted without one
        raise HTTPException(status_code=503, detail="the V2 command boundary is not configured")
    return repo



def _run(
    *,
    command_name: str,
    body: Any,
    repo: V2CaseCommandRepository,
    operator: OperatorIdentity,
    idempotency_key: str | None,
) -> dict[str, Any]:
    """The same five steps for every command, so no route can quietly skip one."""
    try:
        key = require_idempotency_key(idempotency_key)
        fields = validated_case(command_name, body)
        digest = request_digest(command_name, body)
        return repo.execute(
            command_name=command_name,
            operator=operator,
            fields=fields,
            idempotency_key=key,
            digest=digest,
        )
    except CommandRefused as exc:
        raise HTTPException(status_code=exc.status_code, detail=_detail(exc)) from exc


@case_command_router.post("/open-commercial-case")
def open_commercial_case(
    body: OpenCommercialCaseBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Open a case at `lead`, with the document that is the reason it exists.

    The case and its `origin` evidence link are one transaction: a case with nothing behind
    it is not refused by a check, it is unrequestable, because the origin record is a required
    field of the only request that can create one.

    It names no institution. An enquiry from a name nobody has recorded is a real case on the
    day it arrives, and forcing an institution onto it would mean guessing one — so the case
    opens with `organization_id` null, which is the truth, and `add-case-organization` is
    where an operator says who is asking.
    """
    return _run(
        command_name=OPEN_COMMERCIAL_CASE,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/link-case-evidence")
def link_case_evidence(
    body: LinkCaseEvidenceBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Attach a document that already exists, as the reason the case believes something.

    Exactly one typed subject — an evidence record, an assertion, a message or a procurement
    notice — and it must already exist: this route creates no evidence, which is why a wrong
    id is a 404 rather than a new row.

    `contradicts` is a first-class relation. A case that has collected the evidence against
    itself is a case that can be closed honestly, and this is the only durable place that
    reading can live.
    """
    return _run(
        command_name=LINK_CASE_EVIDENCE,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/add-case-organization")
def add_case_organization(
    body: AddCaseOrganizationBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Put an institution on the case, in a part the operator names out loud.

    `role` has no default, and `mentioned` — named in the evidence, part not decided — is a
    value rather than a shrug. It is also the only part a machine may ever propose, which a
    CHECK enforces; nothing that reaches this route is a machine.

    `requesting_institution` does two things in one transaction: it opens the role row and it
    sets `crm.opportunity.organization_id`, which is *defined* as that institution. An
    institution OrigenLab buys from is refused in that part unless the request carries
    `supplier_exception_reason` — a sentence, written once with the operator and the moment,
    never rewritten, scoped to this case, granting nothing anywhere else.
    """
    return _run(
        command_name=ADD_CASE_ORGANIZATION,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-organization-role")
def set_case_organization_role(
    body: SetCaseOrganizationRoleBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Vouch for what an institution is to this case, or replace that reading with another.

    Nothing is edited. `role` is not in the runtime role's UPDATE grant, so changing a part
    closes the current row and opens a new one in the same transaction; both stay readable,
    which is what "a wrong decision is corrected, not erased" means in rows.

    The single in-place move is confirming a proposal the operator agrees with: a
    `machine_proposed` row becomes `confirmed`, because the reading did not change — only who
    vouches for it. Confirming a part that is already confirmed is refused rather than
    reported as success.
    """
    return _run(
        command_name=SET_CASE_ORGANIZATION_ROLE,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/record-case-interest")
def record_case_interest(
    body: RecordCaseInterestBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Record what the case is seeking: a product, a manufacturer, a model string, or several.

    A quantity at most, and never an amount, a currency or a margin — an interest is not a
    commitment and not a price. The request body forbids unknown fields, so one carrying a
    price is refused rather than silently stripped.

    Naming a manufacturer creates nothing for that manufacturer: no relationship, no prospect,
    no marketing permission and no part on the case. If they belong on the case, that is
    `add-case-organization`, said out loud.
    """
    return _run(
        command_name=RECORD_CASE_INTEREST,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/advance-case-stage")
def advance_case_stage(
    body: AdvanceCaseStageBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Move the case along `WORKFLOWS.md` §1.1, and refuse by name when a rule is not met.

    From `qualified` onward a case must record who is asking, confirmed by a human. That is
    not this route's rule and cannot be worked around by not using it: three shipped database
    guards compose into it, and this check exists only to turn a constraint violation into a
    sentence an operator can act on.

    `lost` and `abandoned` need a motive and nothing else may carry one. `won` is refused
    outright — a case is won against a specific quote revision, which this request cannot name;
    that is `record-case-won` — because saying so is more useful than a constraint violation.

    A terminal case is never revived here or anywhere: the boundary refuses it, and so does a
    trigger on `crm.opportunity`.
    """
    return _run(
        command_name=ADVANCE_CASE_STAGE,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/record-case-won")
def record_case_won(
    body: RecordCaseWonBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Record that the case was won, against one sent, current quote revision on it.

    The case must be at `negotiating` — the one stage `won` follows — and the request names the
    revision as `quote_id` + `revision_no`. A revision on another case is a 404; one that is not
    `sent`, or that a later revision replaced, is a 409. The writer is the same one the email →
    cases rules use for a purchase order (`case_won.py`), but here every event is the operator's:
    the identity comes from the verified session and is never marked as the system.
    """
    return _run(
        command_name=RECORD_CASE_WON,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/undo-case-win")
def undo_case_win(
    body: UndoCaseWinBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Admin only: take a won case back to the stage its win came from, with a reason.

    Refused (409) when the case is not won or has an invoice. The role is checked in the handler.
    """
    return _run(
        command_name=UNDO_CASE_WIN,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/resolve-current-revision")
def resolve_current_revision(
    body: ResolveCurrentRevisionBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Settle «Hay más de una revisión vigente»: name the quote revision that is the current one.

    Every other current revision of that quote is superseded by the chosen one in one
    transaction — `superseded_by_revision_no` + `superseded_at` and a `quote_revision.superseded`
    event each — and the case version advances. Nothing is voided or deleted. The chosen revision
    must be `sent` and not superseded (409 `quote_revision_not_current`); a quote with one current
    revision has nothing to resolve (409 `nothing_to_resolve`); a quote on another case is a 404.
    """
    return _run(
        command_name=RESOLVE_CURRENT_REVISION,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/record-case-quotation")
def record_case_quotation(
    body: RecordCaseQuotationBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Record a quote already sent on this case: its printed number, its document, the message.

    The message is a Gmail evidence record already linked to the case (404 `message_not_on_case`
    otherwise), and it must carry the document. The quote and its `sent` revision are written by
    the same writer the historical import and the email → cases rules R3/R4 use
    (`case_quotation.py`), so the same refusals hold — among them a printed number that is
    already a quote on another case (409 `number_on_other_opportunity`). With
    `supersedes_revision_no` it is «Nueva revisión» of the case's quote with that number.
    """
    return _run(
        command_name=RECORD_CASE_QUOTATION,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-origin")
def set_case_origin(
    body: SetCaseOriginBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set or correct the channel a case came from (`crm.opportunity.origin`); `origin: null` clears it.

    One of the nine channels of `case_origin.py` or null (422 otherwise; the field is required, so
    leaving it out is a 422 too). The case version shown must be current (409
    `case_version_conflict`), the case must exist (404 `case_not_found`), and the origin must
    actually change (409 `case_origin_unchanged`). It writes one `opportunity.origin_set` event with
    the old and the new value and bumps the case version; it touches nothing else, and a closed
    case may be corrected. A tender is refused like every general case command (409
    `tender_not_a_sale`).
    """
    return _run(
        command_name=SET_CASE_ORIGIN,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-pause")
def set_case_pause(
    body: SetCasePauseBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Pause an open case until a day for a reason (`paused_until` + `pause_reason`), or resume it
    (both null). The case version shown must be current (409 `case_version_conflict`), the case must
    exist and be open (404 / 409), and the pause must actually change (409 `case_pause_unchanged`).
    Writes one `opportunity.pause_set` event and cancels any legacy open «Retomar: …» task of the
    case (each with its `task.cancelled` event).
    """
    return _run(
        command_name=SET_CASE_PAUSE,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-payment-terms")
def set_case_payment_terms(
    body: SetCasePaymentTermsBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set the case's `payment_terms` and `expected_delivery_on` together. The case version shown must be
    current (409 `case_version_conflict`); the case must exist (404) and be open or won (409
    `case_is_closed`); the values must change (409 `case_payment_terms_unchanged`). Writes one
    `opportunity.payment_terms_set` event.
    """
    return _run(
        command_name=SET_CASE_PAYMENT_TERMS,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-won-amount")
def set_won_amount(
    body: SetWonAmountBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set `won_net` (net CLP, null clears) as what the won case sold for. The case version shown must be
    current (409 `case_version_conflict`); the case must exist (404) and be won (409 `case_not_won`); the value
    must change (409 `won_amount_unchanged`). Writes one `opportunity.won_amount_set` event.
    """
    return _run(
        command_name=SET_WON_AMOUNT,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-distributed")
def set_case_distributed(
    body: SetCaseDistributedBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set `distributed_on` (null takes it back) as the day the won sale's profit was shared out. The case
    version shown must be current (409 `case_version_conflict`); the case must exist (404), be won (409
    `case_not_won`), fully collected (409 `sale_not_collected`) and have a cost on record (409
    `sale_without_cost`); the value must change (409 `distributed_unchanged`). Writes one
    `opportunity.distributed_set` event.
    """
    return _run(
        command_name=SET_CASE_DISTRIBUTED,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-advance-received")
def set_case_advance_received(
    body: SetCaseAdvanceReceivedBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set `advance_received_on` + `advance_received_clp` (both null takes it back) as the advance the client
    paid with the OC. The case version shown must be current (409 `case_version_conflict`); the case must exist
    (404) and be won (409 `case_not_won`); the day is not in the future (422 `advance_received_in_future`); the
    values must change (409 `advance_received_unchanged`). Writes one `opportunity.advance_received_set` event.
    """
    return _run(
        command_name=SET_CASE_ADVANCE_RECEIVED,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/set-case-follow-up")
def set_case_follow_up(
    body: SetCaseFollowUpBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """Set the case's encargado (`follow_up_operator_id`, null = sin asignar) and next channel (`channel`, null =
    not chosen) together. The case version shown must be current (409 `case_version_conflict`), the
    case must exist and be open (404 / 409) and the operator must exist (422
    `follow_up_operator_not_found`). Writes one `opportunity.follow_up_set` event.
    """
    return _run(
        command_name=SET_CASE_FOLLOW_UP,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )


@case_command_router.post("/create-request-from-forward")
def create_request_from_forward(
    body: CreateRequestFromForwardBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """«Crear solicitud» from a request Tatiana forwarded to contacto@ (`forwarded_requests.py`)."""
    return _run(command_name=CREATE_REQUEST_FROM_FORWARD, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@case_command_router.post("/dismiss-forwarded-request")
def dismiss_forwarded_request(
    body: DismissForwardedRequestBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """«Descartar» a forward that is not a request: every copy of it leaves Hoy."""
    return _run(command_name=DISMISS_FORWARDED_REQUEST, body=body, repo=repo, operator=operator,
                idempotency_key=idempotency_key)


@case_command_router.post("/complete-case-from-sent-quote")
def complete_case_from_sent_quote(
    body: CompleteCaseFromSentQuoteBody,
    operator: Deciding,
    repo: V2CaseCommandRepository = Depends(get_case_command_repository),
    idempotency_key: IdempotencyKey = None,
) -> dict[str, Any]:
    """«Completar con la cotización del correo»: from a quote PDF contacto@ sent, a case in «Enviada»
    with its institution and its quote, in one transaction (`case_sent_quote.py`). Without
    `opportunity_id` a case is opened on the message; a new institution is created «por confirmar»."""
    return _run(
        command_name=COMPLETE_CASE_FROM_SENT_QUOTE,
        body=body,
        repo=repo,
        operator=operator,
        idempotency_key=idempotency_key,
    )

