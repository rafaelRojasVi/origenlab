import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OperatorApiError } from "../api/operatorClient";
import { splitAddress } from "./address";
import { crmHash, isShellHash, legacyCrmTarget, parseCrmHash } from "./crmRoute";
import type { OpportunityCardData, PipelineResponse, WorkspaceOverview } from "./crmTypes";
import { PipelinePage } from "./pages/PipelinePage";
import { PeoplePage } from "./pages/PeoplePage";
import { AuthSessionContext } from "../context/AuthSessionContext";
import { byLatestActivity, matchesQuery } from "./stage";
import { classifyError } from "./useResource";
import { DashboardApp } from "../pages/DashboardApp";
import { SIGNED_IN_SESSION_BODY, stubSignedInAuthSession } from "../test/mockAuthSession";
import { AUTH_SESSION_PATH } from "../api/authClient";

// Every value below is invented; the repository is public.
const SHA = "a".repeat(64);

function card(over: Partial<OpportunityCardData> = {}): OpportunityCardData {
  return {
    opportunity_id: "11111111-1111-4111-8111-111111111111",
    title: "Cotización 00001-26 — Institución Ejemplo",
    stage: "quoting",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    closed_at: null,
    close_reason: null,
    organization: { organization_id: "org-1", name: "Institución Ejemplo", confirmation: "confirmed" },
    other_organizations: [],
    contact: { source: "gmail_recipient", name: null, address: "Persona Ejemplo <persona@ejemplo.invalid>", others: 0 },
    quotes: [
      {
        quote_id: "q1",
        quote_number: "00001-26",
        number_origin: "printed_historical",
        revisions: [
          {
            revision_id: "r1",
            revision_no: 1,
            status: "sent",
            origin: "historical_import",
            sent_at: "2026-03-10T12:00:00Z",
            superseded_by_revision_no: null,
            is_active: true,
            document: { sha256: SHA, filename: "CN00001-Ejemplo.pdf" },
            gmail: { source_record_id: "s1", message_id: "gm1", thread_id: "th1", url: "https://mail.google.com/mail/u/0/#all/gm1", subject: "Cotización" },
            drive: {
              source: "archive_ledger",
              ledger: "run-1",
              document_sha256: SHA,
              file_id: "f1",
              file_url: "https://drive.google.com/file/d/f1/view",
              folder_id: "d1",
              folder_url: "https://drive.google.com/drive/folders/d1",
              case_key: "c1",
              quote_number: "00001-26",
              revision: 1,
              original_filename: "CN00001-Ejemplo.pdf",
              archive_status: "archived_verified",
            },
            quote_number: "00001-26",
          },
        ],
      },
    ],
    quote_numbers: ["00001-26"],
    revision_count: 1,
    latest_revision: null,
    drive_folder: { source: "archive_ledger", folder_id: "d1", url: "https://drive.google.com/drive/folders/d1" },
    attention: [{ code: "no_crm_contact", label: "Sin persona de contacto en el CRM", blocking: false }],
    status: "ok",
    next_action: { text: "Hacer seguimiento de 00001-26", source: "suggested", due_at: null },
    ...over,
  };
}

function withLatest(c: OpportunityCardData): OpportunityCardData {
  return { ...c, latest_revision: c.quotes[0]?.revisions[0] ?? null };
}

function respond(routes: Record<string, unknown>) {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, method: init?.method ?? "GET" });
      const path = new URL(url, "http://localhost").pathname;
      const hit = Object.entries(routes).find(([p]) => path === p);
      if (!hit) return Promise.resolve(new Response("{}", { status: 404 }));
      const [, body] = hit;
      if (body instanceof Response) return Promise.resolve(body);
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("crm routing", () => {
  it("recognises the five areas and parses section and uuid", () => {
    expect(isShellHash("#/hoy")).toBe(true);
    expect(isShellHash("#/ajustes/operaciones/drive")).toBe(true);
    expect(isShellHash("#/hoyx")).toBe(false);
    expect(isShellHash("#/cotizaciones")).toBe(false);
    expect(parseCrmHash("#/hoy")).toEqual({ section: "resumen", id: null });
    expect(parseCrmHash("#/ventas/nope")).toEqual({ section: "resumen", id: null });
    // A page's own query (the catalog keeps its supplier and search there) never changes the route.
    expect(parseCrmHash("#/catalogo?s=x&q=y")).toEqual({ section: "catalogo", id: null });
    expect(parseCrmHash("#/catalogo/6bafddfa-0000-4000-8000-0000000000c1?q=y")).toEqual({
      section: "catalogo", id: "6bafddfa-0000-4000-8000-0000000000c1" });
    // Old links keep working: Revisión is Historial; suppliers and the Drive archive live in Datos.
    expect(legacyCrmTarget("#/crm/revision")).toBe("#/ajustes/historial");
    expect(legacyCrmTarget("#/crm/proveedores")).toBe("#/ajustes/operaciones/proveedores");
    expect(parseCrmHash(legacyCrmTarget("#/crm/drive")!)).toEqual({ section: "datos", id: null, tab: "drive" });
    // A «Datos» tab has its own address, so a link can open it directly.
    expect(parseCrmHash("#/ajustes/operaciones/proveedores")).toEqual({ section: "datos", id: null, tab: "proveedores" });
    expect(crmHash("datos", null, "drive")).toBe("#/ajustes/operaciones/drive");
    const id = "11111111-1111-4111-8111-111111111111";
    expect(parseCrmHash(`#/ventas/pipeline/${id}`)).toEqual({ section: "oportunidades", id });
    // A non-uuid id is dropped, never interpolated into a request.
    expect(parseCrmHash("#/ventas/pipeline/../../v2/commands")).toEqual({ section: "oportunidades", id: null });
    // «Licitaciones» also opens a Mercado Público notice: `mp-<uuid>`, there and nowhere else.
    expect(parseCrmHash(`#/ventas/licitaciones/mp-${id}`)).toEqual({ section: "licitaciones", id: `mp-${id}` });
    expect(parseCrmHash(`#/ventas/pipeline/mp-${id}`)).toEqual({ section: "oportunidades", id: null });
    expect(parseCrmHash("#/ventas/licitaciones/mp-1234567-12-LE26")).toEqual({ section: "licitaciones", id: null });
    expect(crmHash("drive")).toBe("#/ajustes/operaciones/drive");
  });
});

describe("error classification", () => {
  it("keeps permission, unavailable and error apart", () => {
    expect(classifyError(new OperatorApiError("no operator credential", 401)).kind).toBe("permission");
    expect(classifyError(new OperatorApiError("forbidden", 403)).kind).toBe("permission");
    expect(classifyError(new OperatorApiError('{"error":"path_not_allowed"}', 403)).kind).toBe("unavailable");
    expect(classifyError(new OperatorApiError("Not Found", 404)).kind).toBe("unavailable");
    expect(classifyError(new OperatorApiError("boom", 500)).kind).toBe("error");
    expect(classifyError(new Error("network")).kind).toBe("error");
  });
});

describe("helpers", () => {
  it("splits a display name from an address without inventing one", () => {
    expect(splitAddress("Persona Ejemplo <p@ejemplo.invalid>")).toEqual({ display: "Persona Ejemplo", email: "p@ejemplo.invalid" });
    expect(splitAddress("p@ejemplo.invalid")).toEqual({ display: null, email: "p@ejemplo.invalid" });
  });

  it("searches institution, quote number and contact", () => {
    const c = card();
    expect(matchesQuery(c, "00001")).toBe(true);
    expect(matchesQuery(c, "ejemplo.invalid")).toBe(true);
    expect(matchesQuery(c, "otra cosa")).toBe(false);
  });

  it("orders by the last touch, never by a record edit or a note: neither lifts a case", () => {
    const a = withLatest(card());
    const edited = card({ opportunity_id: "b", latest_revision: null, title: "B",
      updated_at: "2026-10-08T19:00:00Z" });
    expect([a, edited].sort(byLatestActivity)[0]).toBe(a);
    const noted = card({ opportunity_id: "c", latest_revision: null, title: "C",
      last_note: { created_at: "2026-10-08T19:00:00Z", body: "Llamé", author: null } });
    expect([a, noted].sort(byLatestActivity)[0]).toBe(a);
  });
});

describe("PipelinePage", () => {
  it("renders a card with quote, contact provenance, Drive and Gmail links, and opens the drawer", async () => {
    const pipeline: PipelineResponse = {
      items: [
        withLatest(card()),
        withLatest(
          card({
            opportunity_id: "22222222-2222-4222-8222-222222222222",
            organization: { organization_id: "org-2", name: "Otra Institución", confirmation: "machine_proposed" },
            status: "blocked",
            attention: [{ code: "canonical_undetermined", label: "Hay más de una revisión vigente", blocking: true }],
            next_action: { text: "Anular o reemplazar la revisión duplicada", source: "suggested", due_at: null },
          }),
        ),
      ],
      total: 2,
      drive_configured: true,
    };
    const calls = respond({ "/v2/workspace/pipeline": pipeline });
    render(<PipelinePage />);
    // The Tablero is the default view; a board card for the first case should appear.
    const firstCard = await screen.findByTestId("board-card-11111111-1111-4111-8111-111111111111");
    // The board card shows Drive and Gmail links for the latest revision.
    expect(within(firstCard).getByRole("link", { name: /PDF en Drive de/ })).toHaveAttribute("href", "https://drive.google.com/file/d/f1/view");
    expect(within(firstCard).getByRole("link", { name: /Correo de la cotización de/ })).toBeInTheDocument();

    // Open the second card (blocked, machine-proposed org) from the board.
    fireEvent.click(screen.getByTestId("board-card-22222222-2222-4222-8222-222222222222"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/¿Institución correcta\?/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/registro local/)).not.toBeInTheDocument();
    // PDF link in the Cotización tab.
    fireEvent.click(within(dialog).getByRole("tab", { name: "Cotización" }));
    expect(within(dialog).getByLabelText("Abrir PDF r1 en Drive")).toHaveAttribute("href", "https://drive.google.com/file/d/f1/view");
    // No signed-in session here: every case action stays disabled (CaseActions.test.tsx covers the rest).
    fireEvent.click(within(dialog).getByRole("tab", { name: "Resumen" }));
    const decide = within(dialog).getByTestId("case-inline-decide");
    expect(within(decide).getByTestId("case-inline-call")).toBeDisabled();
    expect(within(decide).getByTestId("case-inline-won")).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Sí, confirmar" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("opens the deep-linked opportunity's drawer", async () => {
    respond({ "/v2/workspace/pipeline": { items: [withLatest(card())], total: 1, drive_configured: true } });
    render(<PipelinePage initialOpportunityId="11111111-1111-4111-8111-111111111111" />);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("shows the permission state on 401, not an empty list", async () => {
    respond({ "/v2/workspace/pipeline": new Response("no operator credential", { status: 401 }) });
    render(<PipelinePage />);
    expect(await screen.findByText("Sin permiso para ver esta sección")).toBeInTheDocument();
  });

  it("shows the error state with a retry on 500", async () => {
    respond({ "/v2/workspace/pipeline": new Response("statement timeout", { status: 500 }) });
    render(<PipelinePage />);
    expect(await screen.findByText("No se pudo leer el CRM")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  });

  it("distinguishes an empty CRM", async () => {
    respond({ "/v2/workspace/pipeline": { items: [], total: 0, drive_configured: true } });
    render(<PipelinePage />);
    expect(await screen.findByText("Sin oportunidades en el CRM")).toBeInTheDocument();
  });
});

describe("PeoplePage", () => {
  it("says persons are not imported, and lists Gmail recipients as evidence, not people", async () => {
    const overview: Partial<WorkspaceOverview> = {
      entities: [{ key: "persons", count: 0, provenance: "not_imported", note: "…" }],
    };
    respond({
      "/v2/workspace/overview": overview,
      "/v2/workspace/pipeline": { items: [withLatest(card())], total: 1, drive_configured: true },
      "/v2/contacts": { items: [], total: 0, limit: 30, offset: 0 },
    });
    render(<PeoplePage navigate={() => undefined} />);
    expect(await screen.findByText("El CRM no tiene personas registradas")).toBeInTheDocument();
    expect(await screen.findByText("Destinatarios de cotizaciones")).toBeInTheDocument();
    expect(screen.getByText("persona@ejemplo.invalid")).toBeInTheDocument();
    expect(screen.queryByTestId("people-redaction-note")).toBeNull();
  });

  it("tells a viewer that the API masked the addresses, and renders the masked form as given", async () => {
    const overview: Partial<WorkspaceOverview> = {
      entities: [{ key: "persons", count: 0, provenance: "not_imported", note: "…" }],
    };
    respond({
      "/v2/workspace/overview": overview,
      "/v2/workspace/pipeline": {
        items: [withLatest(card({ contact: { source: "gmail_recipient", name: null, address: "Persona Ejemplo <***@ejemplo.invalid>", others: 0 } }))],
        total: 1,
        drive_configured: true,
      },
      "/v2/contacts": { items: [], total: 0, limit: 30, offset: 0 },
    });
    render(
      <AuthSessionContext.Provider
        value={{
          session: {
            kind: "signed_in",
            method: "google_session",
            operator: { operatorId: "op-1", email: "lectora@ejemplo.invalid", displayName: "Lectora", role: "viewer" },
          },
          signOut: async () => true,
        }}
      >
        <PeoplePage navigate={() => undefined} />
      </AuthSessionContext.Provider>,
    );
    expect(await screen.findByTestId("people-redaction-note")).toBeInTheDocument();
    expect(await screen.findByText("***@ejemplo.invalid")).toBeInTheDocument();
    expect(screen.queryByText("persona@ejemplo.invalid")).toBeNull();
  });

  it("offers a viewer a name search, not an address search the API would refuse", async () => {
    respond({
      "/v2/workspace/overview": { entities: [{ key: "persons", count: 0, provenance: "not_imported", note: "…" }] },
      "/v2/workspace/pipeline": { items: [], total: 0, drive_configured: true },
      "/v2/contacts": { items: [], total: 0, limit: 30, offset: 0 },
    });
    render(
      <AuthSessionContext.Provider
        value={{
          session: {
            kind: "signed_in",
            method: "google_session",
            operator: { operatorId: "op-1", email: "lectora@ejemplo.invalid", displayName: "Lectora", role: "viewer" },
          },
          signOut: async () => true,
        }}
      >
        <PeoplePage navigate={() => undefined} />
      </AuthSessionContext.Provider>,
    );
    const box = (await screen.findByLabelText("Buscar por nombre")) as HTMLInputElement;
    expect(box.placeholder).toBe("Nombre de persona o institución…");
    expect(screen.queryByLabelText("Buscar direcciones")).toBeNull();
    expect(screen.queryByPlaceholderText(/direcci/i)).toBeNull();
  });

  it("keeps the address search for sales, whose query does reach addresses", async () => {
    respond({
      "/v2/workspace/overview": { entities: [{ key: "persons", count: 0, provenance: "not_imported", note: "…" }] },
      "/v2/workspace/pipeline": { items: [], total: 0, drive_configured: true },
      "/v2/contacts": { items: [], total: 0, limit: 30, offset: 0 },
    });
    render(
      <AuthSessionContext.Provider
        value={{
          session: {
            kind: "signed_in",
            method: "google_session",
            operator: { operatorId: "op-2", email: "ventas@ejemplo.invalid", displayName: "Ventas", role: "sales" },
          },
          signOut: async () => true,
        }}
      >
        <PeoplePage navigate={() => undefined} />
      </AuthSessionContext.Provider>,
    );
    expect(await screen.findByLabelText("Buscar direcciones")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Dirección o dominio…")).toBeInTheDocument();
  });
});

describe("dashboard shell", () => {
  const CASE = "11111111-1111-4111-8111-111111111111";

  function signedInAt(hash: string, role: "admin" | "sales" | "viewer" = "admin") {
    window.location.hash = hash;
    respond({ "/v2/workspace/pipeline": { items: [withLatest(card())], total: 1, drive_configured: true } });
    stubSignedInAuthSession(role);
    render(<DashboardApp />);
  }

  afterEach(() => {
    window.location.hash = "";
  });

  const AREA_NAMES = ["Hoy", "Ventas", "Finanzas", "Catálogo", "Ajustes"];
  const sideNav = () => screen.findByRole("navigation", { name: "Secciones del panel" });

  it("renders five areas in order, each opening its first page", async () => {
    signedInAt(`#/ventas/pipeline`);
    const nav = await sideNav();
    const links = within(nav).getAllByRole("link");
    const areas = AREA_NAMES.map((name) => within(nav).getByRole("link", { name }));
    expect(areas.map((a) => links.indexOf(a))).toEqual([...areas.map((a) => links.indexOf(a))].sort((x, y) => x - y));
    expect(areas.map((a) => a.getAttribute("href"))).toEqual(["#/hoy", "#/ventas/pipeline", "#/finanzas/mi-plata", "#/catalogo", "#/ajustes/operaciones"]);
    expect(within(nav).getByRole("link", { name: "Ventas" })).toHaveAttribute("aria-current", "true");
    expect(within(nav).getByRole("link", { name: "Hoy" })).not.toHaveAttribute("aria-current");
  });

  it("Ventas shows its seven tabs and marks Pipeline current", async () => {
    signedInAt(`#/ventas/pipeline`);
    const tabs = within(await screen.findByRole("navigation", { name: "Pestañas de Ventas" }));
    const links = tabs.getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Pipeline", "Seguimiento", "Cotizaciones", "Clientes", "Llamadas", "Listas y campañas", "Licitaciones"]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#/ventas/pipeline", "#/ventas/seguimiento", "#/ventas/cotizaciones", "#/ventas/clientes", "#/ventas/llamadas", "#/ventas/listas", "#/ventas/licitaciones",
    ]);
    expect(links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent)).toEqual(["Pipeline"]);
    // The side nav lists the same tabs under the open area.
    const nav = within(await sideNav());
    expect(nav.getByRole("link", { name: "Pipeline" })).toHaveAttribute("aria-current", "page");
    expect(nav.queryByRole("link", { name: "Por cobrar" })).not.toBeInTheDocument();
    expect(document.title).toBe("Pipeline · OrigenLab");
  });

  it("viewer sees no Cotizaciones tab", async () => {
    signedInAt(`#/ventas/pipeline`, "viewer");
    const tabs = within(await screen.findByRole("navigation", { name: "Pestañas de Ventas" }));
    expect(tabs.getAllByRole("link").map((a) => a.textContent)).toEqual(["Pipeline", "Seguimiento", "Clientes", "Llamadas", "Listas y campañas", "Licitaciones"]);
    expect(within(await sideNav()).queryByRole("link", { name: "Cotizaciones" })).not.toBeInTheDocument();
  });

  it("sales sees no Catálogo web", async () => {
    signedInAt(`#/catalogo`, "sales");
    const tabs = within(await screen.findByRole("navigation", { name: "Pestañas de Catálogo" }));
    expect(tabs.getAllByRole("link").map((a) => a.textContent)).toEqual(["Productos"]);
    expect(within(await sideNav()).queryByRole("link", { name: "Catálogo web" })).not.toBeInTheDocument();
  });

  it("admin sees Catálogo web", async () => {
    signedInAt(`#/catalogo/web`);
    const tabs = within(await screen.findByRole("navigation", { name: "Pestañas de Catálogo" }));
    expect(tabs.getByRole("link", { name: "Catálogo web" })).toHaveAttribute("aria-current", "page");
  });

  it("sales finds Operaciones and Historial under Ajustes", async () => {
    signedInAt(`#/ajustes/historial`, "sales");
    const tabs = within(await screen.findByRole("navigation", { name: "Pestañas de Ajustes" }));
    expect(tabs.getAllByRole("link").map((a) => a.textContent)).toEqual(["Operaciones", "Historial"]);
    expect(tabs.getByRole("link", { name: "Historial" })).toHaveAttribute("aria-current", "page");
  });

  it("Clientes shows Organizaciones · Personas", async () => {
    signedInAt(`#/ventas/clientes/personas`);
    const tabs = within(await screen.findByRole("navigation", { name: "Pestañas de Ventas" }));
    expect(tabs.getByRole("link", { name: "Clientes" })).toHaveAttribute("aria-current", "page");
    const pair = within(screen.getByRole("group", { name: "Clientes" }));
    const links = pair.getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Organizaciones", "#/ventas/clientes"],
      ["Personas", "#/ventas/clientes/personas"],
    ]);
    expect(pair.getByRole("link", { name: "Personas" })).toHaveAttribute("aria-current", "page");
    expect(document.title).toBe("Personas · OrigenLab");
  });

  it("lights Organizaciones on both of its addresses", async () => {
    signedInAt(`#/ventas/clientes/organizaciones`);
    const pair = within(await screen.findByRole("group", { name: "Clientes" }));
    expect(pair.getByRole("link", { name: "Organizaciones" })).toHaveAttribute("aria-current", "page");
    expect(within(screen.getByRole("navigation", { name: "Pestañas de Ventas" })).getByRole("link", { name: "Clientes" })).toHaveAttribute("aria-current", "page");
  });

  it("Listas y campañas shows Prospectos · Campañas", async () => {
    signedInAt(`#/ventas/listas`);
    const pair = within(await screen.findByRole("group", { name: "Listas y campañas" }));
    expect(pair.getAllByRole("link").map((a) => a.textContent)).toEqual(["Prospectos", "Campañas"]);
    expect(pair.getByRole("link", { name: "Prospectos" })).toHaveAttribute("aria-current", "page");
  });

  it("lights Prospectos on #/ventas/listas/prospectos too", async () => {
    signedInAt(`#/ventas/listas/prospectos`);
    const pair = within(await screen.findByRole("group", { name: "Listas y campañas" }));
    expect(pair.getByRole("link", { name: "Prospectos" })).toHaveAttribute("aria-current", "page");
  });

  it("Llamadas shows Llamadas · Buscar teléfono · Embudo", async () => {
    signedInAt(`#/ventas/llamadas/embudo`);
    const group = within(await screen.findByRole("group", { name: "Llamadas" }));
    expect(group.getAllByRole("link").map((a) => a.textContent)).toEqual(["Llamadas", "Buscar teléfono", "Embudo"]);
    expect(group.getByRole("link", { name: "Embudo" })).toHaveAttribute("aria-current", "page");
  });

  it("the «prospectar» profile lands on Llamadas instead of Hoy", async () => {
    window.location.hash = "#/hoy";
    respond({ [AUTH_SESSION_PATH]: { ...SIGNED_IN_SESSION_BODY, operator: { ...SIGNED_IN_SESSION_BODY.operator, role: "sales" },
                                    profile: { id: "p-1", display_name: "Llamadas", role_label: "Ventas", home_filter: "prospectar" } } });
    render(<DashboardApp />);
    await waitFor(() => expect(window.location.hash).toBe("#/ventas/llamadas"));
  });

  it("Hoy has no tabs", async () => {
    signedInAt(`#/hoy`);
    await sideNav();
    expect(screen.queryByRole("navigation", { name: /^Pestañas de/ })).not.toBeInTheDocument();
  });

  it("Hoy, which has no tabs, is marked as the page itself", async () => {
    signedInAt(`#/hoy`);
    const nav = await sideNav();
    expect(within(nav).getByRole("link", { name: "Hoy" })).toHaveAttribute("aria-current", "page");
  });

  it("hides the tab row above the page while the phone menu is open", async () => {
    signedInAt(`#/ventas/pipeline`);
    await screen.findByRole("navigation", { name: "Pestañas de Ventas" });
    const row = screen.getByTestId("crm-subnav");
    expect(row).not.toHaveClass("max-lg:hidden");
    const menu = screen.getByRole("button", { name: "Menú" });
    fireEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(row).toHaveClass("max-lg:hidden");
    fireEvent.click(menu);
    expect(row).not.toHaveClass("max-lg:hidden");
  });

  it("gives side-nav area and tab links a visible focus ring", async () => {
    signedInAt(`#/ventas/pipeline`);
    const nav = await sideNav();
    expect(within(nav).getByRole("link", { name: "Ventas" })).toHaveClass("focus-visible:ring-2", "focus-visible:ring-brand-600");
    expect(within(nav).getByRole("link", { name: "Pipeline" })).toHaveClass("focus-visible:ring-2", "focus-visible:ring-brand-600");
  });

  it("the Pipeline page heading matches its tab", async () => {
    signedInAt(`#/ventas/pipeline`);
    expect(await screen.findByRole("heading", { level: 1, name: "Pipeline" })).toBeInTheDocument();
  });

  it("opens the «Datos» tab a link asks for, also when already on «Datos»", async () => {
    signedInAt(`#/ajustes/operaciones/proveedores`);
    expect(await screen.findByRole("button", { name: /^Proveedores/, pressed: true })).toBeInTheDocument();
    window.location.hash = "#/ajustes/operaciones/estado";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("button", { name: /^Estado de los datos/, pressed: true })).toBeInTheDocument();
  });

  it("folds the section names into a rail of icons, and remembers it", async () => {
    window.localStorage.removeItem("crm.nav.collapsed");
    signedInAt(`#/ventas/pipeline`);
    const nav = await screen.findByRole("navigation", { name: "Secciones del panel" });
    const toggle = within(nav).getByRole("button", { name: "Contraer menú" });
    fireEvent.click(toggle);
    expect(within(nav).getByRole("button", { name: "Expandir menú" })).toHaveAttribute("aria-pressed", "true");
    expect(within(nav).getByRole("link", { name: "Ventas" })).toHaveAttribute("title", "Ventas");
    expect(window.localStorage.getItem("crm.nav.collapsed")).toBe("1");
    window.localStorage.removeItem("crm.nav.collapsed");
  });

  it("opens the case an old ?opportunity= bookmark selected", async () => {
    signedInAt(`#/ventas?opportunity=${CASE}`);
    await waitFor(() => expect(window.location.hash).toBe(`#/ventas/pipeline/${CASE}`));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("opens the list, not a guess, when the bookmarked case is not in the CRM", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    signedInAt(`#/casos?id=${other}`);
    await waitFor(() => expect(window.location.hash).toBe(`#/ventas/pipeline/${other}`));
    expect(await screen.findByTestId(`board-card-${CASE}`)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("no write path in the CRM workspace", () => {
  // The exceptions, pinned by src/test/noWritePolicy.test.ts:
  //  - the campaign-draft client (marketingApi.ts) POSTs to campaign commands.
  //  - the CRM authoring client (crmAuthoringApi.ts) POSTs to CRM authoring commands.
  const DRAFT_CLIENT = "./marketing/marketingApi.ts";
  const CRM_AUTHORING_CLIENT = "./authoring/crmAuthoringApi.ts";
  //  - the email → cases client (mailRules.ts) POSTs to the two admin-only email-rules commands.
  const MAIL_RULES_CLIENT = "./mailRules.ts";
  //  - the case-command client (caseCommands.ts) POSTs to advance-case-stage and record-case-won.
  const CASE_COMMANDS_CLIENT = "./caseCommands.ts";
  //  - the case-document client (caseDocuments.ts) POSTs a case's purchase order (2026-10-12).
  const CASE_DOCUMENTS_CLIENT = "./caseDocuments.ts";
  //  - the quote client (quotes/quoteApi.ts) POSTs the five quote commands, the preview and set-cost-parameter (2026-10-16).
  const QUOTE_API_CLIENT = "./quotes/quoteApi.ts";
  //  - the tender client (tenders/tenderApi.ts) POSTs the bidder commands of «Preferencias» (2026-10-19).
  const TENDER_API_CLIENT = "./tenders/tenderApi.ts";
  //  - the prospect client (prospects/prospectApi.ts) POSTs «Más tarde», «Descartar» and «Contactar» (2026-10-23).
  const PROSPECT_API_CLIENT = "./prospects/prospectApi.ts";
  //  - the to-do client (todos/todoApi.ts) POSTs the six «Pendientes» commands.
  const TODO_API_CLIENT = "./todos/todoApi.ts";
  //  - the «Pagos» client (pagos/invoiceApi.ts) POSTs the SII CSV upload and three invoice commands.
  const PAGOS_API_CLIENT = "./pagos/invoiceApi.ts";
  //  - the «Catálogo web» client (web/webPublishApi.ts) POSTs one model sheet to the site's repository (the page is shown to admins only).
  const WEB_PUBLISH_CLIENT = "./web/webPublishApi.ts";
  //  - the «Finanzas» client (finanzas/financeApi.ts) POSTs four finance commands (upsert-expense, upsert-supplier-order, set-monthly-target, set-partner-rule).
  const FINANCE_API_CLIENT = "./finanzas/financeApi.ts";
  //  - the «Finanzas desde cero» clients: partner-transfer commands (Mi plata) and finance-document attach/remove.
  const FINANZAS_NUEVA_CLIENTS = ["./finanzas/nueva/plataApi.ts", "./finanzas/nueva/docsApi.ts", "./finanzas/nueva/gastosApi.ts",
    // the panel's one command layer (`Accion` → command)
    "./finanzas/panel/shell/acciones.ts"];

  it("never issues a non-GET request or references a command route", () => {
    const sources = import.meta.glob(["./**/*.ts", "./**/*.tsx", "!./**/*.test.tsx", "!./**/*.test.ts"], {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(Object.keys(sources)).toContain(DRAFT_CLIENT);
    for (const [f, src] of Object.entries(sources)) {
      if (
        f === DRAFT_CLIENT || f === CRM_AUTHORING_CLIENT || f === MAIL_RULES_CLIENT || f === CASE_COMMANDS_CLIENT ||
        f === CASE_DOCUMENTS_CLIENT || f === QUOTE_API_CLIENT || f === TENDER_API_CLIENT || f === PROSPECT_API_CLIENT ||
        f === TODO_API_CLIENT || f === PAGOS_API_CLIENT || f === WEB_PUBLISH_CLIENT || f === FINANCE_API_CLIENT || FINANZAS_NUEVA_CLIENTS.includes(f)
      ) continue;
      expect(src, f).not.toMatch(/method:\s*["'](POST|PUT|PATCH|DELETE)/i);
      expect(src, f).not.toMatch(/\/v2\/commands/);
      // Bare /operations/* = V1 command boundary; allow /workspace/operations/* (read endpoints).
      expect(src, f).not.toMatch(/(?<!\/workspace)\/operations\//);
    }
  });
});
