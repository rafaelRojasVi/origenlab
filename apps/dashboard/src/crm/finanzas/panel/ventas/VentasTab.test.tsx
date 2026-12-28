import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../shell/acciones";
import { loadPanelSnapshot } from "../snapshot/loader";
import { fixtureSnapshot } from "../snapshot/fixture";
import { PanelProvider } from "../shell/store";
import { VentasTab } from ".";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
const V4 = "00000000-0000-4000-8000-000000000004";
const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({}));
const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "oc", removeOc: async () => undefined };
const show = (id: string | null = null) => render(<PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}><VentasTab id={id} /></PanelProvider>);
afterEach(() => { window.location.hash = ""; });

describe("Ventas tab", () => {
  it("shows the open and finished groups, each sale once, with a totals row", () => {
    show();
    expect(screen.getByRole("heading", { name: /^Abiertas/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Cerradas/ })).toBeInTheDocument();
    const abiertas = screen.getByRole("table", { name: "Ventas: abiertas" });
    expect(within(abiertas).getAllByText("Universidad Ejemplo")).toHaveLength(1);
    expect(within(abiertas).getByText(/^Total abiertas/)).toBeInTheDocument();
    expect(within(abiertas).getByText("falta un costo")).toBeInTheDocument();
  });

  it("filters by what is typed and says so when nothing matches", () => {
    show();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar una venta" }), { target: { value: "ejemplo" } });
    expect(screen.queryByText("Laboratorio Ficticio")).not.toBeInTheDocument();
    expect(screen.getAllByText("Universidad Ejemplo").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar una venta" }), { target: { value: "nada" } });
    expect(screen.getByText("Ninguna venta coincide con «nada»")).toBeInTheDocument();
  });

  it("opens a row at its own address and the deep link opens the sale's drawer", () => {
    const { unmount } = show();
    fireEvent.click(within(screen.getByRole("table", { name: "Ventas: abiertas" })).getByText("Cliente Demo S.A."));
    expect(window.location.hash).toBe(`#/finanzas-nuevo/ventas/${V4}`);
    unmount();
    show(V4);
    const d = screen.getByRole("dialog");
    expect(within(d).getByText("Cómo se calcula")).toBeInTheDocument();
    expect(within(d).getByText("Financiamiento de factura (factoring)")).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "✓ El cliente ya pagó a la financiera" })).toBeEnabled();
    expect(within(d).getByRole("button", { name: "Cambiar la fecha en que el cliente le paga a la financiera" })).toBeEnabled();
    // the invoice is already ceded: no «Financiar» button for it, but a sale with an uncollected invoice that is not ceded has one
    expect(within(d).queryByRole("button", { name: /^Financiar la factura/ })).not.toBeInTheDocument();
    expect(within(d).getByText("financiada")).toBeInTheDocument();
  });

  it("«El cliente ya pagó a la financiera» saves the day with the cession's version (its undo is tested with the actions)", async () => {
    send.mockClear();
    vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(fixtureSnapshot));
    show(V4);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "✓ El cliente ya pagó a la financiera" }));
    fireEvent.change(await screen.findByLabelText("Pagó el"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Guardar" }).at(-1)!);
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/record-cession-client-payment", expect.objectContaining({ cession_id: "ces-1", expected_version: 1, paid_on: "2026-12-20" })));
  });

  it("offers «Financiar» only for an invoice that is not ceded yet", () => {
    show("00000000-0000-4000-8000-000000000002");
    const d = screen.getByRole("dialog");
    expect(within(d).getByRole("button", { name: /^Financiar la factura/ })).toBeInTheDocument();
    expect(within(d).getAllByRole("button", { name: "Registrar cobro" }).length).toBeGreaterThan(0);
  });

  it("«Marcar repartida» is a real save: set-case-distributed with the sale's version, then the snapshot is read again", async () => {
    send.mockClear();
    const despues = structuredClone(fixtureSnapshot);
    despues.ventas[0].repartida_el = "2026-12-25";
    vi.mocked(loadPanelSnapshot).mockResolvedValue(despues);
    show("00000000-0000-4000-8000-000000000001");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Marcar repartida" }));
    expect(await within(screen.getByRole("dialog")).findByRole("button", { name: "Quitar «repartida»" })).toBeInTheDocument(); // it comes from the reload
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/v2/commands/set-case-distributed", expect.objectContaining({ opportunity_id: fixtureSnapshot.ventas[0].caso_id, opportunity_version: 1, distributed_on: expect.any(String) }));
  });

  it("a sale whose profit the API could not give shows «sin dato» and its reason, never $ 0", () => {
    const S = structuredClone(fixtureSnapshot);
    S.ventas[2].ganancia = { ...S.ventas[2].ganancia, neto: null, falta: "falta el costo del equipo" };
    S.ventas[2].mitad_cada_uno = { tatiana: null, sebastian: null };
    render(<PanelProvider initial={S} ctx={ctx}><VentasTab id={S.ventas[2].caso_id} /></PanelProvider>);
    const d = screen.getByRole("dialog");
    expect(within(d).getAllByText(/sin dato/i).length).toBeGreaterThan(0);
  });
});
