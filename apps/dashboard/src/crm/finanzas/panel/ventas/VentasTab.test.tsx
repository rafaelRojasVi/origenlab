import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { PanelProvider } from "../shell/store";
import { VentasTab } from ".";

const V4 = "00000000-0000-4000-8000-000000000004";
const show = (id: string | null = null) => render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><VentasTab id={id} /></PanelProvider>);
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
    expect(within(d).getByRole("button", { name: "✓ El cliente ya pagó a la financiera" })).toBeInTheDocument();
    // the invoice is already ceded: no «Financiar» button for it, but a sale with an uncollected invoice that is not ceded has one
    expect(within(d).queryByRole("button", { name: /^Financiar la factura/ })).not.toBeInTheDocument();
    expect(within(d).getByText("financiada")).toBeInTheDocument();
  });

  it("offers «Financiar» only for an invoice that is not ceded yet", () => {
    show("00000000-0000-4000-8000-000000000002");
    const d = screen.getByRole("dialog");
    expect(within(d).getByRole("button", { name: /^Financiar la factura/ })).toBeInTheDocument();
    expect(within(d).getAllByRole("button", { name: "Registrar cobro" }).length).toBeGreaterThan(0);
  });

  it("marks a collected sale as shared out, and takes it back", () => {
    show("00000000-0000-4000-8000-000000000001");
    const d = screen.getByRole("dialog");
    fireEvent.click(within(d).getByRole("button", { name: "Marcar repartida" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Quitar «repartida»" }));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Marcar repartida" })).toBeEnabled();
  });
});
