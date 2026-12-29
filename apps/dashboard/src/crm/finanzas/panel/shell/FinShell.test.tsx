import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ResumenPage } from "../resumen";
import { PanelProvider } from "./store";

afterEach(() => vi.unstubAllGlobals());

const ok = () => new Response(JSON.stringify(fixtureSnapshot), { status: 200, headers: { "Content-Type": "application/json" } });

describe("FinShell", () => {
  it("shows a skeleton while the panel loads, then the tab", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(ok())));
    render(<PanelProvider><ResumenPage /></PanelProvider>);
    expect(screen.queryByRole("heading", { name: "Resumen" })).toBeNull();
    expect(await screen.findByRole("heading", { name: "Resumen" })).toBeInTheDocument();
  });

  it("shows the dashboard's error state when the API fails, and «Reintentar» reads it again", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 500 })).mockResolvedValue(ok());
    vi.stubGlobal("fetch", fetchMock);
    render(<PanelProvider><ResumenPage /></PanelProvider>);
    expect(await screen.findByText("No se pudo leer el panel de Finanzas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reintentar/ }));
    expect(await screen.findByRole("heading", { name: "Resumen" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("renders the tab with one real figure from the snapshot", () => {
    render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><ResumenPage /></PanelProvider>);
    expect(screen.getByRole("heading", { name: "Resumen" })).toBeInTheDocument();
    expect(screen.getAllByText(/\$ 102\.750 neto/).length).toBeGreaterThan(0); // Tatiana's «queda hoy», from the fixture's own sales
    expect(screen.getByRole("button", { name: "Registrar" })).toBeEnabled();
  });

  it("on a phone there is ONE «Registrar» (the bar at the bottom), on a desktop the one in the header", () => {
    const media = (telefono: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: telefono && q.includes("max-width: 767px"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
    media(true);
    const { unmount } = render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><ResumenPage /></PanelProvider>);
    expect(screen.getAllByRole("button", { name: "Registrar" })).toHaveLength(1);
    unmount();
    media(false);
    render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><ResumenPage /></PanelProvider>);
    expect(screen.getAllByRole("button", { name: "Registrar" })).toHaveLength(1);
  });

  it("dates the data by the OLDEST reading, not by today", () => {
    const S = structuredClone(fixtureSnapshot);
    S.meta.fecha_datos = "2026-12-28";
    S.meta.datos_al = "2026-12-23";
    render(<PanelProvider initial={S}><ResumenPage /></PanelProvider>);
    expect(screen.getByText(/el dato más antiguo es del 23 dic/)).toBeInTheDocument();
    expect(screen.queryByText(/datos al 28 dic/)).toBeNull();
  });

});
