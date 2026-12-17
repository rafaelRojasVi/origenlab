import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MiPlataArriba } from "./MiPlataArriba";
import type { MiPlata } from "./plataApi";

const hoy = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("../financeApi", () => ({ fetchFinanceHoy: () => (hoy.data ? Promise.resolve(hoy.data) : new Promise(() => {})), fetchFinanceVentas: () => new Promise(() => {}) }));

const page = (fe: Record<string, unknown>, figures: Record<string, number> = {}, sinConfirmar = 0) => ({
  falta_entregar: { falta_despues: 700000, steps: [], warnings: [], ...fe },
  figures: { entregado: 0, separado: 0, por_separar: 0, te_volvio: 0, ...figures },
  por_confirmar: { entregas: { count: sinConfirmar ? 1 : 0, clp: sinConfirmar }, pagos: { count: 0, clp: 0 } },
} as unknown as MiPlata);

describe("MiPlataArriba", () => {
  it("Sebastián's figure is what he put in less what came back, and the profit is not in it", () => {
    render(<MiPlataArriba data={page({ probado: 450000 }, { entregado: 900000, te_volvio: 250000 })} />);
    const block = screen.getByRole("region", { name: "Falta devolverle a Sebastián" });
    expect(block).toHaveTextContent("$ 650.000");
    expect(block).toHaveTextContent("Puso $ 900.000 y le volvió $ 250.000");
    expect(screen.queryByText("$ 450.000")).toBeNull();
  });
  it("when more came back than he put in, it says he holds company money, never a negative debt", () => {
    render(<MiPlataArriba data={page({}, { entregado: 300000, te_volvio: 1200000 })} />);
    const block = screen.getByRole("region", { name: "Sebastián tiene plata de la empresa" });
    expect(block).toHaveTextContent("$ 900.000");
    expect(block).not.toHaveTextContent("-");
  });
  it("at zero it says so, and purchases without who paid them do not hide the figure", () => {
    render(<MiPlataArriba data={page({ capital_sin_respaldo: 800000 }, { entregado: 500000, te_volvio: 500000 })} />);
    expect(screen.getByRole("region", { name: "Sebastián está en cero" })).toHaveTextContent("$ 0");
    expect(screen.queryByText("No se puede calcular todavía")).toBeNull();
  });
  it("says how much he put in is still waiting for the other person to confirm", () => {
    render(<MiPlataArriba data={page({}, { entregado: 900000, te_volvio: 250000 }, 120000)} />);
    expect(screen.getByRole("region", { name: "Falta devolverle a Sebastián" })).toHaveTextContent("$ 120.000 sin confirmar");
  });
  it("says from which day the accounts count, and says nothing without one", () => {
    const { rerender } = render(<MiPlataArriba data={{ ...page({}), desde: "2026-12-02" }} />);
    expect(screen.getByText("Cuentas desde el 2 dic 2026")).toBeTruthy();
    rerender(<MiPlataArriba data={{ ...page({}), desde: null }} />);
    expect(screen.queryByText(/Cuentas desde/)).toBeNull();
  });
  it("lists every order to pay as a button that opens its sheet", async () => {
    hoy.data = { today: "2026-12-15", sebastian: { transferir_total: 300000, nosotros: null, transferir: [{ id: "o1", supplier: "Proveedor Ficticio — pedido 9", supplier_key: "proveedor ficticio",
      ordered_on: "2026-12-10", amount_clp: 300000, overdue_days: 0, source: "anotado_a_mano", sin_venta: false, payee: null,
      parts: [{ order_id: "o1", version: 1, label: "Instituto Ficticio · Balanza", case_id: "c1", amount_clp: 300000, total_clp: 300000, paid_clp: 0, currency: "USD", amount_original: 300, documents: [] }] }] },
      tatiana: { le_deben_total: 0, le_deben: [] } };
    render(<MiPlataArriba data={page({})} />);
    const line = await screen.findByRole("button", { name: /Proveedor Ficticio/ });
    expect(line).toHaveTextContent("Estimado");
    expect(line).toHaveTextContent("USD 300,00");
    fireEvent.click(line);
    expect(await screen.findByRole("heading", { name: "Proveedor Ficticio — pedido 9" })).toBeTruthy();
    hoy.data = null;
  });
  it("an order Sebastián already sent money for says so and is left out of the message to him", async () => {
    const order = (id: string, supplier: string, held_clp: number) => ({ id, supplier, supplier_key: supplier.toLowerCase(), ordered_on: "2026-12-10", amount_clp: 300000,
      overdue_days: 0, source: "pedido_pdf", sin_venta: false, payee: null, held_clp,
      parts: [{ order_id: id, version: 1, label: "Instituto Ficticio · Balanza", case_id: null, amount_clp: 300000, total_clp: 300000, paid_clp: 0, currency: "CLP", amount_original: 300000, documents: [] }] });
    hoy.data = { today: "2026-12-15", sebastian: { transferir_total: 300000, nosotros: null, transferir: [order("o1", "Proveedor Uno", 300000), order("o2", "Proveedor Dos", 0)] },
      tatiana: { le_deben_total: 0, le_deben: [] } };
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(<MiPlataArriba data={page({})} />);
    expect(await screen.findByRole("button", { name: /Proveedor Uno/ })).toHaveTextContent("Ya transfirió");
    fireEvent.click(screen.getByRole("button", { name: /Copiar para Sebastián/ }));
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(write.mock.calls[0][0]).toContain("Proveedor Dos");
    expect(write.mock.calls[0][0]).not.toContain("Proveedor Uno");
    // An order he sent only part of is not asked again either: the message's total is the sum of the lines it lists.
    hoy.data = { today: "2026-12-15", sebastian: { transferir_total: 500000, nosotros: null, transferir: [order("o1", "Proveedor Uno", 100000), order("o2", "Proveedor Dos", 0)] },
      tatiana: { le_deben_total: 0, le_deben: [] } };
    cleanup();
    render(<MiPlataArriba data={page({})} />);
    await screen.findByRole("button", { name: /Proveedor Uno/ });
    fireEvent.click(screen.getByRole("button", { name: /Copiar para Sebastián/ }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1][0]).toContain("≈ $ 300.000 con IVA");
    expect(write.mock.calls[1][0]).not.toContain("500.000");
    hoy.data = null;
  });
  it("counts as «ya facturado» only the facturas, not the advances still waiting for theirs", async () => {
    hoy.data = { sebastian: { transferir: [], transferir_total: 0 }, tatiana: { le_deben_total: 1500000, le_deben: [
      { kind: "factura", amount_clp: 1000000 }, { kind: "anticipo", amount_clp: 500000 }] } };
    render(<MiPlataArriba data={page({})} />);
    await waitFor(() => expect(screen.getByText(/Ya facturado: \$ 1\.000\.000 \(1 factura\)/)).toBeTruthy());
    hoy.data = null;
  });
});
