import { describe, expect, it } from "vitest";

import {
  isAllowedPostPath,
  isAllowedUpstreamPath,
  stripApiPrefix,
} from "../src/allowlist";
import { buildUpstreamUrl } from "../src/proxy";

describe("allowlist", () => {
  const PRODUCTION_SMOKE_PATHS = ["/health"];

  // V1 surfaces with no role model and no redaction upstream. The Worker refuses them so
  // that V2 is the only browser path to CRM, contact and evidence data.
  const V1_BLOCKED_PATHS = [
    "/contacts/a@b.co",
    "/contacts/user%40example.com",
    "/contacts/anything",
    "/mirror/catalog/products",
    "/mirror/leads/summary",
    "/mirror/leads/prospects",
    "/mirror/audits/gmail-interactions",
    "/mirror/commercial/deals",
    "/mirror/x",
    "/operator/status",
    "/operator/automation-status",
    "/operator/procurement/status",
    "/operator/procurement/institutions",
    "/operator/procurement/institutions/test-institution-id",
    "/operator/procurement/queues/current_opportunity",
    "/operator/procurement/queues/historical_prospect",
    "/operator/procurement/queues/contact_gap",
    "/operator/procurement/queues/institution_match_review",
    "/operator/procurement/queues/line_evidence_review",
    "/operator/procurement/queues/retender_review",
    "/operator/procurement/tenders/745712-14-LE26",
    "/operator/procurement/tenders/745712-14-LE26/attachment-navigation",
    "/operator/procurement/tenders/745712-19-lp26",
    "/cases/warm",
    "/opportunities/commercial",
    "/opportunities/commercial/o_0123456789abcdef0123456789abcdef",
    "/operations/work-queue",
    "/operations/sales-opportunities",
    "/operations/customer-quotes",
    "/operations/customer-quotes/drive-pending",
    "/operations/customer-quotes/drive-pending/resolve",
    "/operations/tasks",
    "/operations/activities",
    "/operations/sales-opportunities/promote",
    "/operations/sales-opportunities/manual",
  ];

  it("stripApiPrefix maps /api/* to upstream paths", () => {
    expect(stripApiPrefix("/api/health")).toBe("/health");
    expect(stripApiPrefix("/api/operator/status")).toBe("/operator/status");
    expect(stripApiPrefix("/api/contacts/user%40example.com")).toBe("/contacts/user%40example.com");
    expect(stripApiPrefix("/api/mirror/catalog/products")).toBe("/mirror/catalog/products");
  });

  it("stripApiPrefix rejects paths outside /api", () => {
    expect(stripApiPrefix("/operator/status")).toBeNull();
    expect(stripApiPrefix("/health")).toBeNull();
  });

  it("isAllowedUpstreamPath allows /health and refuses unlisted paths", () => {
    expect(isAllowedUpstreamPath("/health")).toBe(true);
    expect(isAllowedUpstreamPath("/emails")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/send")).toBe(false);
  });

  it.each(PRODUCTION_SMOKE_PATHS)("allows production smoke path %s", (path) => {
    expect(isAllowedUpstreamPath(path)).toBe(true);
    expect(isAllowedUpstreamPath(`${path}?limit=20`)).toBe(true);
  });

  it.each(V1_BLOCKED_PATHS)("refuses the V1 path %s on every method list", (path) => {
    expect(isAllowedUpstreamPath(path)).toBe(false);
    expect(isAllowedUpstreamPath(`${path}?limit=20`)).toBe(false);
    expect(isAllowedPostPath(path)).toBe(false);
  });

  it("allows exactly the CRM workspace reads, GET only", () => {
    for (const path of [
      "/v2/workspace/overview",
      "/v2/workspace/pipeline",
      "/v2/workspace/pipeline/drafts",
      "/v2/workspace/drive",
      "/v2/workspace/review",
      "/v2/workspace/fx",
      "/v2/workspace/mail-sync",
      "/v2/workspace/operations",
      "/v2/workspace/operations/infrastructure",
      "/v2/workspace/mail-quote-numbers",
      "/v2/workspace/history",
      "/v2/cockpit/work-queue",
    ]) {
      expect(isAllowedUpstreamPath(path)).toBe(true);
      expect(isAllowedPostPath(path)).toBe(false);
    }
    expect(isAllowedUpstreamPath("/v2/cockpit/work-queue?limit=200")).toBe(true);
  });

  it("keeps every other workspace and cockpit path refused", () => {
    // Built upstream, GET-only and redacting, but not a browser surface: each of these is
    // a separate decision. Neighbours of the allowed paths are refused too.
    const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
    const sha = "a".repeat(64);
    for (const path of [
      "/v2/workspace",
      "/v2/workspace/",
      "/v2/workspace/overview/",
      "/v2/workspace/pipeline/extra",
      `/v2/workspace/pipeline/${uuid}`,
      "/v2/workspace/other",
      "/v2/workspace/fx/",
      "/v2/workspace/fx/usd",
      "/v2/workspace/mail-sync/",
      "/v2/workspace/mail-sync/contacto",
      "/v2/workspace/operations/",
      "/v2/workspace/operations/infrastructure/",
      "/v2/workspace/operations/infrastructure/extra",
      "/v2/workspace/operations/correo",
      "/v2/workspace/mail-quote-numbers/",
      "/v2/workspace/mail-quote-numbers/CN09901",
      "/v2/workspace/mail-quote-numbersx",
      "/v2/workspace/history/",
      "/v2/workspace/historyx",
      "/v2/cockpit",
      "/v2/cockpit/work-queue/",
      "/v2/cockpit/work-queue/1",
      "/v2/cockpit/kpis",
      "/v2/cockpit/opportunities",
      `/v2/cockpit/opportunities/${uuid}`,
      `/v2/cockpit/opportunities/${uuid}/timeline/`,
      `/v2/cockpit/opportunities/${uuid}/timeline/extra`,
      "/v2/cockpit/opportunities/not-a-uuid/timeline",
      "/v2/cockpit/quotations",
      `/v2/cockpit/quotations/${uuid}`,
      `/v2/cockpit/evidence/${uuid}`,
      "/v2/cockpit/search",
      "/v2/cockpit/case-archive",
      "/v2/cockpit/import-review",
      `/v2/cockpit/import-review/documents/${sha}`,
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("allows the case timeline", () => {
    const path = "/v2/cockpit/opportunities/96301691-af05-41ea-82e3-05f5fae40837/timeline";
    expect(isAllowedUpstreamPath(path)).toBe(true);
    expect(isAllowedPostPath(path)).toBe(false);
  });

  it("still refuses the cockpit opportunity detail", () => {
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    for (const path of [
      `/v2/cockpit/opportunities/${uuid}`,
      `/v2/cockpit/opportunities/${uuid}/`,
      `/v2/cockpit/opportunities/${uuid.toUpperCase()}/timeline`,
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("forwards exactly the fourteen Marketing reads, GET only, and nothing near them", async () => {
    const { isAllowedMarketingCommandPostPath } = await import("./allowlist");
    const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
    for (const path of [
      "/v2/workspace/marketing",
      "/v2/workspace/marketing/taxonomy",
      "/v2/workspace/marketing/audience",
      `/v2/workspace/marketing/campaigns/${uuid}`,
      `/v2/workspace/marketing/campaigns/${uuid}/freeze-preview`,
      `/v2/workspace/marketing/campaigns/${uuid}/recipients`,
      `/v2/workspace/marketing/campaigns/${uuid}/archive`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/recipients`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/replies`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/audit`,
      "/v2/workspace/marketing/suppressions",
      "/v2/workspace/marketing/campaign-blocks",
      "/v2/workspace/marketing/analytics",
      "/v2/workspace/marketing/analytics/people",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
    for (const path of [
      "/v2/workspace/marketing/",
      "/v2/workspace/marketing/analytics/",
      "/v2/workspace/marketing/analytics/people/x",
      "/v2/workspace/marketing/analytics/export",
      "/v2/workspace/marketing/campaigns",
      "/v2/workspace/marketing/campaigns/not-a-uuid",
      `/v2/workspace/marketing/campaigns/${uuid.toUpperCase()}`,
      `/v2/workspace/marketing/campaigns/${uuid}/recipients/x`,
      `/v2/workspace/marketing/campaigns/${uuid}/send`,
      "/v2/workspace/marketing/audience/export",
      `/v2/workspace/marketing/campaigns/${uuid}/archive/`,
      `/v2/workspace/marketing/campaigns/${uuid}/archive/html`,
      `/v2/workspace/marketing/campaigns/${uuid}/archive.html`,
      `/v2/workspace/marketing/campaigns/${uuid}/history`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/recipients/export`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/replies/sync`,
      `/v2/workspace/marketing/campaigns/${uuid}/history/gmail`,
      `/v2/workspace/marketing/campaigns/${uuid.toUpperCase()}/history/audit`,
      "/v2/workspace/marketing/campaigns/archive",
      "/v2/workspace/marketing/calendar",
      "/v2/workspace/marketing/suppressions/",
      "/v2/workspace/marketing/suppressions/export",
      "/v2/workspace/marketing/campaign-blocks/",
      "/v2/workspace/marketing/campaign-blocks/export",
      `/v2/workspace/marketing/campaign-blocks/${uuid}`,
      "/v2/workspace/marketing/unsubscribe",
      "/v2/unsubscribe/preview",
      "/v2/unsubscribe",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
    expect(isAllowedMarketingCommandPostPath("/v2/commands/freeze-campaign-audience?x=1")).toBe(true);
  });

  it("forwards exactly the two CRM card reads, GET only, and nothing near them", () => {
    for (const path of ["/v2/workspace/providers", "/v2/workspace/equipment-interests"]) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(`${path}?x=1`), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
    for (const path of [
      "/v2/workspace",
      "/v2/workspace/",
      "/v2/workspace/providers/",
      "/v2/workspace/providers/directory",
      "/v2/workspace/provider",
      "/v2/workspace/providersx",
      "/v2/workspace/Providers",
      "/v2/workspace/equipment-interests/",
      "/v2/workspace/equipment-interests/persons",
      "/v2/workspace/equipment-interest",
      "/v2/workspace/equipment_interests",
      "/v2/workspace/equipment-interests.json",
      "/v2/workspace/equipment-interests%2F..%2Fpipeline",
      "/workspace/providers",
      "/v2/providers",
      "/v2/equipment-interests",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("refuses the bare V1 prefixes and does not confuse them with their V2 namesakes", () => {
    for (const path of ["/contacts", "/contacts/", "/mirror", "/mirror/"]) {
      expect(isAllowedUpstreamPath(path)).toBe(false);
    }
    expect(isAllowedUpstreamPath("/v2/contacts")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/mirror/commercial/deals")).toBe(false);
  });

  it("keeps representative write and non-dashboard paths blocked", () => {
    expect(isAllowedUpstreamPath("/emails")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/send")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/procurement/queues/not_a_real_queue")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/procurement/send")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/procurement/institutions/id/extra")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/procurement/tenders/id/extra")).toBe(false);
    expect(
      isAllowedUpstreamPath(
        "/operator/procurement/tenders/745712-19-LP26/attachment-navigation/extra",
      ),
    ).toBe(false);
    expect(isAllowedUpstreamPath("/operator/procurement/tenders/")).toBe(false);
    // Path-traversal / deeper-segment variants must never sneak past the
    // single-segment tender_code allowlist regex.
    expect(isAllowedUpstreamPath("/operator/procurement/tenders/../status")).toBe(false);
    expect(isAllowedUpstreamPath("/operator/procurement/tenders/id/../../status")).toBe(false);
    expect(isAllowedUpstreamPath("/api/operator/status")).toBe(false);
    // Legacy equipment HTTP surface is retired (apps/api no longer serves this
    // route); the dashboard's actionable-opportunity summary now sources from
    // /operator/procurement/status (W1).
    expect(isAllowedUpstreamPath("/opportunities/equipment")).toBe(false);
  });
});

describe("buildUpstreamUrl", () => {
  it("joins upstream base, path, and query", () => {
    expect(buildUpstreamUrl("https://api.example.com", "/health", "")).toBe(
      "https://api.example.com/health",
    );
    expect(buildUpstreamUrl("https://api.example.com/", "/cases/warm", "?limit=20")).toBe(
      "https://api.example.com/cases/warm?limit=20",
    );
  });
});

describe("operator identity is never derived by the Worker", () => {
  it("drops a browser-sent operator header and ignores a Cloudflare Access header", async () => {
    const { buildUpstreamHeaders, OPERATOR_EMAIL_HEADER } = await import("./proxy");
    const incoming = new Headers({
      "Cf-Access-Authenticated-User-Email": "Tatiana@OrigenLab.CL",
      "X-OriginLab-Operator-Email": "spoofed@attacker.example",
    });
    const headers = buildUpstreamHeaders(
      { ORIGENLAB_API_UPSTREAM: "https://api.example.com", ORIGENLAB_API_AUTH_TOKEN: "secret" },
      incoming,
    );
    expect(headers.get(OPERATOR_EMAIL_HEADER)).toBeNull();
    expect(headers.has("Cf-Access-Authenticated-User-Email")).toBe(false);
  });
});


describe("V2 durable read boundary allowlist", () => {
  it("allows exactly the ten V2 listing paths", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of [
      "/v2/contacts",
      "/v2/organizations",
      "/v2/prospects",
      "/v2/opportunities/active",
      "/v2/tasks/due",
      "/v2/review/summary",
      "/v2/quotes/followup",
      "/v2/evidence",
      "/v2/evidence/records",
      "/v2/cases",
    ]) {
      expect(isAllowedUpstreamPath(path)).toBe(true);
    }
  });

  it("allows a card path only when the identifier is UUID-shaped", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    const id = "96301691-af05-51ea-82e3-05f5fae40837";
    expect(isAllowedUpstreamPath(`/v2/contacts/${id}`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/organizations/${id}`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/cases/${id}`)).toBe(true);
    // Uppercase, a wrong length and a trailing sub-resource are all refused: the shape is
    // the allowlist, not a `.+` that would forward whatever the browser asked for.
    expect(isAllowedUpstreamPath(`/v2/contacts/${id.toUpperCase()}`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/contacts/${id}/evidence`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/prospects/${id}`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/evidence/${id}`)).toBe(false);
    // A case has sub-resources upstream in every direction a command could take. None of
    // them is a path this Worker knows, and the card path does not widen into them.
    expect(isAllowedUpstreamPath(`/v2/cases/${id}/organizations`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/cases/${id}/stage`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/cases/${id.toUpperCase()}`)).toBe(false);
    // The one named sub-resource under an organization, and only that one.
    expect(isAllowedUpstreamPath(`/v2/organizations/${id}/cases`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/organizations/${id}/cases?limit=50`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/organizations/${id}/quotes`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/organizations/${id}/cases/${id}`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/organizations/${id.toUpperCase()}/cases`)).toBe(false);
  });

  it("allows the listed paths with a query string", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/contacts?limit=50&offset=0")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/tasks/due?horizon_days=0")).toBe(true);
  });

  it("refuses any V2 path that is not listed by name", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    // The list is exact on purpose. A future V2 command route must not become
    // reachable through this Worker just because it lives under /v2.
    for (const path of [
      "/v2",
      "/v2/",
      "/v2/contacts/123",
      "/v2/organizations/abc",
      "/v2/commands/promote",
      "/v2/contacts/96301691-af05-51ea-82e3-05f5fae40837/merge",
      "/v2/review",
      "/v2/review/summary/extra",
      "/v2/tasks",
      "/v2/opportunities",
      // The record queue is one literal path. Nothing else under it is reachable, so a
      // per-record sub-resource -- the shape a promote command would take -- is refused.
      "/v2/evidence/records/96301691-af05-51ea-82e3-05f5fae40837",
      "/v2/evidence/records/promote",
      "/v2/evidence/record",
      "/v2/case",
      "/v2/cases/",
      "/v2/cases/123",
      "/v2/cases/open",
      "/v2/../operations/work-queue",
    ]) {
      expect(isAllowedUpstreamPath(path)).toBe(false);
    }
  });

  it("does not make any V2 path POST-writable", async () => {
    const { isAllowedPostPath } = await import("./allowlist");
    for (const path of [
      "/v2/contacts",
      "/v2/organizations",
      "/v2/review/summary",
      "/v2/evidence",
      "/v2/evidence/records",
      "/v2/contacts/96301691-af05-51ea-82e3-05f5fae40837",
      "/v2/organizations/96301691-af05-51ea-82e3-05f5fae40837",
      "/v2/cases",
      "/v2/cases/96301691-af05-51ea-82e3-05f5fae40837",
      "/v2/commands/promote",
    ]) {
      expect(isAllowedPostPath(path)).toBe(false);
    }
  });

  // The eight non-sending Marketing commands. The one command that sends — the admin-only test
  // send of one campaign email to one address — has its own test below.
  it("allows the nine non-sending Marketing commands as POST, and no campaign send, approve, schedule or activate", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of [
      "/v2/commands/create-campaign-draft",
      "/v2/commands/save-campaign-draft",
      "/v2/commands/freeze-campaign-audience",
      "/v2/commands/set-campaign-planning",
      "/v2/commands/resolve-unsubscribe-review",
      "/v2/commands/dismiss-unsubscribe-review",
      "/v2/commands/confirm-triage-unsubscribe",
      "/v2/commands/block-campaign",
      "/v2/commands/unblock-campaign",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false); // never GET-readable
    }
    for (const path of [
      "/v2/commands/send-campaign",
      "/v2/commands/approve-campaign",
      "/v2/commands/activate-campaign",
      "/v2/commands/dry-run-campaign",
      "/v2/commands/grant-recontact-override",
      "/v2/commands/freeze-campaign-audience/",
      "/v2/commands/freeze-campaign-audience-and-send",
      "/v2/commands/set-campaign-planning/",
      "/v2/commands/set-campaign-planning-and-send",
      "/v2/commands/schedule-campaign",
      "/v2/commands/schedule-campaign-send",
      "/v2/commands/enqueue-campaign",
      "/v2/commands/clear-campaign-planning",
      "/v2/commands/SET-CAMPAIGN-PLANNING",
      // Campaign blocks: exactly the two commands; nothing that resumes, expires or sends.
      "/v2/commands/block-campaign/",
      "/v2/commands/unblock-campaign-and-send",
      "/v2/commands/resume-campaign",
      "/v2/commands/pause-campaign",
      "/v2/commands/expire-campaign-block",
      "/v2/commands/BLOCK-CAMPAIGN",
      // W10: the unsubscribe preview and apply are API-only operator tooling, never the browser's.
      "/v2/commands/apply-unsubscribe-replies",
      "/v2/unsubscribe/preview",
      "/v2/commands/resolve-unsubscribe-review/",
      "/v2/commands/dismiss-unsubscribe-review-all",
      "/v2/commands/confirm-triage-unsubscribe/",
      "/v2/commands/confirm-triage-unsubscribes",
      "/v2/commands/apply-triage-unsubscribes",
      // Removed 2026-10-10: reopening is a stage move on the same case now.
      "/v2/commands/reopen-commercial-case",
      "/v2/commands/lift-unsubscribe",
      "/v2/commands/resubscribe",
      "/v2/commands/revoke-block",
      "/v2/commands/sync-gmail-replies",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("allows the test send as an exact POST with a small body, and its history as a GET", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, marketingCommandMaxBytes } = await import("./allowlist");
    expect(isAllowedPostPath("/v2/commands/send-campaign-test")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/commands/send-campaign-test")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/send-campaign-test")).toBe(4_096);
    expect(isAllowedUpstreamPath("/v2/workspace/marketing/test-send-history?v1_lane_key=cyber-2026-10")).toBe(true);
    for (const p of ["/v2/commands/send-campaign", "/v2/commands/send-campaign-test/", "/v2/commands/send-campaign-tests",
                     "/v2/workspace/marketing/test-send-history/x"]) {
      expect(isAllowedPostPath(p), p).toBe(false);
      expect(isAllowedUpstreamPath(p), p).toBe(false);
    }
  });

  it("allows six case commands and keeps the remaining evidence-bound routes unreachable", async () => {
    // The command boundary EXISTS in apps/api: POST /v2/commands/* records durable human
    // decisions -- six about staged evidence (including confirm-person-from-evidence), and nine
    // about a commercial case. Building that boundary and letting a browser reach it are two
    // separate decisions. The second has been taken for exactly six case commands, the ones the
    // case drawer uses: advance-case-stage («Cambiar etapa»), record-case-won («Marcar
    // ganada»), resolve-current-revision («Elegir revisión vigente») and record-case-quotation
    // («Registrar cotización», «Nueva revisión»). Every other one stays refused, as POST and as GET.
    //
    // The list is written out in full on purpose. A route added to apps/api and forgotten
    // here would be forgotten silently; a route added here that does not exist costs one
    // redundant assertion, which is the cheaper mistake.
    const { CASE_COMMAND_POST_PATHS, isAllowedCaseCommandPostPath, isAllowedPostPath, isAllowedUpstreamPath } =
      await import("./allowlist");
    for (const path of [
      // evidence review
      "/v2/commands/keep-evidence-pending",
      "/v2/commands/confirm-organization",
      "/v2/commands/create-organization",
      "/v2/commands/attach-contact-address",
      "/v2/commands/attribute-sender-organization",
      "/v2/commands/confirm-person-from-evidence",
      // the commercial case, minus the ones the drawer and «Correos sin caso» use
      "/v2/commands/record-case-interest",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
    const allowed = [
      "/v2/commands/advance-case-stage",
      "/v2/commands/add-case-organization",
      "/v2/commands/set-case-organization-role",
      "/v2/commands/record-case-won",
      "/v2/commands/resolve-current-revision",
      "/v2/commands/record-case-quotation",
      "/v2/commands/link-case-evidence",
      // W11 tasks: «En pausa hasta…», «Hecho», «Retomar ahora».
      "/v2/commands/create-task",
      "/v2/commands/complete-task",
      "/v2/commands/cancel-task",
      // «Abrir caso» from a «Correos sin caso» row (owner decision 2026-10-10).
      "/v2/commands/open-commercial-case",
      // «Completar con la cotización del correo» (2026-10-13).
      "/v2/commands/complete-case-from-sent-quote",
      "/v2/commands/create-request-from-forward",
      "/v2/commands/dismiss-forwarded-request",
      // «Adjuntar OC»: copy a case email's purchase order, or remove one (2026-10-12).
      "/v2/commands/attach-case-document-from-email",
      "/v2/commands/remove-case-document",
      // «Pendientes» on Hoy.
      "/v2/commands/create-todo",
      "/v2/commands/update-todo",
      "/v2/commands/move-todo",
      "/v2/commands/complete-todo",
      "/v2/commands/reopen-todo",
      "/v2/commands/delete-todo",
      // «Pagos»: a document's case, «Pagada» and its undo (2026-10-28).
      "/v2/commands/set-invoice-case",
      "/v2/commands/mark-invoice-paid",
      "/v2/commands/mark-invoice-unpaid",
      // The case panel's «Origen» select (2026-11-09).
      "/v2/commands/set-case-origin",
      // «En pausa hasta…» as a state (2026-11-13).
      "/v2/commands/set-case-pause",
      // The follow-up encargado + channel pair («Ventas › Seguimiento», 2026-11-18).
      "/v2/commands/set-case-follow-up",
      // «Deshacer ganada» (2026-12-03).
      "/v2/commands/undo-case-win",
      // «Condición de pago» + «Entrega estimada» (2026-12-04).
      "/v2/commands/set-case-payment-terms",
      // «Registrar F29» (2026-12-05).
      "/v2/commands/record-tax-period",
      "/v2/commands/remove-tax-period",
      // «Importaciones» (2026-12-06).
      "/v2/commands/allocate-purchase",
      "/v2/commands/remove-purchase-allocation",
      // «Giros del SII» (2026-12-07).
      "/v2/commands/import-sii-giros",
      // «Monto según la OC» and reclassify a purchase (2026-12-07).
      "/v2/commands/set-won-amount",
      "/v2/commands/set-case-distributed",
      "/v2/commands/set-case-advance-received",
      "/v2/commands/reclassify-purchase",
      // «Finanzas» commands: expenses, supplier orders, monthly target, partner rule (2026-11-09).
      "/v2/commands/upsert-expense",
      "/v2/commands/remove-expense",
      "/v2/commands/upsert-supplier-order",
      "/v2/commands/set-monthly-target",
      "/v2/commands/set-partner-rule",
      // «Finanzas desde cero» (2026-12-15).
      "/v2/commands/upsert-partner-transfer",
      "/v2/commands/confirm-partner-transfer",
      "/v2/commands/remove-partner-transfer",
      "/v2/commands/restore-partner-transfer",
      "/v2/commands/allocate-partner-transfer",
      "/v2/commands/set-paid-by",
      "/v2/commands/remove-finance-document",
      "/v2/commands/restore-expense",
      "/v2/commands/restore-finance-document",
      "/v2/commands/restore-purchase-allocation",
      "/v2/commands/set-paid-on",
      "/v2/commands/remove-supplier-order",
      "/v2/commands/restore-supplier-order",
      "/v2/commands/add-row-payment",
      "/v2/commands/remove-row-payment",
      "/v2/commands/cede-invoice",
      "/v2/commands/undo-invoice-cession",
      "/v2/commands/record-cession-payout",
      "/v2/commands/record-cession-release",
      "/v2/commands/remove-cession-payout",
      "/v2/commands/convert-payment-to-payout",
      "/v2/commands/restore-row-payment",
      "/v2/commands/link-order-document",
      "/v2/commands/unlink-order-document",
      "/v2/commands/upsert-supplier-payee",
      "/v2/commands/pay-orders-by-partner",
      "/v2/commands/record-bank-balance",
      "/v2/commands/remove-bank-balance",
      "/v2/commands/record-tgr-agreement",
      "/v2/commands/remove-tgr-agreement",
      "/v2/commands/record-tgr-instalment-payment",
      "/v2/commands/remove-tgr-instalment-payment",
      "/v2/commands/record-tgr-giro-totals",
      "/v2/commands/set-cession-client-due",
      "/v2/commands/record-cession-client-payment",
      "/v2/commands/remove-cession-client-payment",
      "/v2/commands/set-assumed-pay-on",
      "/v2/commands/set-import-estimate",
      "/v2/commands/link-advance-to-invoice",
      "/v2/commands/unlink-advance-from-invoice",
    ];
    expect(CASE_COMMAND_POST_PATHS).toHaveLength(83);
    for (const path of allowed) {
      expect(isAllowedCaseCommandPostPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(true);
      // A command is never a read.
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("allows GET of the tender list, «En Mercado Público» and one tender's page, nothing under them, never a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
    for (const path of ["/v2/tenders", "/v2/tenders?status=postulada", `/v2/tenders/${uuid}`, "/v2/tenders/discovered", `/v2/tenders/discovered/${uuid}`]) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
    for (const path of [
      "/v2/tenders/",
      `/v2/tenders/${uuid}/`,
      `/v2/tenders/${uuid}/annexes`,
      `/v2/tenders/${uuid}/prepare`,
      `/v2/tenders/${uuid.toUpperCase()}`,
      "/v2/tenders/not-a-uuid",
      "/v2/tenders/../v2/cases",
      "/v2/tendersx",
      "/v2/tenders/discovered/",
      "/v2/tenders/discovered/x",
      `/v2/tenders/discovered/${uuid}/`,
      `/v2/tenders/discovered/${uuid}/files`,
      `/v2/tenders/discovered/${uuid.toUpperCase()}`,
      "/v2/tenders/discoveredx",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("lists the tender commands in their own list, exactly, never a neighbour", async () => {
    const {
      TENDER_COMMAND_POST_PATHS,
      isAllowedCaseCommandPostPath,
      isAllowedPostPath,
      isAllowedTenderCommandPostPath,
      isAllowedUpstreamPath,
      marketingCommandMaxBytes,
    } = await import("./allowlist");
    expect(TENDER_COMMAND_POST_PATHS).toHaveLength(14);
    expect(isAllowedTenderCommandPostPath("/v2/commands/review-notice")).toBe(true);
    expect(isAllowedTenderCommandPostPath("/v2/commands/review-notice/")).toBe(false);
    expect(isAllowedPostPath("/v2/commands/review-notice")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/commands/review-notice")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/review-notice")).toBe(16_384);
    expect(isAllowedTenderCommandPostPath("/v2/commands/remove-tender-annex")).toBe(true);
    expect(isAllowedTenderCommandPostPath("/v2/commands/remove-tender-annex/")).toBe(false);
    expect(isAllowedPostPath("/v2/commands/remove-tender-annex")).toBe(true);
    expect(isAllowedCaseCommandPostPath("/v2/commands/remove-tender-annex")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/commands/remove-tender-annex")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/remove-tender-annex")).toBe(16_384);
    expect(isAllowedTenderCommandPostPath("/v2/commands/create-tender-offer-quote")).toBe(true);
    expect(isAllowedTenderCommandPostPath("/v2/commands/create-tender-offer-quote/")).toBe(false);
    expect(isAllowedPostPath("/v2/commands/create-tender-offer-quote")).toBe(true);
    expect(isAllowedCaseCommandPostPath("/v2/commands/create-tender-offer-quote")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/commands/create-tender-offer-quote")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/create-tender-offer-quote")).toBe(16_384);
    expect(isAllowedTenderCommandPostPath("/v2/commands/prepare-tender-bid")).toBe(true);
    expect(isAllowedTenderCommandPostPath("/v2/commands/prepare-tender-bid/")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/commands/prepare-tender-bid")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/prepare-tender-bid")).toBe(16_384);
    expect(isAllowedTenderCommandPostPath("/v2/commands/set-tender-status")).toBe(true);
    expect(isAllowedPostPath("/v2/commands/set-tender-status")).toBe(true);
    expect(isAllowedCaseCommandPostPath("/v2/commands/set-tender-status")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/commands/set-tender-status")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/set-tender-status")).toBe(16_384);
    expect(isAllowedTenderCommandPostPath("/v2/commands/open-tender-case")).toBe(true);
    expect(isAllowedPostPath("/v2/commands/open-tender-case")).toBe(true);
    expect(isAllowedCaseCommandPostPath("/v2/commands/open-tender-case")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/commands/open-tender-case")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/open-tender-case")).toBe(16_384);
    for (const path of [
      "/v2/commands/open-tender-case/",
      "/v2/commands/open-tender-case-all",
      "/v2/commands/open-tender",
      "/v2/tenders/open-tender-case",
      "/v2/commands/set-tender-status/",
      "/v2/commands/set-tender-status-now",
      "/v2/tenders",
    ]) {
      expect(isAllowedTenderCommandPostPath(path), path).toBe(false);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("allows GET of the bidder profile and one document's link, nothing beside them, never a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
    for (const path of ["/v2/bidder", `/v2/bidder/documents/${uuid}/url`]) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
    for (const path of [
      "/v2/bidder/",
      "/v2/bidder/profile",
      "/v2/bidder/documents",
      `/v2/bidder/documents/${uuid}`,
      `/v2/bidder/documents/${uuid}/url/`,
      `/v2/bidder/documents/${uuid.toUpperCase()}/url`,
      "/v2/bidder/documents/not-a-uuid/url",
      `/v2/bidder/documents/${uuid}/../url`,
      "/v2/bidderx",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("lists the bidder commands exactly, with the upload apart", async () => {
    const {
      isAllowedCatalogUploadPostPath,
      isAllowedPostPath,
      isAllowedTenderCommandPostPath,
      isAllowedUpstreamPath,
      marketingCommandMaxBytes,
    } = await import("./allowlist");
    for (const path of ["/v2/commands/save-bidder-profile", "/v2/commands/retire-bidder-document"]) {
      expect(isAllowedTenderCommandPostPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(marketingCommandMaxBytes(path), path).toBe(16_384);
    }
    // The upload is multipart: a catalog-style upload path, not a tender JSON command.
    expect(isAllowedTenderCommandPostPath("/v2/commands/add-bidder-document")).toBe(false);
    expect(isAllowedCatalogUploadPostPath("/v2/commands/add-bidder-document")).toBe(true);
    expect(isAllowedPostPath("/v2/commands/add-bidder-document")).toBe(true);
    expect(isAllowedTenderCommandPostPath("/v2/commands/attach-tender-annexes")).toBe(false);
    expect(isAllowedCatalogUploadPostPath("/v2/commands/attach-tender-annexes")).toBe(true);
    expect(isAllowedPostPath("/v2/commands/attach-tender-annexes")).toBe(true);
    for (const path of [
      "/v2/commands/attach-tender-annexes/",
      "/v2/commands/attach-tender-annex",
      "/v2/commands/attach-tender-annexes2",
      "/v2/commands/save-bidder-profile/",
      "/v2/commands/save-bidder-profiles",
      "/v2/commands/retire-bidder-document/",
      "/v2/commands/add-bidder-document/",
      "/v2/commands/add-bidder-documents",
      "/v2/commands/delete-bidder-document",
      "/v2/bidder",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("matches the allowed case command paths exactly, never a neighbour", async () => {
    const { isAllowedPostPath, marketingCommandMaxBytes } = await import("./allowlist");
    expect(marketingCommandMaxBytes("/v2/commands/advance-case-stage")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/set-case-organization-role")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/record-case-won")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/resolve-current-revision")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/record-case-quotation")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/link-case-evidence")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/create-task")).toBe(16_384);
    expect(marketingCommandMaxBytes("/v2/commands/set-case-origin")).toBe(16_384);
    for (const path of [
      "/v2/commands/set-case-origin/",
      "/v2/commands/set-case-origins",
      "/v2/commands/SET-CASE-ORIGIN",
      "/v2/commands/advance-case-stage/",
      "/v2/commands/advance-case-stage-all",
      "/v2/commands/record-case-won/x",
      "/v2/commands/record-case-lost",
      "/v2/commands/record-case-wonder",
      "/v2/commands/RECORD-CASE-WON",
      "/v2/commands/correct-case-stage",
      "/v2/commands/unlink-case-evidence",
      "/v2/commands/resolve-current-revision/",
      "/v2/commands/resolve-current-revisions",
      "/v2/commands/record-case-quotation/x",
      "/v2/commands/complete-case-from-sent-quote/x",
      "/v2/commands/record-historical-quotation",
      "/v2/commands/void-historical-quote-revision",
      "/v2/commands/RECORD-CASE-QUOTATION",
      "/v2/commands/create-task/",
      "/v2/commands/create-tasks",
      "/v2/commands/delete-task",
      "/v2/commands/update-task",
      "/v2/commands/cancel-task/x",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });
});

describe("«Pagos» (invoices) allowlist", () => {
  it("allows GET of the register only, its three JSON commands and the CSV upload as exact POST paths", async () => {
    const { isAllowedCatalogUploadPostPath, isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/invoices")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/workspace/invoices?opportunity_id=aaaaaaaa-1111-4111-8111-111111111111")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/invoices")).toBe(false);
    for (const path of ["/v2/workspace/invoices/1", "/v2/workspace/invoices/", "/v2/workspace/invoicesx"]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
    for (const path of ["/v2/commands/set-invoice-case", "/v2/commands/mark-invoice-paid",
      "/v2/commands/mark-invoice-unpaid", "/v2/commands/import-invoices"]) {
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedPostPath(`${path}/x`), `${path}/x`).toBe(false);
    }
    expect(isAllowedCatalogUploadPostPath("/v2/commands/import-invoices")).toBe(true);
    expect(isAllowedCatalogUploadPostPath("/v2/commands/mark-invoice-paid")).toBe(false);
  });
});

describe("«Finanzas» v3 allowlist", () => {
  it("allows all five finance reads as exact GET paths, never as POST", async () => {
    const { isAllowedUpstreamPath, isAllowedPostPath } = await import("./allowlist");
    for (const path of [
      "/v2/workspace/finance/resumen",
      "/v2/workspace/finance/mes",
      "/v2/workspace/finance/expenses",
      "/v2/workspace/finance/supplier-orders",
      "/v2/workspace/finance/settings",
      "/v2/workspace/finance/calendario",
      "/v2/workspace/finance/pronostico",
      "/v2/workspace/finance/iva",
      "/v2/workspace/finance/importaciones",
      "/v2/workspace/finance/ocs",
      "/v2/workspace/finance/quitadas",
      "/v2/workspace/finance/caja?desde=2026-12-01&saldo_inicial=0",
      "/v2/workspace/finance/hoy",
      "/v2/workspace/finance/ventas",
      "/v2/workspace/finance/panel",
      "/v2/workspace/finance/reparto",
      "/v2/workspace/finance/mi-plata",
      "/v2/workspace/finance/gastos?period=2026-11",
      "/v2/workspace/finance/compras",
      "/v2/workspace/finance/facturas-venta?period=2026-11",
      "/v2/workspace/finance/separar-candidatos",
      "/v2/workspace/finance/registro?subject_kind=expense&subject_id=6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11",
      "/v2/workspace/finance/export.xlsx?period=2026",
      "/v2/workspace/finance/finance-documents/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11/url",
      "/v2/workspace/finance/venta/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11",
      "/v2/workspace/finance/venta/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11/reparto?monto=1190000",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("refuses trailing slash, extra segment and neighbour paths under finance/", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of [
      "/v2/workspace/finance",
      "/v2/workspace/finance/",
      "/v2/workspace/finance/resumen/",
      "/v2/workspace/finance/resumen/extra",
      "/v2/workspace/finance/por-cobrar",
      "/v2/workspace/finance/gastos/",
      "/v2/workspace/finance/gastos/extra",
      "/v2/workspace/finance/mi-plata/extra",
      "/v2/workspace/finance/export",
      "/v2/workspace/finance/finance-documents",
      "/v2/workspace/finance/finance-documents/not-a-uuid/url",
      "/v2/workspace/finance/finance-documents/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11",
      "/v2/workspace/financex",
      "/v2/workspace/finance/venta",
      "/v2/workspace/finance/reparto/",
      "/v2/workspace/finance/reparto/extra",
      "/v2/workspace/finance/panel/",
      "/v2/workspace/finance/panel/extra",
      "/v2/workspace/finance/venta/not-a-uuid",
      "/v2/workspace/finance/venta/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11/",
      "/v2/workspace/finance/venta/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11/extra",
      "/v2/workspace/finance/venta/6c1f1b7e-0a43-4d3a-9d52-1f0e2f6a8b11/reparto/",
      "/v2/workspace/finance/venta/not-a-uuid/reparto",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("«Finanzas desde cero» document upload allowlist", () => {
  it("allows attach-finance-document as one exact multipart POST with the 20 MiB cap, never as a GET, and no neighbour", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, isAllowedCatalogUploadPostPath, catalogCommandMaxBytes, CASE_DOCUMENT_UPLOAD_MAX_BYTES } =
      await import("./allowlist");
    const path = "/v2/commands/attach-finance-document";
    expect(isAllowedPostPath(path)).toBe(true);
    expect(isAllowedCatalogUploadPostPath(path)).toBe(true);
    expect(isAllowedUpstreamPath(path)).toBe(false);
    expect(catalogCommandMaxBytes(path)).toBe(CASE_DOCUMENT_UPLOAD_MAX_BYTES);
    for (const bad of [`${path}/`, `${path}/extra`, "/v2/commands/attach-finance-documents", "/v2/commands/attach-finance"]) {
      expect(isAllowedPostPath(bad), bad).toBe(false);
    }
  });
});

describe("«Gastos» SII purchases upload allowlist", () => {
  it("allows the CSV upload as one exact POST path with the 2 MiB cap, never as a GET", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, isAllowedCatalogUploadPostPath, catalogCommandMaxBytes,
      SII_SALES_UPLOAD_MAX_BYTES } = await import("./allowlist");
    const path = "/v2/commands/import-sii-purchases";
    expect(isAllowedPostPath(path)).toBe(true);
    expect(isAllowedCatalogUploadPostPath(path)).toBe(true);
    expect(isAllowedUpstreamPath(path)).toBe(false);
    expect(isAllowedPostPath(`${path}/x`)).toBe(false);
    expect(isAllowedPostPath(`${path}s`)).toBe(false);
    expect(catalogCommandMaxBytes(path)).toBe(SII_SALES_UPLOAD_MAX_BYTES);
  });
});

describe("«Pendientes» (todos) allowlist", () => {
  it("allows GET of the list only and the six commands only as exact POST paths", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/todos")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/workspace/todos?done_days=14")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/todos")).toBe(false);
    for (const path of ["/v2/workspace/todos/1", "/v2/workspace/todos/", "/v2/workspace/todosx"]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
    for (const verb of ["create", "update", "move", "complete", "reopen", "delete"]) {
      const path = `/v2/commands/${verb}-todo`;
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedPostPath(`${path}/x`), `${path}/x`).toBe(false);
      expect(isAllowedPostPath(`${path}s`), `${path}s`).toBe(false);
    }
    expect(isAllowedPostPath("/v2/commands/delete-todo/x")).toBe(false);
  });
});

describe("CRM authoring command POST allowlist", () => {
  const ALL_AUTHORING_PATHS = [
    "/v2/commands/create-person",
    "/v2/commands/update-person",
    "/v2/commands/archive-person",
    "/v2/commands/restore-person",
    "/v2/commands/merge-people",
    "/v2/commands/add-contact-point",
    "/v2/commands/update-contact-point",
    "/v2/commands/deactivate-contact-point",
    "/v2/commands/link-person-organization",
    "/v2/commands/unlink-person-organization",
    "/v2/commands/register-organization",
    "/v2/commands/update-organization",
    "/v2/commands/archive-organization",
    "/v2/commands/restore-organization",
    "/v2/commands/confirm-organization-record",
    "/v2/commands/add-organization-identifier",
    "/v2/commands/remove-organization-identifier",
    "/v2/commands/add-organization-domain",
    "/v2/commands/remove-organization-domain",
    "/v2/commands/restore-organization-domain",
    "/v2/commands/add-organization-classification",
    "/v2/commands/remove-organization-classification",
    "/v2/commands/link-organization-product-line",
    "/v2/commands/unlink-organization-product-line",
    "/v2/commands/confirm-supplier-candidate",
    "/v2/commands/reject-supplier-candidate",
    "/v2/commands/add-note",
    "/v2/commands/revise-note",
    "/v2/commands/archive-note",
    "/v2/commands/answer-person-guess",
    "/v2/commands/confirm-person-fact",
  ];

  it("isAllowedCrmAuthoringCommandPostPath allows all 31 exact paths", async () => {
    const { isAllowedCrmAuthoringCommandPostPath } = await import("./allowlist");
    for (const path of ALL_AUTHORING_PATHS) {
      expect(isAllowedCrmAuthoringCommandPostPath(path), path).toBe(true);
    }
    // Query string is stripped: path still matches
    expect(isAllowedCrmAuthoringCommandPostPath("/v2/commands/create-person?x=1")).toBe(true);
  });

  it("isAllowedPostPath admits all 31 authoring paths", async () => {
    const { isAllowedPostPath } = await import("./allowlist");
    for (const path of ALL_AUTHORING_PATHS) {
      expect(isAllowedPostPath(path), path).toBe(true);
    }
  });

  it("refuses neighbours: trailing slash, uppercase, -and-delete, delete-person, bare /v2/commands/", async () => {
    const { isAllowedCrmAuthoringCommandPostPath, isAllowedPostPath } = await import("./allowlist");
    for (const path of [
      "/v2/commands/create-person/",           // trailing slash
      "/v2/commands/Create-Person",            // uppercase
      "/v2/commands/create-person-and-delete", // -and-delete neighbour
      "/v2/commands/delete-person",            // delete variant
      "/v2/commands/",                         // bare prefix
      "/v2/commands/archive-person/extra",     // extra segment
      "/v2/commands/ADD-NOTE",                 // uppercase
      "/v2/commands/archive-note/",            // trailing slash
      "/v2/commands/register-organization-and-send",
      "/v2/commands/confirm-supplier-candidate/approve",
    ]) {
      expect(isAllowedCrmAuthoringCommandPostPath(path), path).toBe(false);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("none of the 31 authoring command paths are GET-readable", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of ALL_AUTHORING_PATHS) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("CRM part A: confirm an institution, suggested people", () => {
  it("confirm-organization-record is an exact authoring POST; the evidence-bound confirm-organization stays refused", async () => {
    const { isAllowedCrmAuthoringCommandPostPath, isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedCrmAuthoringCommandPostPath("/v2/commands/confirm-organization-record")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/commands/confirm-organization-record")).toBe(false);
    for (const path of [
      "/v2/commands/confirm-organization",
      "/v2/commands/confirm-organization-record/",
      "/v2/commands/confirm-organization-records",
      "/v2/commands/Confirm-Organization-Record",
      "/v2/commands/confirm-organization-record/extra",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("forwards GET of one case's notes by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    expect(isAllowedUpstreamPath(`/v2/workspace/opportunities/${uuid}/notes`)).toBe(true);
    expect(isAllowedPostPath(`/v2/workspace/opportunities/${uuid}/notes`)).toBe(false);
    for (const p of [
      `/v2/workspace/opportunities/${uuid}`,
      `/v2/workspace/opportunities/${uuid}/notes/`,
      `/v2/workspace/opportunities/${uuid}/notes/x`,
      `/v2/workspace/opportunities/${uuid}/events`,
      `/v2/workspace/opportunities/${uuid.toUpperCase()}/notes`,
      "/v2/workspace/opportunities/not-a-uuid/notes",
      "/v2/workspace/opportunities",
    ]) {
      expect(isAllowedUpstreamPath(p), p).toBe(false);
    }
  });

  it("forwards GET of one case's mail documents by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    expect(isAllowedUpstreamPath(`/v2/workspace/opportunities/${uuid}/mail-documents`)).toBe(true);
    expect(isAllowedPostPath(`/v2/workspace/opportunities/${uuid}/mail-documents`)).toBe(false);
    for (const p of [
      `/v2/workspace/opportunities/${uuid}/mail-documents/`,
      `/v2/workspace/opportunities/${uuid}/mail-documents/x`,
      `/v2/workspace/opportunities/${uuid}/mail`,
      `/v2/workspace/opportunities/${uuid.toUpperCase()}/mail-documents`,
      "/v2/workspace/opportunities/not-a-uuid/mail-documents",
    ]) {
      expect(isAllowedUpstreamPath(p), p).toBe(false);
    }
  });

  it("forwards GET of one case email by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    expect(isAllowedUpstreamPath(`/v2/workspace/opportunities/${uuid}/messages/18f0a1b2c3d4e5f6`)).toBe(true);
    expect(isAllowedPostPath(`/v2/workspace/opportunities/${uuid}/messages/18f0a1b2c3d4e5f6`)).toBe(false);
    for (const p of [
      `/v2/workspace/opportunities/${uuid}/messages/`,
      `/v2/workspace/opportunities/${uuid}/messages/18F0A1B2C3D4E5F6`,
      `/v2/workspace/opportunities/${uuid}/messages/18f0a1b2c3d4e5f6/`,
      `/v2/workspace/opportunities/${uuid}/messages/..%2F..%2Fx`,
      `/v2/workspace/opportunities/${uuid}/messages/a.b.c.d.e.f`,
      "/v2/workspace/opportunities/not-a-uuid/messages/18f0a1b2c3d4e5f6",
    ]) {
      expect(isAllowedUpstreamPath(p)).toBe(false);
    }
  });

  it("forwards GET of one case's email cadenas by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    expect(isAllowedUpstreamPath(`/v2/workspace/opportunities/${uuid}/threads`)).toBe(true);
    expect(isAllowedPostPath(`/v2/workspace/opportunities/${uuid}/threads`)).toBe(false);
    for (const p of [
      `/v2/workspace/opportunities/${uuid}/threads/`,
      `/v2/workspace/opportunities/${uuid}/threads/x`,
      `/v2/workspace/opportunities/${uuid.toUpperCase()}/threads`,
      "/v2/workspace/opportunities/not-a-uuid/threads",
    ]) {
      expect(isAllowedUpstreamPath(p), p).toBe(false);
    }
  });

  it("allows GET of the case memory by exact UUID and /memory tail, never a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    const path = `/v2/workspace/cases/${uuid}/memory`;
    expect(isAllowedUpstreamPath(path)).toBe(true);
    expect(isAllowedPostPath(path)).toBe(false);
    for (const bad of [
      `/v2/workspace/cases/${uuid}/memory/`,
      `/v2/workspace/cases/${uuid}/memory/x`,
      `/v2/workspace/cases/${uuid.toUpperCase()}/memory`,
      "/v2/workspace/cases/not-a-uuid/memory",
      // Old /opportunities/ prefix must not match
      `/v2/workspace/opportunities/${uuid}/memory`,
    ]) {
      expect(isAllowedUpstreamPath(bad), bad).toBe(false);
    }
  });

  it("forwards GET of the quote reader's refusals by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/quote-readings")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/quote-readings")).toBe(false);
    for (const p of ["/v2/workspace/quote-readings/", "/v2/workspace/quote-readings/x", "/v2/workspace/quote-reading"]) {
      expect(isAllowedUpstreamPath(p), p).toBe(false);
    }
  });

  it("allows only the UUID-scoped cross-thread quote-candidate read", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    const path = `/v2/workspace/opportunities/${uuid}/quote-candidates`;
    expect(isAllowedUpstreamPath(path)).toBe(true);
    expect(isAllowedPostPath(path)).toBe(false);
    for (const refused of [
      path + "/", path + "/x",
      `/v2/workspace/opportunities/${uuid.toUpperCase()}/quote-candidates`,
      "/v2/workspace/opportunities/not-a-uuid/quote-candidates",
    ]) expect(isAllowedUpstreamPath(refused)).toBe(false);
  });

  it("permits only an exact case UUID for read-only PO suggestions", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-41ea-82e3-05f5fae40837";
    const path = `/v2/workspace/opportunities/${uuid}/purchase-order-candidates`;
    expect(isAllowedUpstreamPath(path)).toBe(true);
    expect(isAllowedPostPath(path)).toBe(false);
    for (const invalid of [path + "/", path + "/x",
      "/v2/workspace/opportunities/not-a-uuid/purchase-order-candidates",
      `/v2/workspace/opportunities/${uuid.toUpperCase()}/purchase-order-candidates`]) {
      expect(isAllowedUpstreamPath(invalid)).toBe(false);
    }
  });

  it("forwards GET /v2/workspace/person-suggestions by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/person-suggestions")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/workspace/person-suggestions?x=1")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/person-suggestions")).toBe(false);
    for (const path of [
      "/v2/workspace/person-suggestions/",
      "/v2/workspace/person-suggestions/extra",
      "/v2/workspace/person-suggestion",
      "/v2/workspace/Person-Suggestions",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("CRM authoring GET reads allowlist", () => {
  const uuid = "96301691-af05-51ea-82e3-05f5fae40837";

  it("forwards the three exact authoring reads, GET only", async () => {
    const { isAllowedUpstreamPath, isAllowedPostPath } = await import("./allowlist");
    const allowed = [
      `/v2/workspace/people/${uuid}`,
      "/v2/workspace/people/merge-preview",
      `/v2/workspace/organizations/${uuid}/authoring`,
    ];
    for (const path of allowed) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(`${path}?x=1`), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("refuses the bare people list and per-person notes (not yet a browser surface)", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/people")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/workspace/people/")).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/workspace/people/${uuid}/notes`)).toBe(false);
  });

  it("refuses neighbours: uppercase uuid, trailing slash, extra segment, wrong shape", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of [
      `/v2/workspace/people/${uuid.toUpperCase()}`,
      `/v2/workspace/people/${uuid}/`,
      `/v2/workspace/people/${uuid}/extra`,
      "/v2/workspace/people/not-a-uuid",
      "/v2/workspace/people/merge-preview/",
      "/v2/workspace/people/merge-preview/extra",
      `/v2/workspace/organizations/${uuid}/authoring/`,
      `/v2/workspace/organizations/${uuid}/authoring/extra`,
      `/v2/workspace/organizations/${uuid.toUpperCase()}/authoring`,
      `/v2/workspace/organizations/${uuid}`,
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("V1 surfaces are refused on the browser boundary", () => {
  const V1_GET_PATHS = [
    "/operator/status",
    "/operator/automation-status",
    "/operator/procurement/status",
    "/operator/procurement/institutions",
    "/operator/procurement/institutions/test-institution-id",
    "/operator/procurement/queues/current_opportunity",
    "/operator/procurement/tenders/745712-14-LE26",
    "/operator/procurement/tenders/745712-14-LE26/attachment-navigation",
    "/cases/warm",
    "/opportunities/commercial",
    "/opportunities/commercial/o_" + "a".repeat(32),
    "/operations/work-queue",
    "/operations/sales-opportunities",
    "/operations/sales-opportunities/sales_" + "a".repeat(32),
    "/operations/sales-opportunities/sales_" + "a".repeat(32) + "/activities",
    "/operations/sales-opportunities/sales_" + "a".repeat(32) + "/tasks",
    "/operations/sales-opportunities/sales_" + "a".repeat(32) + "/quotes",
    "/operations/customer-quotes",
    "/operations/customer-quotes/quote_" + "a".repeat(32),
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/events",
    "/operations/customer-quotes/drive-pending",
    "/operations/customer-quotes/drive-pending/resolve",
    "/operations/opportunities/o_" + "a".repeat(32) + "/state",
    "/operations/opportunities/o_" + "a".repeat(32) + "/activities",
    "/operations/opportunities/o_" + "a".repeat(32) + "/tasks",
  ];
  const V1_POST_PATHS = [
    "/operator/procurement/tenders/745712-14-LE26/annex-bundle/preview",
    "/operator/procurement/tenders/745712-14-LE26/annex-bundle/import",
    "/operations/opportunities/o_" + "a".repeat(32) + "/state",
    "/operations/sales-opportunities/promote",
    "/operations/sales-opportunities/manual",
    "/operations/sales-opportunities/sales_" + "a".repeat(32) + "/stage",
    "/operations/sales-opportunities/sales_" + "a".repeat(32) + "/quotes",
    "/operations/sales-opportunities/sales_" + "a".repeat(32) + "/quotes/adopt-drive-folder",
    "/operations/activities",
    "/operations/tasks",
    "/operations/tasks/task_" + "a".repeat(32) + "/complete",
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/drive-workspace",
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/submit-for-review",
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/approve",
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/confirm-send",
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/close",
    "/operations/tasks/task_" + "a".repeat(32) + "/cancel",
    "/operations/customer-quotes/quote_" + "a".repeat(32) + "/request-adjustments",
  ];

  it.each(V1_GET_PATHS)("refuses GET %s", (path) => {
    expect(isAllowedUpstreamPath(path)).toBe(false);
  });

  it.each(V1_POST_PATHS)("refuses POST %s", (path) => {
    expect(isAllowedPostPath(path)).toBe(false);
  });

  it("still allows exactly /health, the auth routes and the named v2 reads", () => {
    for (const path of ["/health", "/auth/session", "/auth/profiles", "/auth/google/login", "/auth/google/callback", "/v2/workspace/overview", "/v2/workspace/pipeline", "/v2/cases"]) {
      expect(isAllowedUpstreamPath(path)).toBe(true);
    }
  });
});

describe("mail triage review", () => {
  it("allows the queue as an exact GET and the verdict as an exact POST, and nothing near them", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, marketingCommandMaxBytes } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/triage-readings")).toBe(true);
    // Forwarded requests (spec 2026-10-14): the read for Hoy, GET-only.
    expect(isAllowedUpstreamPath("/v2/workspace/forwarded-requests")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/forwarded-requests")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/workspace/forwarded-requests/x")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/workspace/triage-readings?status=reviewed&limit=50")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/triage-readings")).toBe(false);
    expect(isAllowedPostPath("/v2/commands/review-triage")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/commands/review-triage")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/review-triage")).toBe(131_072);
    for (const path of ["/v2/workspace/triage-readings/", "/v2/workspace/triage-readings/x", "/v2/workspace/triage",
                        "/v2/commands/review-triage/", "/v2/commands/review-triage-all", "/v2/commands/REVIEW-TRIAGE"]) {
      expect(isAllowedPostPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("Hoy: what the system did by itself, and «Quitar» (2026-10-14)", () => {
  it("allows the list as an exact GET and the removal as an exact POST, and nothing near them", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, marketingCommandMaxBytes } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/automatic-actions")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/automatic-actions")).toBe(false);
    expect(isAllowedPostPath("/v2/commands/remove-automatic-action")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/commands/remove-automatic-action")).toBe(false);
    expect(marketingCommandMaxBytes("/v2/commands/remove-automatic-action")).toBe(131_072);
    for (const path of ["/v2/workspace/automatic-actions/x", "/v2/commands/remove-automatic-action/",
                        "/v2/commands/remove-automatic-actions"]) {
      expect(isAllowedPostPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("email → cases rules (admin only upstream)", () => {
  it("allows the dry run as an exact GET and the two commands as exact POSTs", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, marketingCommandMaxBytes } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/mail-rules/preview")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/mail-rules/preview")).toBe(false);
    for (const path of ["/v2/commands/apply-mail-rules", "/v2/commands/undo-mail-rule-action", "/v2/commands/set-auto-mail-rules"]) {
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(marketingCommandMaxBytes(path)).toBe(131_072);
    }
  });

  it("refuses every neighbour of the three paths", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of [
      "/v2/workspace/mail-rules",
      "/v2/workspace/mail-rules/",
      "/v2/workspace/mail-rules/preview/",
      "/v2/workspace/mail-rules/apply",
      "/v2/commands/apply-mail-rules/",
      "/v2/commands/apply-mail-rules-all",
      "/v2/commands/undo-mail-rule-action/x",
      "/v2/commands/set-auto-mail-rules/",
      "/v2/commands/set-auto-mail-rules-all",
      "/v2/commands/auto-mail-rules",
      "/v2/commands/APPLY-MAIL-RULES",
      // The case commands the rules call stay unreachable from the browser, except the ones the
      // case drawer and «Correos sin caso» use (CASE_COMMAND_POST_PATHS), which have their own list.
      "/v2/commands/record-case-interest",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("Catalog 1a", () => {
  const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
  const GET_PATHS = [
    "/v2/catalog/products",
    `/v2/catalog/products/${uuid}`,
    "/v2/catalog/suppliers",
    `/v2/catalog/suppliers/${uuid}/terms`,
    "/v2/catalog/parameters",
    "/v2/catalog/fx",
    "/v2/catalog/price-history",
    `/v2/catalog/images/${uuid}/url`,
    "/v2/catalog/index",
    "/v2/catalog/images/urls",
  ];
  const JSON_COMMANDS = [
    "create-product",
    "update-product",
    "confirm-product-content",
    "record-supplier-cost",
    "set-supplier-terms",
    "set-cost-parameter",
    "record-fx-rate",
    "update-product-image",
    "review-document-line",
  ].map((name) => `/v2/commands/${name}`);
  const UPLOAD = "/v2/commands/add-product-image";

  it("allows each catalog GET, with a query string, and never as a POST", () => {
    for (const path of GET_PATHS) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(`${path}?model_key=x&limit=5`), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("refuses the Catálogo v2 reads' neighbours", () => {
    for (const path of ["/v2/catalog/index/x", "/v2/catalog/index/", "/v2/catalog/images/urls/x", "/v2/catalog/images"]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("refuses catalog GET neighbours: uppercase uuid, trailing slash, extra segment, wrong shape", () => {
    for (const path of [
      `/v2/catalog/products/${uuid.toUpperCase()}`,
      `/v2/catalog/products/${uuid}/`,
      `/v2/catalog/products/${uuid}/extra`,
      "/v2/catalog/products/",
      "/v2/catalog/products/not-a-uuid",
      "/v2/catalog",
      "/v2/catalog/",
      "/v2/catalog/fx/",
      "/v2/catalog/fx/extra",
      "/v2/catalog/parameters/extra",
      "/v2/catalog/price-history/extra",
      `/v2/catalog/suppliers/${uuid}`,
      "/v2/catalog/suppliers/",
      `/v2/catalog/suppliers/${uuid}/terms/`,
      `/v2/catalog/suppliers/${uuid.toUpperCase()}/terms`,
      `/v2/catalog/images/${uuid}`,
      `/v2/catalog/images/${uuid}/url/`,
      `/v2/catalog/images/${uuid.toUpperCase()}/url`,
      `/v2/catalog/images/${uuid}/bytes`,
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("allows the nine JSON commands and the upload as exact POST paths, never as GET", () => {
    for (const path of [...JSON_COMMANDS, UPLOAD]) {
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedPostPath(`${path}?x=1`), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("refuses command neighbours", () => {
    for (const path of [
      "/v2/commands/create-product/",
      "/v2/commands/Create-Product",
      "/v2/commands/create-product/extra",
      "/v2/commands/create-products",
      "/v2/commands/add-product-image/",
      "/v2/commands/add-product-image/extra",
      "/v2/commands/Add-Product-Image",
      "/v2/commands/delete-product",
      "/v2/commands/delete-product-image",
      "/v2/catalog/products",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });
});

describe("Cotizador «Rentabilidad»", () => {
  const PATH = "/v2/quotes/economics";

  it("allows the report as an exact GET path, with its period, and never as a POST", () => {
    expect(isAllowedUpstreamPath(PATH)).toBe(true);
    expect(isAllowedUpstreamPath(`${PATH}?from=2026-01&to=2026-12`)).toBe(true);
    expect(isAllowedPostPath(PATH)).toBe(false);
  });

  it("refuses its neighbours", () => {
    for (const path of [`${PATH}/`, `${PATH}/extra`, "/v2/quotes/Economics", "/v2/quotes/economic", `${PATH}x`]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("«Usar gastos de la última cotización»", () => {
  const PATH = "/v2/quotes/product-expenses";

  it("allows the read as an exact GET path, with a product_id query string, and never as a POST", () => {
    const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
    expect(isAllowedUpstreamPath(PATH)).toBe(true);
    expect(isAllowedUpstreamPath(`${PATH}?product_id=${uuid}`)).toBe(true);
    expect(isAllowedPostPath(PATH)).toBe(false);
  });

  it("refuses its neighbours", () => {
    for (const path of [`${PATH}/`, `${PATH}/extra`, "/v2/quotes/product-Expenses", "/v2/quotes/product-expense"]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("Cotizador PR A", () => {
  const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
  const GET_PATHS = ["/v2/quotes/numbering", `/v2/quotes/${uuid}`, "/v2/quotes", "/v2/quotes/clients"];
  const JSON_COMMANDS = [
    "create-quote",
    "save-quote-draft",
    "approve-quote-revision",
    "void-quote-revision",
    "create-quote-revision",
  ].map((name) => `/v2/commands/${name}`);
  const PREVIEW = "/v2/quotes/preview";

  it("allows the quote reads, with a query string, and never as a POST", () => {
    for (const path of GET_PATHS) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(`${path}?x=1`), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("allows the preview as a POST only, never as a GET", () => {
    expect(isAllowedPostPath(PREVIEW)).toBe(true);
    expect(isAllowedPostPath(`${PREVIEW}?x=1`)).toBe(true);
    expect(isAllowedUpstreamPath(PREVIEW)).toBe(false);
    expect(isAllowedUpstreamPath(`${PREVIEW}?x=1`)).toBe(false);
  });

  it("allows the five JSON commands as exact POST paths, never as GET", () => {
    for (const path of JSON_COMMANDS) {
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedPostPath(`${path}?x=1`), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("refuses the quote reads' neighbours", () => {
    for (const path of [
      `/v2/quotes/${uuid.toUpperCase()}`,
      `/v2/quotes/${uuid}/`,
      `/v2/quotes/${uuid}/extra`,
      `/v2/quotes/${uuid}/revisions`,
      "/v2/quotes/not-a-uuid",
      "/v2/quotes/",
      "/v2/quotes//",
      "/v2/Quotes",
      "/v2/quotesx",
      "/v2/quotes/clients/",
      "/v2/quotes/clients/extra",
      `/v2/quotes/clients/${uuid}`,
      "/v2/quotes/Clients",
      "/v2/quotes/client",
      "/v2/quotes/numbering/",
      "/v2/quotes/numbering/extra",
      "/v2/quotes/Numbering",
      "/v2/quotes/preview/x",
      "/v2/quotes/preview/",
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });

  it("refuses the preview's and the commands' neighbours as POST", () => {
    for (const path of [
      "/v2/quotes/preview/",
      "/v2/quotes/preview/x",
      "/v2/quotes/Preview",
      "/v2/quotes/numbering",
      `/v2/quotes/${uuid}`,
      "/v2/quotes",
      "/v2/commands/create-quote/",
      "/v2/commands/Create-Quote",
      "/v2/commands/create-quote/extra",
      "/v2/commands/create-quotes",
      "/v2/commands/save-quote-draft/",
      "/v2/commands/issue-quote-revision",
      "/v2/commands/delete-quote",
    ]) {
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });
});

describe("tender preparation file links", () => {
  it("allows GET of one output file's url, exactly, never a POST or a neighbour", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    const uuid = "96301691-af05-51ea-82e3-05f5fae40837";
    const ok = `/v2/tenders/${uuid}/preparations/${uuid}/files/paquete/url`;
    expect(isAllowedUpstreamPath(ok)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/tenders/${uuid}/preparations/${uuid}/files/formulario_5-b/url`)).toBe(true);
    expect(isAllowedPostPath(ok)).toBe(false);
    for (const path of [
      `/v2/tenders/${uuid}/preparations/${uuid}/files/Paquete/url`,
      `/v2/tenders/${uuid}/preparations/${uuid}/files/${"a".repeat(65)}/url`,
      `/v2/tenders/${uuid}/preparations/${uuid}/files/a.b/url`,
      `/v2/tenders/${uuid}/preparations/${uuid}/files/paquete`,
      `/v2/tenders/${uuid}/preparations/${uuid}/files/paquete/url/`,
      `/v2/tenders/${uuid}/preparations/${uuid}/files/../url`,
      `/v2/tenders/${uuid}/preparations/not-a-uuid/files/paquete/url`,
      `/v2/tenders/${uuid}/preparations/${uuid}`,
    ]) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
    }
  });
});

describe("«Prospectos» (spec 2026-10-23)", () => {
  const ID = "3f2a1b4c-5d6e-4f70-8a91-b2c3d4e5f607";

  it("reads the list, one finding and its logo — GET only, exact shapes", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/prospect-findings")).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/prospect-findings/${ID}`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/prospect-findings/${ID}/logo`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/prospect-findings/${ID}/email-preview`)).toBe(true);
    expect(isAllowedUpstreamPath("/v2/prospect-findings/search-status")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/prospect-findings/not-a-uuid/logo")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/prospect-findings/not-a-uuid/email-preview")).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/prospect-findings/${ID}/logo/x`)).toBe(false);
    expect(isAllowedUpstreamPath(`/v2/prospect-findings/${ID}/`)).toBe(false);
    expect(isAllowedUpstreamPath("/v2/prospect-findings/")).toBe(false);
  });

  it("posts the commands with the tender guard and body limit, never as a read", async () => {
    const { isAllowedPostPath, isAllowedTenderCommandPostPath, isAllowedUpstreamPath, marketingCommandMaxBytes } =
      await import("./allowlist");
    for (const path of ["/v2/commands/review-prospect", "/v2/commands/contact-prospect",
      "/v2/commands/edit-prospect", "/v2/commands/request-prospect-search",
      "/v2/commands/prepare-prospect-email", "/v2/prospect-findings/log-call"]) {
      expect(isAllowedTenderCommandPostPath(path)).toBe(true);
      expect(isAllowedPostPath(path)).toBe(true);
      expect(isAllowedUpstreamPath(path)).toBe(false);
      expect(marketingCommandMaxBytes(path)).toBe(16_384);
      expect(isAllowedPostPath(`${path}/`)).toBe(false);
    }
    expect(isAllowedPostPath("/v2/prospect-findings")).toBe(false);
    expect(isAllowedPostPath("/v2/prospect-findings/log-call/x")).toBe(false);
  });

  it("reads «Llamadas», «Buscar teléfono» and «Embudo» — GET only, exact paths", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of ["/v2/prospect-calls/queue", "/v2/prospect-calls/no-phone", "/v2/prospect-calls/funnel"]) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(`${path}/`), path).toBe(false);
      expect(isAllowedUpstreamPath(`${path}/x`), path).toBe(false);
    }
    expect(isAllowedUpstreamPath("/v2/prospect-calls")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/prospect-calls/")).toBe(false);
  });

  it("forwards GET of «¿Ya lo tenemos?» by its exact path, never as a POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath("/v2/workspace/lookup")).toBe(true);
    expect(isAllowedPostPath("/v2/workspace/lookup")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/workspace/lookup/")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/workspace/lookup/x")).toBe(false);
  });
});


describe("People first: weak guesses and «Confirmar» (Task 7)", () => {
  const uuid = "96301691-af05-51ea-82e3-05f5fae40837";

  it("the person payload and the case emails that carry the guesses are already GET-readable", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedUpstreamPath(`/v2/workspace/people/${uuid}`)).toBe(true);
    expect(isAllowedUpstreamPath(`/v2/workspace/opportunities/${uuid}/threads`)).toBe(true);
  });

  it("answer-person-guess and confirm-person-fact are exact authoring POSTs, never GET", async () => {
    const { isAllowedCrmAuthoringCommandPostPath, isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of ["/v2/commands/answer-person-guess", "/v2/commands/confirm-person-fact"]) {
      expect(isAllowedCrmAuthoringCommandPostPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(true);
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      for (const near of [`${path}/`, `${path}s`, `${path}/x`, path.toUpperCase()]) {
        expect(isAllowedPostPath(near), near).toBe(false);
        expect(isAllowedUpstreamPath(near), near).toBe(false);
      }
    }
  });
});

describe("«Publicar web» (T7.3): publish a model sheet", () => {
  const PUBLISH = "/v2/web/publish-model-sheet";

  it("allows the exact path as a POST, never as a GET", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, isAllowedWebPublishPostPath } = await import("./allowlist");
    expect(isAllowedWebPublishPostPath(PUBLISH)).toBe(true);
    expect(isAllowedPostPath(PUBLISH)).toBe(true);
    expect(isAllowedUpstreamPath(PUBLISH)).toBe(false);
  });

  it("refuses its near misses as POST and as GET", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath, isAllowedWebPublishPostPath } = await import("./allowlist");
    for (const near of [
      "/v2/web/publish-model-sheets",
      "/v2/web/publish-model-sheet/x",
      "/v2/web/publish-model-sheet/",
      "/v2/web/PUBLISH-model-sheet",
      "/v2/web/publish-model-sheet-x",
      "/v2/commands/publish-model-sheet",
    ]) {
      expect(isAllowedWebPublishPostPath(near), near).toBe(false);
      expect(isAllowedPostPath(near), near).toBe(false);
      expect(isAllowedUpstreamPath(near), near).toBe(false);
    }
  });

  it("caps the body at 32 KiB, which is more than four times the largest model sheet", async () => {
    const { WEB_PUBLISH_MAX_BYTES, webPublishBodyWithinLimit } = await import("./allowlist");
    expect(WEB_PUBLISH_MAX_BYTES).toBe(32_768);
    expect(webPublishBodyWithinLimit(3_780 * 4)).toBe(true);
    expect(webPublishBodyWithinLimit(WEB_PUBLISH_MAX_BYTES)).toBe(true);
    expect(webPublishBodyWithinLimit(WEB_PUBLISH_MAX_BYTES + 1)).toBe(false);
    expect(webPublishBodyWithinLimit(Number.NaN)).toBe(false);
  });
});

describe("Publicar web (T7.3b): the editor's model-sheet and publish-status reads", () => {
  const ID = "hielscher-up100h";
  const READS = (id: string) => [`/v2/web/model-sheet/${id}`, `/v2/web/publish-status/${id}`];

  it("allows both reads as exact GET paths, never as POST", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    for (const path of READS(ID)) {
      expect(isAllowedUpstreamPath(path), path).toBe(true);
      expect(isAllowedPostPath(path), path).toBe(false);
    }
  });

  it("allows an id at the 1 and 60 character limits, with the id charset only", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    for (const id of ["a", "a".repeat(60), "ortoalresa-digicen-22-r", "0-9-a"]) {
      for (const path of READS(id)) expect(isAllowedUpstreamPath(path), path).toBe(true);
    }
  });

  it("refuses an empty id, uppercase, 61 characters, extra segments and a trailing slash", async () => {
    const { isAllowedUpstreamPath } = await import("./allowlist");
    const bad = [
      "/v2/web/model-sheet/",
      "/v2/web/publish-status/",
      "/v2/web/model-sheet/Hielscher-up100h",
      "/v2/web/publish-status/HIELSCHER",
      `/v2/web/model-sheet/${"a".repeat(61)}`,
      `/v2/web/publish-status/${"a".repeat(61)}`,
      "/v2/web/model-sheet/x/y",
      "/v2/web/publish-status/x/y",
      "/v2/web/model-sheet/x/",
      "/v2/web/model-sheet/x_y",
      "/v2/web/model-sheet/x.y",
      "/v2/web/model-sheet/%2e%2e",
      "/v2/web/model-sheets/x",
      "/v2/web/model-sheet",
    ];
    for (const path of bad) {
      expect(isAllowedUpstreamPath(path), path).toBe(false);
      expect(isAllowedUpstreamPath(`${path}?x=1`), `${path}?x=1`).toBe(false);
    }
  });

  it("refuses POST on either read", async () => {
    const { isAllowedPostPath } = await import("./allowlist");
    for (const path of READS(ID)) expect(isAllowedPostPath(path), path).toBe(false);
  });

  it("keeps the publish POST allowed and its own path GET-refused", async () => {
    const { isAllowedPostPath, isAllowedUpstreamPath } = await import("./allowlist");
    expect(isAllowedPostPath("/v2/web/publish-model-sheet")).toBe(true);
    expect(isAllowedUpstreamPath("/v2/web/publish-model-sheet")).toBe(false);
  });
});
