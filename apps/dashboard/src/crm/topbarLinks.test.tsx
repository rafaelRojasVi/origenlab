import "@testing-library/jest-dom";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../api/authClient";
import { AuthSessionContext } from "../context/AuthSessionContext";
import { CrmApp, TopBar } from "./CrmApp";
import { clearResourceCache } from "./useResource";

describe("header quick links", () => {
  it("always shows Drive, Gmail and the website, each in a new tab, as the shared account", () => {
    render(<TopBar onMenu={() => undefined} menuOpen={false} />);
    const nav = within(screen.getByRole("navigation", { name: "Accesos directos" }));
    const expected: [string, string][] = [
      ["Drive", "https://drive.google.com/drive/my-drive?authuser=contacto%40origenlab.cl"],
      ["Gmail", "https://mail.google.com/mail/?authuser=contacto%40origenlab.cl"],
      ["Sitio web", "https://origenlab.cl/"],
    ];
    const links = nav.getAllByRole("link");
    expect(links).toHaveLength(expected.length);
    for (const [name, href] of expected) {
      expect(nav.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    for (const a of links) {
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("never shows the internal «datos locales» chip", () => {
    render(<TopBar onMenu={() => undefined} menuOpen={false} />);
    expect(screen.queryByText(/datos locales/)).not.toBeInTheDocument();
  });
});

describe("the Cotizador section", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearResourceCache();
    localStorage.clear();
  });

  const QUOTE = "6bafddfa-0000-4000-8000-0000000000d1";
  const session = (role: string): AuthSessionState => ({
    kind: "signed_in",
    method: "google_profile",
    operator: { operatorId: `op-${role}`, email: "ventas@example.cl", displayName: "Ventas", role },
    caseCommandsEnabled: true,
    crmAuthoringEnabled: true,
  });
  function stubFetch() {
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        paths.push(new URL(raw, "http://localhost").pathname);
        return Promise.resolve(new Response("{}", { status: 404 }));
      }),
    );
    return paths;
  }

  it("is Ventas' «Cotizaciones» tab for sales, after Pipeline and Seguimiento, lit while open", async () => {
    stubFetch();
    render(
      <AuthSessionContext.Provider value={{ session: session("sales"), signOut: async () => true }}>
        <CrmApp route={{ section: "cotizador", id: QUOTE }} />
      </AuthSessionContext.Provider>,
    );
    expect(document.title).toBe("Cotizaciones · OrigenLab");
    const menu = within(screen.getByRole("navigation", { name: "Secciones del panel" }));
    const names = menu.getAllByRole("link").map((a) => a.textContent);
    expect(names.indexOf("Cotizaciones")).toBe(names.indexOf("Pipeline") + 2);
    expect(names.indexOf("Clientes")).toBe(names.indexOf("Cotizaciones") + 1);
    expect(menu.getByRole("link", { name: "Licitaciones" })).toHaveAttribute("href", "#/ventas/licitaciones");
    expect(menu.getByRole("link", { name: "Ventas" })).toHaveAttribute("aria-current", "true");
    expect(menu.getByRole("link", { name: "Cotizaciones" })).toHaveAttribute("aria-current", "page");
    expect(menu.getByRole("link", { name: "Cotizaciones" })).toHaveAttribute("href", "#/ventas/cotizaciones");
    const tabs = within(screen.getByRole("navigation", { name: "Pestañas de Ventas" }));
    expect(tabs.getByRole("link", { name: "Cotizaciones" })).toHaveAttribute("aria-current", "page");
    // The Cotizador is its own chunk: it arrives a moment after the shell (a cold transform can take seconds).
    expect(await screen.findByRole("tablist", { name: "Cotizaciones abiertas" }, { timeout: 5000 })).toBeInTheDocument();
    expect(await screen.findByText("Esta cotización no existe.")).toBeInTheDocument();
  });

  it("is hidden from a viewer, and a viewer's deep link says only sales and administration quote, reading nothing", async () => {
    const paths = stubFetch();
    render(
      <AuthSessionContext.Provider value={{ session: session("viewer"), signOut: async () => true }}>
        <CrmApp route={{ section: "cotizador", id: QUOTE }} />
      </AuthSessionContext.Provider>,
    );
    const menu = within(screen.getByRole("navigation", { name: "Secciones del panel" }));
    expect(menu.queryByRole("link", { name: "Cotizaciones" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cotizaciones" })).not.toBeInTheDocument();
    expect(menu.getByRole("link", { name: "Pipeline" })).toBeInTheDocument();
    expect(menu.getByRole("link", { name: "Licitaciones" })).toBeInTheDocument();
    expect(await screen.findByText("Sólo ventas y administración pueden cotizar.", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(paths.some((p) => p.startsWith("/v2/quotes"))).toBe(false);
    expect(localStorage.getItem("cotizador:tabs:op-viewer")).toBeNull();
  });
});

describe("the Seguimiento section", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearResourceCache();
  });

  const session: AuthSessionState = {
    kind: "signed_in",
    method: "google_profile",
    operator: { operatorId: "op-sales", email: "ventas@example.cl", displayName: "Ventas", role: "sales" },
    caseCommandsEnabled: true,
    crmAuthoringEnabled: true,
  };
  function stubEmpty() {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const path = new URL(raw, "http://localhost").pathname;
        const body = path.endsWith("/pipeline") ? { items: [], total: 0, drive_configured: false } : { profiles: [] };
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
      }),
    );
  }

  it("tab appears after Pipeline", () => {
    stubEmpty();
    render(
      <AuthSessionContext.Provider value={{ session, signOut: async () => true }}>
        <CrmApp route={{ section: "seguimiento", id: null }} />
      </AuthSessionContext.Provider>,
    );
    const tabs = within(screen.getByRole("navigation", { name: "Pestañas de Ventas" }));
    const names = tabs.getAllByRole("link").map((a) => a.textContent);
    expect(names.indexOf("Seguimiento")).toBe(names.indexOf("Pipeline") + 1);
    expect(tabs.getByRole("link", { name: "Seguimiento" })).toHaveAttribute("href", "#/ventas/seguimiento");
    expect(tabs.getByRole("link", { name: "Seguimiento" })).toHaveAttribute("aria-current", "page");
  });

  it("route ventas/seguimiento renders SeguimientoPage", async () => {
    stubEmpty();
    render(
      <AuthSessionContext.Provider value={{ session, signOut: async () => true }}>
        <CrmApp route={{ section: "seguimiento", id: null }} />
      </AuthSessionContext.Provider>,
    );
    expect(document.title).toBe("Seguimiento · OrigenLab");
    expect(await screen.findByRole("heading", { name: "Seguimiento" }, { timeout: 5000 })).toBeInTheDocument();
    expect(await screen.findByText("No hay cotizaciones enviadas esperando respuesta.", {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
