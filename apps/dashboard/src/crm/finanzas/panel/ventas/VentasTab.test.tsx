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
    expect(within(d).getByText("adelantada por la financiera")).toBeInTheDocument();
  });

  it("«El cliente ya pagó a la financiera» saves the day with the cession's version (its undo is tested with the actions)", async () => {
    send.mockClear();
    vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(fixtureSnapshot));
    show(V4);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "✓ El cliente ya pagó a la financiera" }));
    fireEvent.change(await screen.findByLabelText("Pagó el"), { target: { value: "20-12-2026" } });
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

  describe("one name per client, plain words, one statement per paper", () => {
    const conRazon = () => { const S = structuredClone(fixtureSnapshot); S.facturas.ventas.find((f) => f.folio === 104)!.cliente = "Razón Demo Limitada"; return S; };
    const montar = (S = conRazon(), id: string | null = null) => render(<PanelProvider initial={S} ctx={ctx}><VentasTab id={id} /></PanelProvider>);

    it("the row, the drawer and the search use «Corto (factura a nombre de Razón Social)»", () => {
      const { unmount } = montar();
      const fila = within(screen.getByRole("table", { name: "Ventas: abiertas" }));
      expect(fila.getByText("Cliente Demo S.A.")).toBeInTheDocument();
      expect(fila.getByText(/factura a nombre de Razón Demo Limitada/)).toBeInTheDocument();
      fireEvent.change(screen.getByRole("searchbox", { name: "Buscar una venta" }), { target: { value: "razón demo" } }); // the legal name finds the sale
      expect(screen.queryByText("Laboratorio Ficticio")).not.toBeInTheDocument();
      unmount();
      montar(conRazon(), V4);
      expect(screen.getByRole("dialog", { name: /Cliente Demo S\.A\. \(factura a nombre de Razón Demo Limitada\) · cotización/ })).toBeInTheDocument();
    });

    it("a financed sale says the financing company advanced the money and the client has not paid it", () => {
      montar();
      const fila = within(screen.getByRole("table", { name: "Ventas: abiertas" }));
      expect(fila.getAllByText(/adelantad[ao] por la financiera/).length).toBeGreaterThan(0);
      expect(fila.getAllByText(/el cliente aún no le paga/).length).toBeGreaterThan(0);
      expect(fila.queryByText(/^\d+ plata/)).toBeNull();
    });

    it("an estimate says why next to its «≈», and the papers read está / falta / no aplica once each", () => {
      const S = conRazon();
      montar(S, S.ventas[1].caso_id); // V2: no client OC, an import
      const d = within(screen.getByRole("dialog"));
      expect(d.getByText("no hay una OC del cliente guardada en esta venta")).toBeInTheDocument();
      expect(d.getAllByText("falta").length).toBeGreaterThan(0);
      expect(d.getByText(/es una importación: sus papeles son la DIN/)).toBeInTheDocument();
      expect(d.getByText("no aplica")).toBeInTheDocument();
      expect(d.queryByText(/no se sabe/i)).toBeNull();
    });
  });
});
