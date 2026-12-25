import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ResumenPage } from "../resumen";
import { PanelProvider } from "./store";

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.FIN;
});

describe("FinShell", () => {
  it("shows the dashboard's empty state when no source answers", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))));
    window.FIN = undefined;
    // jsdom does not run external scripts: the local script source times out → falls through to the API → 404 → empty
    vi.useFakeTimers();
    render(<PanelProvider><ResumenPage /></PanelProvider>);
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    expect(await screen.findByText("Todavía no hay datos del panel")).toBeInTheDocument();
  });

  it("renders the tab with one real figure from the snapshot", () => {
    render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><ResumenPage /></PanelProvider>);
    expect(screen.getByRole("heading", { name: "Resumen" })).toBeInTheDocument();
    expect(screen.getAllByText(/\$ 102\.750 neto/).length).toBeGreaterThan(0); // Tatiana's «queda hoy», from the fixture's own sales
    expect(screen.getByRole("button", { name: "Registrar" })).toBeEnabled();
  });
});
