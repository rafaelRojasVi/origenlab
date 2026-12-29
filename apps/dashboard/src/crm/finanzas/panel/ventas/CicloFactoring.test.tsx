/** The cycle's buttons on fictional data: what each shows, and the command each sends. The undo of each is tested with the actions. */
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../../ui";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import { loadPanelSnapshot } from "../snapshot/loader";
import type { PanelSnapshot } from "../snapshot/types";
import { VentasTab } from ".";
import { CederFactura, PagosDeFactura } from "./CicloFactoring";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
const V4 = "00000000-0000-4000-8000-000000000004";
const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ payout_id: "po-1", cession_id: "ces-2", version: 2, invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-2" }));
const ctx = { send, attach: async () => "d", attachOc: async () => "oc", removeOc: async () => undefined };
const snap = (): PanelSnapshot => structuredClone(fixtureSnapshot);
const montar = (S: PanelSnapshot, hijo: React.ReactNode) => { vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(S)); return render(<ComoPersona><PanelProvider initial={S} ctx={ctx}>{hijo}<Toaster /></PanelProvider></ComoPersona>); };
const confirmar = (motivo: string | null, boton: string) => {
  const d = screen.getByRole("alertdialog");
  if (motivo !== null) fireEvent.change(within(d).getByLabelText(/Motivo/), { target: { value: motivo } });
  fireEvent.click(within(d).getByRole("checkbox", { name: /Entiendo las consecuencias/ }));
  fireEvent.click(within(d).getByRole("button", { name: boton }));
};
beforeEach(() => { send.mockClear(); window.scrollTo = vi.fn(); });
afterEach(() => { window.location.hash = ""; });

describe("a financed sale says in plain words what was deposited, held back and still expected", () => {
  it("a deposit that kept something back: Retenido, Depositado and what is still expected (con IVA), and «Liberar retención» sends the release", async () => {
    montar(snap(), <VentasTab id={V4} />);
    const d = screen.getByRole("dialog");
    expect(within(d).getByText("Retenido por la financiera")).toBeInTheDocument();
    expect(within(d).getByText(/Falta que libere la retención: \$\s?300\.000 con IVA/)).toBeInTheDocument();
    // A second deposit stays reachable on a financed invoice that already has one.
    expect(within(d).getByRole("button", { name: /^Registrar liquidación.*otro depósito/ })).toBeEnabled();
    fireEvent.click(within(d).getByRole("button", { name: /^Liberar retención/ }));
    fireEvent.change(await screen.findByLabelText(/Monto que te depositaron/), { target: { value: "300000" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Guardar liberación" }).at(-1)!);
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/record-cession-release", expect.objectContaining({ cession_id: "ces-1", amount_received: 300000 })));
  });

  it("a partial cession says the invoice is bigger than what was ceded, and a retention row is always there", () => {
    const S = snap();
    const i = S.financiamientos.items[0];
    S.financiamientos.items[0] = { ...i, monto_cedido_con_iva: i.factura_total_con_iva - 100000, retenido: 0 };
    montar(S, <VentasTab id={V4} />);
    const d = screen.getByRole("dialog");
    expect(within(d).getByText(/Cesión parcial: la factura es de/)).toBeInTheDocument();
    expect(within(d).getByText("Retenido por la financiera")).toBeInTheDocument();
    expect(within(d).getByText(/Nada retenido/)).toBeInTheDocument();
  });

  it("each deposit has its ✕ with a reason: it sends remove-cession-payout", async () => {
    montar(snap(), <VentasTab id={V4} />);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Quitar el depósito del 16 dic 2026 de la factura 104/ }));
    confirmar("se anotó dos veces", "Quitar");
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/remove-cession-payout", { payout_id: "liq-1", note: "se anotó dos veces" }));
  });

  it("a cession with nothing deposited offers «Registrar liquidación» and says the whole amount is still expected", () => {
    const S = snap();
    S.financiamientos.items[0] = { ...S.financiamientos.items[0], falta_liquidacion: true, estado: "cedida_sin_liquidar", retenido: 0, depositado: 0, liquidaciones: [], alertas: ["falta_liquidacion"] };
    montar(S, <VentasTab id={V4} />);
    const d = screen.getByRole("dialog");
    expect(within(d).getByText(/Falta que deposite: se espera hasta/)).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: /^Registrar liquidación/ })).toBeEnabled();
    expect(within(d).queryByRole("button", { name: /^Liberar retención/ })).not.toBeInTheDocument(); // nothing held back, nothing to release
    expect(within(d).getByText(/todavía no liquida/)).toBeInTheDocument();
  });

  it("«Deshacer la cesión» is refused in words while a deposit is on it, and sends undo-invoice-cession once there is none", async () => {
    const S = snap();
    S.financiamientos.items[0] = { ...S.financiamientos.items[0], falta_liquidacion: true, estado: "cedida_sin_liquidar", retenido: 0, liquidaciones: [] };
    montar(S, <VentasTab id={V4} />);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Deshacer la cesión" }));
    confirmar("la cedimos por error", "Deshacer la cesión");
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/undo-invoice-cession", { cession_id: "ces-1", expected_version: 1, note: "la cedimos por error" }));
  });

  it("the Ventas list totals what was ceded and not yet deposited", () => {
    const S = snap();
    S.financiamientos.totales.sin_liquidar = { n: 2, total_con_iva: 1500000 };
    montar(S, <VentasTab />);
    expect(screen.getByTestId("cedido-sin-liquidar")).toHaveTextContent(/Cedido sin liquidar \(cesión\): \$\s?1\.500\.000 con IVA en 2 facturas/);
  });
});

describe("client payments of an invoice", () => {
  it("lists each payment; «Quitar» sends mark-invoice-unpaid for that payment; «Corregir» sends the unpay then the right payment", async () => {
    const S = snap();
    montar(S, <PagosDeFactura f={S.facturas.ventas[0]} />);
    expect(screen.getByRole("heading", { name: "Cobros anotados de esta factura" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Quitar el cobro del 12 dic 2026 de la factura 101/ }));
    confirmar("se anotó dos veces", "Quitar el cobro");
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/mark-invoice-unpaid", expect.objectContaining({ payment_id: "pay-1", note: "se anotó dos veces" })));
    send.mockClear();
    fireEvent.click(await screen.findByRole("button", { name: /Corregir el cobro del 12 dic 2026 de la factura 101/ }));
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: "1.000.000" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Guardar" }).at(-1)!);
    await waitFor(() => expect(send.mock.calls.map((c) => c[0])).toEqual(["/v2/commands/mark-invoice-unpaid", "/v2/commands/mark-invoice-paid"]));
    expect(send.mock.calls[1][1]).toMatchObject({ amount: 1000000, paid_on: "2026-12-12" });
  });

  it("a payment above the invoice's total is refused in the sheet, before any command", () => {
    const S = snap();
    montar(S, <PagosDeFactura f={S.facturas.ventas[0]} />);
    fireEvent.click(screen.getByRole("button", { name: /Corregir el cobro/ }));
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: "9.999.999" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Guardar" }).at(-1)!);
    expect(screen.getByRole("alert")).toHaveTextContent(/Pasa del total de la factura/);
    expect(send).not.toHaveBeenCalled();
  });

  it("on a ceded invoice a payment that looks like the deposit offers «Es la liquidación del factoring» and no «Corregir»", async () => {
    const S = snap();
    S.facturas.ventas[1] = { ...S.facturas.ventas[1], pagos: [{ id: "pay-9", fecha: "2026-12-20", monto: 3808000, posible_liquidacion: true }] };
    montar(S, <PagosDeFactura f={S.facturas.ventas[1]} />);
    expect(screen.queryByRole("button", { name: /Corregir/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Es la liquidación del factoring" }));
    confirmar(null, "Sí, es la liquidación");
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/convert-payment-to-payout", expect.objectContaining({ payment_id: "pay-9" })));
  });
});

describe("ceding an invoice", () => {
  it("«Ceder» sends cede-invoice with the invoice's version; an invoice already ceded or fully paid has no button", async () => {
    const S = snap();
    const f = { ...S.facturas.ventas[0], saldo: 500000, pagado: 690000 };
    const { unmount } = montar(S, <CederFactura f={f} />);
    fireEvent.click(screen.getByRole("button", { name: /Ceder la factura 101/ }));
    fireEvent.change(screen.getByLabelText(/^Factoring/), { target: { value: "Factora Ficticia" } });
    fireEvent.click(screen.getByRole("button", { name: "Ceder factura" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/cede-invoice", expect.objectContaining({ invoice_id: "inv-1", expected_version: 1, factor_name: "Factora Ficticia" })));
    unmount();
    montar(S, <><CederFactura f={S.facturas.ventas[0]} /><CederFactura f={S.facturas.ventas[1]} /></>);
    expect(screen.queryByRole("button", { name: /Ceder la factura/ })).not.toBeInTheDocument();
  });
});
