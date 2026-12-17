import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MiPlataArriba } from "./MiPlataArriba";
import type { MiPlata } from "./plataApi";

const hoy = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("../financeApi", () => ({ fetchFinanceHoy: () => (hoy.data ? Promise.resolve(hoy.data) : new Promise(() => {})), fetchFinanceVentas: () => new Promise(() => {}) }));

const page = (fe: Record<string, unknown>) => ({ falta_entregar: { falta_despues: 700000, steps: [], warnings: [], ...fe } } as unknown as MiPlata);

describe("MiPlataArriba", () => {
  it("gives no debt figure while purchases lack who paid them, and says what is missing", () => {
    render(<MiPlataArriba data={page({ probado: -100000, si_todo_fuera_suyo: 900000, capital_sin_respaldo: 800000 })} />);
    expect(screen.getByText("No se puede calcular todavía")).toBeTruthy();
    expect(screen.getByText("$ 800.000")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Asignar las compras sin dato" })).toBeTruthy();
  });
  it("shows the debt once every purchase says who paid it", () => {
    render(<MiPlataArriba data={page({ probado: 450000, capital_sin_respaldo: 0 })} />);
    expect(screen.getByText("$ 450.000")).toBeTruthy();
    expect(screen.queryByText("No se puede calcular todavía")).toBeNull();
  });
  it("shows the debt when only a few pesos lack who paid them", () => {
    render(<MiPlataArriba data={page({ probado: 450000, capital_sin_respaldo: 5 })} />);
    expect(screen.queryByText("No se puede calcular todavía")).toBeNull();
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
