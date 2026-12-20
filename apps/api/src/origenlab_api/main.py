"""FastAPI application for the OrigenLab operator plane."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from starlette.middleware.gzip import GZipMiddleware
from pydantic import SecretStr

from origenlab_api.backends.factory import validate_api_settings
from origenlab_api.errors import register_exception_handlers
from origenlab_api.http_security import configure_http_security, openapi_docs_enabled
from origenlab_api.request_id import RequestIdMiddleware
from origenlab_api.request_tracing import RequestTracingMiddleware
from origenlab_api.response_timing import ResponseTimingMiddleware
from origenlab_api.mirror import router as mirror_router
from origenlab_api.routes import (
    cases,
    contacts,
    emails,
    health,
    institutions,
    operations,
    operator,
    opportunities,
)
from origenlab_api.settings import Settings, get_settings


@asynccontextmanager
async def _app_lifespan(app: FastAPI):  # type: ignore[type-arg]
    """Open the V2 connection pool at startup; close it at shutdown.

    ``app.state.v2_pool`` is set by ``_mount_v2_read_boundary`` before the
    app starts serving, so the pool is always ready when the lifespan runs.
    When V2 is not configured the attribute is absent and the lifespan is a
    no-op — which preserves the current V1-only behaviour.
    """
    pool = getattr(app.state, "v2_pool", None)
    if pool is not None:
        pool.open()
    # The automatic R1/R2 timer (`v2/mail_rules_auto.py`): present only where the case commands
    # are mounted, and idle until an admin switches it on.
    runner = getattr(app.state, "auto_mail_rules_runner", None)
    if runner is not None:
        runner.start()
    try:
        yield
    finally:
        if runner is not None:
            runner.stop()
        if pool is not None:
            pool.close()


def create_app() -> FastAPI:
    settings = get_settings()
    docs_on = openapi_docs_enabled(settings)
    app = FastAPI(
        lifespan=_app_lifespan,
        title="OrigenLab API",
        description=(
            "Operator API (SQLite-first). "
            "Postgres mirror routes under /mirror/* remain read-only reporting. "
            "Does not send email or ingest Gmail, except the one switch-gated POST /v2/commands/send-campaign-test (one admin test to one address, from the shared mailbox) "
            "and the switch-gated post /v2/web/quote-request (web quote form, send-scope only). "
            "SQLite remains read-only. "
            "Durable commercial-operations writes are permitted only through "
            "the explicitly allowlisted /operations/* command routes when "
            "commercial writes are enabled and trusted operator identity is present. "
            "The procurement tender workflow permits one explicit file-backed "
            "operator document import; other contact/outreach mutations remain "
            "outside this API."
        ),
        version="0.1.0",
        docs_url="/docs" if docs_on else None,
        redoc_url="/redoc" if docs_on else None,
        openapi_url="/openapi.json" if docs_on else None,
    )
    configure_http_security(app, settings)
    # Starlette runs the last-added middleware outermost.  Add in this order so the
    # outermost (last-added) middleware wraps all others:
    #   RequestTracingMiddleware → ResponseTimingMiddleware → RequestIdMiddleware
    # RequestTracingMiddleware is outermost so it measures total dispatch time.
    # Innermost: replies leave compressed when the caller accepts gzip (the dashboard Worker does).
    # Render bills outbound bandwidth and JSON shrinks 5-10x (2026-10-30). Under 1 KB is not worth it.
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(ResponseTimingMiddleware)
    app.add_middleware(
        RequestTracingMiddleware,
        slow_request_threshold_ms=settings.request_slow_threshold_ms,
        high_query_count_threshold=settings.request_high_query_count,
    )
    register_exception_handlers(app)
    app.include_router(health.router)
    app.include_router(operator.router)
    app.include_router(emails.router)
    app.include_router(cases.router)
    app.include_router(opportunities.router)
    app.include_router(operations.router)
    app.include_router(institutions.router)
    app.include_router(mirror_router)
    app.include_router(contacts.router)
    _mount_v2_read_boundary(app, settings)
    validate_api_settings(settings)
    return app


def _mount_v2_read_boundary(app: FastAPI, settings: Settings) -> None:
    """Mount `/v2/*` only when a V2 database is configured.

    An unconfigured deployment gets no V2 surface at all — not a surface that answers 503 on
    every request. That keeps the running V1 API byte-identical until someone deliberately
    points this app at the V2 durable core, which is the only safe default while the hosted
    phase is frozen (`docs/OPERATIONS.md` §1.1).
    """
    _refuse_unsafe_login_settings(settings)
    if not settings.v2_configured():
        return

    import psycopg

    from origenlab_api.v2.auth_routes import auth_router, google_auth_router
    from origenlab_api.v2.cockpit_repository import CockpitRepository
    from origenlab_api.v2.cockpit_routes import cockpit_router
    from origenlab_api.v2.connection_pool import V2ConnectionPool
    from origenlab_api.v2.google_oidc import build_google_auth_config
    from origenlab_api.v2.identity import build_identity_port
    from origenlab_api.v2.repository import V2Repository
    from origenlab_api.v2.routes import router as v2_router

    target = settings.v2_database_target()
    dsn = target.dsn
    if target.remote:
        from origenlab_api.v2.remote_database import verify_runtime_connection

        # Prove the role and the TLS from inside one ephemeral connection before the pool opens.
        verify_runtime_connection(target, psycopg.connect)
    # One process-wide connection pool.  The pool is opened in _app_lifespan (wait=False),
    # so startup does not block even if the database is momentarily unreachable.
    # Every repository shares this pool instead of opening a new connection per call.
    pool = V2ConnectionPool(
        dsn,
        connect_kwargs=target.connect_options,  # TLS options (sslmode, sslrootcert, …) or {}
        min_size=settings.v2_pool_min_size,
        max_size=max(settings.v2_pool_max_size, settings.v2_pool_min_size),
    )
    app.state.v2_pool = pool
    # ``connect`` retains the same context-manager API that every repository uses.
    connect = pool.connect
    session_secret = _secret(settings.auth_session_secret)
    if not (session_secret or "").strip() and settings.production_mode():
        # Whatever the identity adapter, production needs one stable address-ref key shared
        # by every worker; a random per-process key is a development convenience only.
        raise ValueError(
            "ORIGENLAB_AUTH_SESSION_SECRET is required when ORIGENLAB_ENV=production and "
            "ORIGENLAB_V2_DATABASE_URL is set"
        )
    if (session_secret or "").strip():
        from origenlab_api.v2.marketing_audience import configure_address_ref_key

        # Pins the key of the opaque address refs viewers join reads by; without the secret
        # each process keeps its own random key (refs then only join within one process).
        configure_address_ref_key(session_secret)
    repository = V2Repository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.v2_repository = repository
    app.state.cockpit_repository = CockpitRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    google = build_google_auth_config(
        enabled=settings.google_auth_enabled,
        client_id=settings.google_client_id,
        client_secret=_secret(settings.google_client_secret),
        workspace_domain=settings.google_workspace_domain,
        public_base_url=settings.auth_public_base_url,
        session_secret=_secret(settings.auth_session_secret),
        session_ttl_seconds=settings.auth_session_ttl_seconds,
        production=settings.production_mode(),
    )
    app.state.v2_google_auth = google
    profile_login = _build_profile_login(settings, google, connect, dsn)
    app.state.v2_profile_login = profile_login
    # Every Google session — an operator's own account or a shared principal — is a revocable
    # platform.auth_session row (20260928195000); an operator's lives here.
    auth_sessions = None
    if google is not None:
        from origenlab_api.v2.auth_session_store import AuthSessionStore

        auth_sessions = AuthSessionStore(connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms)
    app.state.v2_auth_sessions = auth_sessions
    if google is not None:
        from origenlab_api.v2.google_jwks import GoogleJwks

        # One cached copy of Google's signing keys per process; fetched on first sign-in.
        app.state.v2_google_jwks = GoogleJwks()
    # Constructing the port here, at startup, is deliberate: a misconfigured identity must
    # fail the process rather than surface as a per-request error that looks like a bad
    # credential.
    app.state.v2_identity = build_identity_port(
        database_url=dsn,
        lookup=repository,
        google=google,
        dev_login_enabled=settings.dev_login_enabled,
        production=settings.production_mode(),
        profiles=profile_login.profiles if profile_login is not None else None,
        sessions=auth_sessions,
        session_signer=profile_login.signer if profile_login is not None else None,
        session_cookie_name=profile_login.cookie_names.session if profile_login is not None else None,
    )
    app.include_router(v2_router)
    app.include_router(cockpit_router)
    from origenlab_api.v2.crm_workspace import CrmWorkspaceRepository
    from origenlab_api.v2.drive_ledgers import load_drive_ledgers
    from origenlab_api.v2.crm_workspace_routes import build_fx_rates, workspace_router

    ledgers = [p.strip() for p in (settings.v2_drive_archive_ledgers or "").split(",") if p.strip()]
    app.state.crm_workspace = CrmWorkspaceRepository(
        connect,
        dsn,
        drive=load_drive_ledgers(ledgers),
        statement_timeout_ms=settings.v2_statement_timeout_ms,
    )
    app.state.v1_lane_content_dir = settings.v2_v1_lane_content_dir
    app.state.gmail_drafts = _gmail_drafts(settings)
    casos = (settings.drive_casos_folder_id or "").strip()
    app.state.drive_casos_url = f"https://drive.google.com/drive/folders/{casos}" if casos else None
    app.state.org_suggestions_file = settings.v2_org_suggestions_file
    app.state.fx_rates = build_fx_rates(connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms)
    # Render API key for the infrastructure read (never logged, never returned in any response).
    app.state.render_api_key = (
        settings.render_api_key.get_secret_value()
        if settings.render_api_key is not None
        else None
    )
    app.include_router(workspace_router)
    # Email → cases (spec 2026-10-05): the admin dry run mounts with the reads; apply and undo
    # mount with the case commands in `_mount_v2_command_boundary`.
    from origenlab_api.v2.mail_rules_repository import MailRulesRepository
    from origenlab_api.v2.mail_rules_routes import mail_rules_preview_router

    app.state.mail_rules_repository = MailRulesRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms,
        commands_enabled=settings.v2_commands_configured(),
    )
    app.include_router(mail_rules_preview_router)
    # Mail triage review (`v2/triage_review.py`): the queue of the worker's suggestions reads with
    # the other V2 reads; `review-triage` mounts with the case commands below.
    from origenlab_api.v2.triage_review import TriageReviewRepository
    from origenlab_api.v2.triage_review_routes import triage_review_read_router

    app.state.triage_review_repository = TriageReviewRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(triage_review_read_router)
    if settings.v2_import_review_plan_dir:
        from origenlab_api.v2.quote_import_review import QuoteImportReviewRepository, load_plan
        from origenlab_api.v2.quote_import_review_routes import import_review_router

        app.state.import_review = (
            load_plan(settings.v2_import_review_plan_dir),
            QuoteImportReviewRepository(
                connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
            ),
            settings.v2_import_review_documents_root,
        )
        app.include_router(import_review_router)
    if settings.v2_case_archive_dir:
        from origenlab_api.v2.quote_case_workspace import load_inputs
        from origenlab_api.v2.quote_case_workspace_routes import case_archive_router

        reports = [r.strip() for r in (settings.v2_case_archive_upload_reports or "").split(",") if r.strip()]
        app.state.case_archive = load_inputs(settings.v2_case_archive_dir, reports)
        app.include_router(case_archive_router)
    app.include_router(auth_router)
    if google is not None:
        app.include_router(google_auth_router)
    _mount_profile_login(app, settings, profile_login, dsn)
    _mount_v2_command_boundary(app, settings, dsn, connect)
    _mount_crm_authoring(app, settings, dsn, connect)
    _mount_catalog(app, settings, dsn, connect)
    _mount_campaign_drafts(app, settings, dsn, connect)
    _mount_audience_freeze(app, settings, dsn, connect)
    _mount_campaign_planning(app, settings, dsn, connect)
    _mount_campaign_blocks(app, settings, dsn, connect)
    _mount_campaign_test_send(app, settings, dsn, connect)
    _mount_web_quote_form(app, settings, dsn, connect)
    _mount_web_publish(app, settings)
    _mount_unsubscribe(app, settings, dsn, connect)


def _mount_unsubscribe(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """W10: the preview is a read and always mounted with V2; the apply command has its own switch."""
    from origenlab_api.v2.unsubscribe_commands import V2UnsubscribeRepository
    from origenlab_api.v2.unsubscribe_routes import unsubscribe_apply_router, unsubscribe_preview_router

    app.state.unsubscribe_apply_enabled = settings.v2_unsubscribe_apply_configured()
    app.state.unsubscribe_repository = V2UnsubscribeRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(unsubscribe_preview_router)
    if app.state.unsubscribe_apply_enabled:
        app.include_router(unsubscribe_apply_router)


def _mount_audience_freeze(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """Mount the audience-freeze command only behind its own switch; W12 rides on it."""
    app.state.audience_freeze_enabled = settings.v2_audience_freeze_configured()
    # The preview and the command read the same flag, so they plan under the same policy.
    app.state.recontact_review_enabled = settings.v2_recontact_review_configured()
    if not app.state.audience_freeze_enabled:
        return

    from origenlab_api.v2.audience_freeze import V2AudienceFreezeRepository
    from origenlab_api.v2.audience_freeze_routes import audience_freeze_router

    app.state.audience_freeze_repository = V2AudienceFreezeRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms,
        recontact_review_enabled=app.state.recontact_review_enabled,
    )
    app.include_router(audience_freeze_router)


def _mount_campaign_planning(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """Mount the planning command only behind its own switch. It schedules nothing."""
    app.state.campaign_planning_enabled = settings.v2_campaign_planning_configured()
    if not app.state.campaign_planning_enabled:
        return

    from origenlab_api.v2.campaign_planning import V2CampaignPlanningRepository
    from origenlab_api.v2.campaign_planning_routes import campaign_planning_router

    app.state.campaign_planning_repository = V2CampaignPlanningRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(campaign_planning_router)


def _gmail_drafts(settings: Settings) -> Any:
    """«Borrador en Gmail» (owner 2026-11-16): the drafts waiting in contacto@, read with the send
    token (gmail.compose, ids only). No token, or a bad one: the cards say nothing about drafts."""
    if not settings.v2_test_send_token_file:
        return None
    from origenlab_api.v2.case_drafts import DraftThreads
    from origenlab_api.v2.gmail_send import GmailSender, load_send_token

    try:
        return DraftThreads(GmailSender(load_send_token(settings.v2_test_send_token_file)))
    except ValueError as exc:
        logging.getLogger(__name__).warning("gmail drafts off: %s", exc)
        return None


def _mount_campaign_test_send(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """«Enviar prueba» behind its own switch and a valid token; a bad token leaves it off, never down."""
    app.state.campaign_test_send_enabled = False
    if not settings.v2_campaign_test_send_configured():
        return
    from origenlab_api.v2.gmail_send import GmailSender, load_send_token

    try:
        token = load_send_token(settings.v2_test_send_token_file or "")
    except ValueError as exc:
        logging.getLogger(__name__).warning("campaign test send disabled: %s", exc)
        return
    from origenlab_api.v2.campaign_test_send import V2CampaignTestSendRepository
    from origenlab_api.v2.campaign_test_send_routes import campaign_test_send_router

    app.state.campaign_test_send_repository = V2CampaignTestSendRepository(
        connect, dsn, GmailSender(token), settings.v2_v1_lane_content_dir,
        statement_timeout_ms=settings.v2_statement_timeout_ms,
    )
    app.include_router(campaign_test_send_router)
    app.state.campaign_test_send_enabled = True


def _mount_web_quote_form(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """«Solicitar cotización» form submission. Uses the same send token as «Enviar prueba»."""
    app.state.web_quote_form_enabled = False
    if not settings.v2_web_quote_form_configured():
        return
    from origenlab_api.v2.gmail_send import GmailSender, load_send_token

    try:
        token = load_send_token(settings.v2_test_send_token_file or "")
    except ValueError as exc:
        logging.getLogger(__name__).warning("web quote form disabled: %s", exc)
        return
    from origenlab_api.v2.web_quote_form import (
        WebQuoteFormCaps,
        sent_timestamps_last_24h,
        web_quote_form_router,
    )

    caps = WebQuoteFormCaps()
    # The global 24 h cap survives a restart: seeded from the form mails the capture stored in V2.
    caps.seed_from_timestamps(sent_timestamps_last_24h(connect, dsn))
    app.state.web_quote_form_sender = GmailSender(token)
    app.state.web_quote_form_caps = caps
    app.include_router(web_quote_form_router)
    app.state.web_quote_form_enabled = True


def _mount_web_publish(app: FastAPI, settings: Settings) -> None:
    """«Publicar web»: needs its own switch and a GitHub token; off, the route is a 404."""
    app.state.web_publish_enabled = False
    if not settings.v2_web_publish_configured():
        return
    from origenlab_api.v2._github import GithubPublishConfig
    from origenlab_api.v2.web_publish import web_publish_router

    assert settings.github_publish_token is not None
    try:
        app.state.web_publish_config = GithubPublishConfig(
            token=settings.github_publish_token,
            repo=settings.github_repo,
            ref=settings.github_ref,
            committer_name=settings.github_publish_committer_name,
            committer_email=settings.github_publish_committer_email,
        )
    except ValueError as exc:
        logging.getLogger(__name__).warning("web publish disabled: %s", exc)
        return
    app.include_router(web_publish_router)
    app.state.web_publish_enabled = True


def _mount_campaign_blocks(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """Mount the admin block/unblock commands only behind their own switch.

    Enforcement lives in the database and the read of the current holds is a workspace route,
    so an existing block is shown and refused whether or not this switch is on.
    """
    app.state.campaign_blocks_enabled = settings.v2_campaign_blocks_configured()
    if not app.state.campaign_blocks_enabled:
        return

    from origenlab_api.v2.campaign_block_routes import campaign_block_router
    from origenlab_api.v2.campaign_blocks import V2CampaignBlockRepository

    app.state.campaign_block_repository = V2CampaignBlockRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(campaign_block_router)


def _mount_crm_authoring(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """Mount the 29 CRM authoring commands only behind their own switch.

    Both a DSN and ``ORIGENLAB_V2_CRM_AUTHORING_ENABLED`` are required: reading the CRM and
    writing freeform people/organizations into it are separate permissions.  Off, every
    authoring path is a 404, which is the right answer for a surface that does not exist.
    """
    app.state.crm_authoring_enabled = settings.crm_authoring_configured()
    if not app.state.crm_authoring_enabled:
        return

    from origenlab_api.v2.crm_authoring import V2CrmAuthoringRepository
    from origenlab_api.v2.crm_authoring_routes import crm_authoring_router

    app.state.crm_authoring_repository = V2CrmAuthoringRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(crm_authoring_router)


def _mount_catalog(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """Mount the catalog reads and commands only behind ``ORIGENLAB_V2_QUOTING_ENABLED``; off, they are a 404."""
    app.state.quoting_enabled = settings.quoting_configured()
    if not app.state.quoting_enabled:
        return

    from origenlab_api.v2.catalog.commands import V2CatalogRepository
    from origenlab_api.v2.catalog.reads import V2CatalogReads
    from origenlab_api.v2.catalog.routes import catalog_command_router, catalog_read_router

    app.state.catalog_reads = V2CatalogReads(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.catalog_repository = V2CatalogRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.catalog_fx = _build_catalog_fx(settings, app.state.catalog_reads, connect, dsn)
    app.state.catalog_storage = _build_catalog_storage(settings)
    app.include_router(catalog_read_router)
    app.include_router(catalog_command_router)
    _mount_quotes(app, settings, dsn, connect)


def _mount_quotes(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """The Cotizador's reads and commands, under the catalog's switch (called from `_mount_catalog`).

    Both read the stored exchange rate on their own transaction's cursor (`inputs.resolve_draft`).
    On a miss the reads ask the full resolver (a provider, whose answer is stored, so opening a
    draft warms today's rate); the commands refuse (`no_provider`): no write transaction waits on
    a provider or holds a second connection.
    """
    from origenlab_api.v2.quotes.commands import V2QuoteRepository
    from origenlab_api.v2.quotes.inputs import no_provider
    from origenlab_api.v2.quotes.reads import V2QuoteReads
    from origenlab_api.v2.quotes.routes import quote_command_router, quote_read_router

    def fx_resolver(currency: str, day: Any) -> dict:
        return app.state.catalog_fx.rate(currency, day)

    app.state.quote_reads = V2QuoteReads(
        connect, dsn, fx_resolver=fx_resolver, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.quote_repository = V2QuoteRepository(
        connect, dsn, fx_resolver=no_provider, statement_timeout_ms=settings.v2_statement_timeout_ms,
    )
    app.include_router(quote_read_router)
    app.include_router(quote_command_router)


def _build_catalog_storage(settings: Settings, bucket: str = "catalog") -> Any:
    """One private bucket (`catalog` by default), or None (its routes then answer 503
    `storage_unavailable`). The case documents use `crm-documents` and read `mail`.

    A configuration that would expose the key (plain http to a remote host, a legacy JWT key) is
    refused here and logged without the key; the rest of the API still starts.
    """
    if not settings.catalog_storage_configured():
        return None

    import httpx

    from origenlab_api.v2.catalog.storage import SupabaseStorage

    assert settings.v2_storage_url is not None and settings.v2_storage_secret_key is not None  # noqa: S101
    client = httpx.Client(timeout=httpx.Timeout(30.0, connect=5.0))
    try:
        return SupabaseStorage(settings.v2_storage_url, settings.v2_storage_secret_key.get_secret_value(), client,
                               bucket=bucket)
    except ValueError as exc:
        client.close()
        logging.getLogger(__name__).warning("%s storage disabled: %s", bucket, exc)
        return None


def _build_catalog_fx(settings: Settings, reads: Any, connect: Any, dsn: str) -> Any:
    import datetime as dt
    from zoneinfo import ZoneInfo

    import httpx

    from origenlab_api.v2.catalog.fx import BdeProvider, FxCacheWriter, MindicadorProvider, PricingFx, quiet_http_logs

    quiet_http_logs()
    client = httpx.Client(timeout=5.0)
    password = settings.v2_bde_password.get_secret_value() if settings.v2_bde_password else None
    providers: list[Any] = [
        BdeProvider(settings.v2_bde_user, password, client,
                    {"USD": settings.v2_bde_series_usd, "EUR": settings.v2_bde_series_eur},
                    token=settings.v2_bde_token.get_secret_value() if settings.v2_bde_token else None),
        MindicadorProvider(client),
    ]
    return PricingFx(reads, FxCacheWriter(connect, dsn, settings.v2_statement_timeout_ms), providers,
                     lambda: dt.datetime.now(ZoneInfo("America/Santiago")).date())


def _mount_campaign_drafts(app: FastAPI, settings: Settings, dsn: str, connect: Any) -> None:
    """Mount the two campaign-draft commands only behind their own switch."""
    app.state.campaign_drafts_enabled = settings.v2_campaign_drafts_configured()
    if not app.state.campaign_drafts_enabled:
        return

    from origenlab_api.v2.campaign_draft_routes import campaign_draft_router
    from origenlab_api.v2.campaign_drafts import V2CampaignDraftRepository

    app.state.campaign_draft_repository = V2CampaignDraftRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(campaign_draft_router)


def _build_profile_login(settings: Settings, google: Any, connect: Any, dsn: str) -> Any:
    """The shared-sign-in profile configuration, or None when the switch is off.

    Fails the process — never a request — when the switch is on and anything it needs is
    missing or weak: the pepper (`profile_pin.validate_pepper`, the same rule in and out of
    production), the session secret, or a way to obtain a principal session at all (Google
    sign-in, or the local development shortcut).
    """
    if not settings.profile_login_enabled:
        if settings.dev_profile_principal_email:
            raise ValueError(
                "ORIGENLAB_DEV_PROFILE_PRINCIPAL_EMAIL needs ORIGENLAB_PROFILE_LOGIN_ENABLED=true"
            )
        return None

    from origenlab_api.v2.auth_session import CookieNames, CookieSigner
    from origenlab_api.v2.profile_auth import ProfileAuthRepository
    from origenlab_api.v2.profile_pin import PinHasher, validate_pepper
    from origenlab_api.v2.profile_routes import ProfileLoginConfig, is_reserved_dev_address

    session_secret = _secret(settings.auth_session_secret)
    pepper = validate_pepper(_secret(settings.profile_pin_pepper), session_secret=session_secret)
    if not (session_secret or "").strip():
        raise ValueError("ORIGENLAB_PROFILE_LOGIN_ENABLED requires ORIGENLAB_AUTH_SESSION_SECRET")
    dev_email = (settings.dev_profile_principal_email or "").strip().lower() or None
    if dev_email is not None:
        if settings.production_mode():
            raise ValueError("ORIGENLAB_DEV_PROFILE_PRINCIPAL_EMAIL is refused when ORIGENLAB_ENV=production")
        if not settings.dev_login_enabled:
            raise ValueError("ORIGENLAB_DEV_PROFILE_PRINCIPAL_EMAIL needs ORIGENLAB_DEV_LOGIN_ENABLED=true")
        if not is_reserved_dev_address(dev_email):
            raise ValueError(
                "ORIGENLAB_DEV_PROFILE_PRINCIPAL_EMAIL must be an invented address under a reserved "
                "test domain (.test, .invalid, .example, .localhost, example.com/org/net)"
            )
    if google is None and dev_email is None:
        raise ValueError(
            "ORIGENLAB_PROFILE_LOGIN_ENABLED needs a way to sign in: ORIGENLAB_GOOGLE_AUTH_ENABLED, "
            "or, for local development only, ORIGENLAB_DEV_PROFILE_PRINCIPAL_EMAIL"
        )
    secure = google.secure_cookies if google is not None else False
    return ProfileLoginConfig(
        profiles=ProfileAuthRepository(connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms),
        hasher=PinHasher(pepper),
        signer=google.signer if google is not None else CookieSigner(session_secret or ""),
        cookie_names=google.cookie_names if google is not None else CookieNames.for_secure(secure),
        secure_cookies=secure,
        session_ttl_seconds=settings.auth_session_ttl_seconds,
        production=settings.production_mode(),
        dev_principal_email=dev_email,
    )


def _mount_profile_login(app: FastAPI, settings: Settings, profile_login: Any, dsn: str) -> None:
    """Mount the profile routes when the switch is on; the dev shortcut only locally."""
    app.state.v2_dev_profile_login = False
    if profile_login is None:
        return
    from origenlab_api.v2.identity import is_loopback_dsn
    from origenlab_api.v2.profile_routes import dev_profile_router, profile_router

    app.include_router(profile_router)
    if profile_login.dev_principal_email is not None:
        # Checked again here, on the database this process will actually read: the shortcut
        # never exists against anything but a literal loopback address, and never in production.
        if settings.production_mode() or not is_loopback_dsn(dsn):
            raise ValueError(
                "the local profile sign-in shortcut refuses to load: production, or a database "
                "that is not on a literal loopback address"
            )
        app.include_router(dev_profile_router)
        app.state.v2_dev_profile_login = True


def _secret(value: SecretStr | None) -> str | None:
    return value.get_secret_value() if value is not None else None


def _refuse_unsafe_login_settings(settings: Settings) -> None:
    """Refuse login settings that are unsafe whether or not the V2 boundary is mounted.

    Google sign-in maps the address to `platform.operator`, which only the V2 database holds,
    so switching it on without one would mount nothing and look like it worked. The
    development header login is refused in production even where it would have no effect,
    so that a deployed environment carrying it is caught at the first start.
    """
    if settings.production_mode() and settings.dev_login_enabled:
        raise ValueError(
            "ORIGENLAB_DEV_LOGIN_ENABLED is refused when ORIGENLAB_ENV=production"
        )
    if settings.profile_login_enabled and not settings.v2_configured():
        raise ValueError(
            "ORIGENLAB_PROFILE_LOGIN_ENABLED requires ORIGENLAB_V2_DATABASE_URL: profiles and "
            "their PINs live in the V2 database"
        )
    if settings.production_mode() and settings.dev_profile_principal_email:
        raise ValueError("ORIGENLAB_DEV_PROFILE_PRINCIPAL_EMAIL is refused when ORIGENLAB_ENV=production")
    if settings.google_auth_enabled and not settings.v2_configured():
        raise ValueError(
            "ORIGENLAB_GOOGLE_AUTH_ENABLED requires ORIGENLAB_V2_DATABASE_URL: the signed-in "
            "address is mapped to platform.operator in the V2 database"
        )


def _mount_v2_command_boundary(
    app: FastAPI, settings: Settings, dsn: str, connect: Any
) -> None:
    """Mount `POST /v2/commands/*` only when it has been switched on deliberately.

    Configuring a V2 database says "read this". It does not say "record durable human
    decisions into it", and those are different permissions to grant — so the command router
    needs `ORIGENLAB_V2_COMMANDS_ENABLED` as well as the DSN. Off, the router is absent and
    every command path is a 404, which is the right answer for a surface that does not exist
    rather than a 503 for one that does but will not talk.
    """
    # Read by `/auth/session` as `case_commands_enabled`: the dashboard offers «Cambiar etapa» and
    # «Marcar ganada» only when the routes behind them are mounted.
    app.state.case_commands_enabled = settings.v2_commands_configured()
    if not app.state.case_commands_enabled:
        return

    from origenlab_api.v2.case_command_repository import V2CaseCommandRepository
    from origenlab_api.v2.case_command_routes import case_command_router
    from origenlab_api.v2.command_repository import V2CommandRepository
    from origenlab_api.v2.command_routes import command_router

    app.state.v2_command_repository = V2CommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    # The commercial-case commands run on the same database, as the same role, behind the
    # same switch. A second repository rather than a second connection pool: both are
    # `CommandTransaction`, and neither knows anything the other does not.
    app.state.v2_case_command_repository = V2CaseCommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    # The W11 task commands («En pausa hasta…», «Retomar ahora»): same database, role and switch.
    from origenlab_api.v2.task_command_repository import V2TaskCommandRepository
    from origenlab_api.v2.task_command_routes import task_command_router

    app.state.v2_task_command_repository = V2TaskCommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(command_router)
    app.include_router(case_command_router)
    app.include_router(task_command_router)
    # «Pendientes» (the shared to-do list on Hoy): same database, role and switch.
    from origenlab_api.v2.todos.reads import TodoReadRepository
    from origenlab_api.v2.todos.repository import V2TodoCommandRepository
    from origenlab_api.v2.todos.routes import todo_command_router, todo_read_router

    app.state.v2_todo_command_repository = V2TodoCommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.v2_todo_read_repository = TodoReadRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(todo_command_router)
    app.include_router(todo_read_router)
    # «Pagos» (the SII sales register and what is paid): same database, role and switch.
    from origenlab_api.v2.invoices.reads import InvoiceReadRepository
    from origenlab_api.v2.invoices.repository import V2InvoiceCommandRepository
    from origenlab_api.v2.invoices.routes import invoice_command_router, invoice_read_router

    app.state.v2_invoice_command_repository = V2InvoiceCommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.v2_invoice_read_repository = InvoiceReadRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(invoice_command_router)
    app.include_router(invoice_read_router)
    # «Finanzas» (Slice 9, 2026-11-09): finance.expense/supplier_order/monthly_target/partner_rule.
    # Same database (origenlab_api role) and V2 switch. The read repository serves the Mes KPI
    # cards and the sub-tabs; the command repository records expenses, supplier orders, the monthly
    # target and partner rule changes.
    from origenlab_api.v2.finance.reads import FinanceReadRepository
    from origenlab_api.v2.finance.repository import FinanceCommandRepository
    from origenlab_api.v2.finance.routes import finance_command_router, finance_read_router

    app.state.v2_finance_command_repository = FinanceCommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.v2_finance_read_repository = FinanceReadRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(finance_command_router)
    app.include_router(finance_read_router)
    # «Licitaciones» (spec 2026-10-19 §6.10): tender cases, same database, role and switch. The
    # Mercado Público ticket reads a tender's detail by code; without one the operator types the buyer.
    from origenlab_api.v2.tenders.mercado_publico import resolve_ticket
    from origenlab_api.v2.tenders.open_case import V2TenderCommandRepository
    from origenlab_api.v2.tenders.routes import (
        bidder_read_router,
        tender_command_router,
        tender_read_router,
    )

    app.state.v2_tender_command_repository = V2TenderCommandRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    from origenlab_api.v2.tenders.reads import TenderReadRepository

    app.state.v2_tender_read_repository = TenderReadRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.state.chilecompra_ticket = resolve_ticket(
        settings.v2_chilecompra_ticket.get_secret_value() if settings.v2_chilecompra_ticket else None
    )
    app.include_router(tender_command_router)
    app.include_router(tender_read_router)
    app.include_router(bidder_read_router)
    # «Prospectos» (spec 2026-10-23): machine-found prospects, classified at read time.
    from origenlab_api.v2.prospect_findings.commands import V2ProspectCommandRepository
    from origenlab_api.v2.prospect_findings.reads import ProspectFindingReadRepository
    from origenlab_api.v2.prospect_findings.routes import (
        prospect_calls_router,
        prospect_command_router,
        prospect_read_router,
    )

    app.state.v2_prospect_read_repository = ProspectFindingReadRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    _prospect_sender = None
    if settings.v2_test_send_token_file:
        try:
            from origenlab_api.v2.gmail_send import GmailSender as _GS, load_send_token as _lst
            _prospect_sender = _GS(_lst(settings.v2_test_send_token_file))
        except ValueError:
            pass  # token not valid; draft creation will refuse at call time
    app.state.v2_prospect_command_repository = V2ProspectCommandRepository(
        connect, dsn, sender=_prospect_sender, statement_timeout_ms=settings.v2_statement_timeout_ms
    )
    app.include_router(prospect_command_router)
    app.include_router(prospect_read_router)
    app.include_router(prospect_calls_router)
    # A case's documents (its purchase order): the private `crm-documents` bucket, and the
    # worker's `mail` bucket read to copy an email attachment. Without Storage configured the
    # routes answer 503 `storage_unavailable`; everything else here still works.
    from origenlab_api.v2.case_document_routes import case_document_command_router, case_document_read_router

    app.state.case_document_storage = _build_catalog_storage(settings, "crm-documents")
    app.state.mail_storage = _build_catalog_storage(settings, "mail")
    app.include_router(case_document_command_router)
    app.include_router(case_document_read_router)
    from origenlab_api.v2.mail_rules_auto import AutoMailRules, AutoMailRulesRunner
    from origenlab_api.v2.mail_rules_routes import mail_rules_command_router

    from origenlab_api.v2.people_rules_repository import PeopleRulesRepository

    app.state.people_rules_repository = PeopleRulesRepository(
        connect, dsn, statement_timeout_ms=settings.v2_statement_timeout_ms)
    app.state.auto_mail_rules = AutoMailRules(
        app.state.mail_rules_repository,
        people_repo=app.state.people_rules_repository,
        people_enabled=settings.v2_auto_people_enabled,
        interval_seconds=settings.v2_auto_mail_rules_interval_seconds,
        disabled_rules=frozenset(rule for rule, on in (("R14", settings.v2_auto_rule_r14_enabled),
                                                       ("R15", settings.v2_auto_rule_r15_enabled)) if not on),
    )
    app.state.auto_mail_rules_runner = AutoMailRulesRunner(app.state.auto_mail_rules)
    app.include_router(mail_rules_command_router)
    from origenlab_api.v2.triage_review_routes import triage_review_command_router

    app.include_router(triage_review_command_router)


app = create_app()
