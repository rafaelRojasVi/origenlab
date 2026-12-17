import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorApiError } from "../../../api/operatorClient";
import type { HoyTransfer, VentaFicha } from "../financeApi";
import { PagarSheet } from "./PagarSheet";

const api = vi.hoisted(() => ({ upsertSupplierPayee: vi.fn(), payOrdersByPartner: vi.fn() }));
vi.mock("./plataApi", async (orig) => ({ ...(await orig<object>()), ...api }));

const part = (order_id: string, case_id: string | null, label: string, amount_clp: number) => ({
  order_id, version: 1, label, case_id, quote_id: null, amount_clp, total_clp: amount_clp, paid_clp: 0, currency: "USD", amount_original: amount_clp / 1000,
  ordered_on: "2026-12-10", supplier_name: "Proveedor Ficticio — pedido 9", expected_arrival_on: null, received_on: null, notes: null, documents: [] });
const item = (over: object = {}) => ({
  id: "o1", supplier: "Proveedor Ficticio — pedido 9", supplier_key: "proveedor ficticio", ordered_on: "2026-12-10", amount_clp: 300000, overdue_days: 0,
  source: "pedido_pdf", sin_venta: false, payee: null,
  parts: [part("o1", "c1", "Instituto Ficticio · Balanza", 100000), part("o2", "c1", "Instituto Ficticio · Balanza", 50000), part("o3", "c2", "Laboratorio Demo · Agitador", 150000)],
  ...over }) as unknown as HoyTransfer;
const ventas = [{ case_id: "c1", sale: { total: 1_000_000 }, cobrado: 400_000, por_cobrar: 600_000 },
                { case_id: "c2", sale: { total: 500_000 }, cobrado: 0, por_cobrar: 500_000 }] as unknown as VentaFicha[];
const sheet = (it: HoyTransfer = item(), onDone = vi.fn()) =>
  render(<PagarSheet item={it} ventas={ventas} today="2026-12-15" onClose={() => {}} onDone={onDone} />);

beforeEach(() => { api.upsertSupplierPayee.mockReset().mockResolvedValue({}); api.payOrdersByPartner.mockReset().mockResolvedValue({ transfer_id: "t1" }); });

describe("PagarSheet", () => {
  it("says what each case pays and what is left to collect, each sale once", () => {
    sheet();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(4);  // header, two cases, total
    expect(rows[1]).toHaveTextContent("Instituto Ficticio · Balanza");
    expect(rows[1]).toHaveTextContent("≈ $ 150.000");
    expect(rows[3]).toHaveTextContent(/Total.*≈ \$ 300\.000.*\$ 1\.500\.000.*\$ 400\.000.*\$ 1\.100\.000/);
  });
  it("without bank data says so, and the data typed once is saved for the supplier", async () => {
    sheet();
    expect(screen.getByText(/Todavía no tenemos los datos para pagar a Proveedor Ficticio/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Escribir los datos de Proveedor Ficticio" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Datos para pagar/ }), { target: { value: "Banco Ficticio · cuenta 0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(api.upsertSupplierPayee).toHaveBeenCalled());
    expect(api.upsertSupplierPayee.mock.calls[0][0]).toEqual(expect.objectContaining({ supplier_key: "proveedor ficticio", details: "Banco Ficticio · cuenta 0000" }));
    expect(api.upsertSupplierPayee.mock.calls[0][0]).not.toHaveProperty("expected_version");
  });
  it("edits saved bank data at the version read", async () => {
    sheet(item({ payee: { id: "p1", details: "Banco Ficticio\ncuenta 0000", version: 2 } }));
    expect(screen.getByText(/cuenta 0000/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar los datos" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(api.upsertSupplierPayee.mock.calls[0][0]).toEqual(expect.objectContaining({ expected_version: 2 })));
  });
  it("Sebastián transferring to us sends every order of the group and what is owed", async () => {
    const onDone = vi.fn();
    sheet(item(), onDone);
    fireEvent.click(screen.getByRole("button", { name: "Sebastián nos transfirió" }));
    fireEvent.click(screen.getByRole("button", { name: "Registrar" }));
    await waitFor(() => expect(api.payOrdersByPartner).toHaveBeenCalled());
    expect(api.payOrdersByPartner.mock.calls[0][0]).toEqual(expect.objectContaining({ order_ids: ["o1", "o2", "o3"], paid_to: "empresa", transferred_on: "2026-12-15", amount_clp: 300000 }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
  it("Sebastián paying the supplier directly sends the pesos that left his account", async () => {
    sheet();
    fireEvent.click(screen.getByRole("button", { name: "Sebastián pagó directo" }));
    fireEvent.change(screen.getByLabelText(/Pesos que salieron de su cuenta/), { target: { value: "301.000" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar" }));
    await waitFor(() => expect(api.payOrdersByPartner.mock.calls[0][0]).toEqual(expect.objectContaining({ paid_to: "proveedor", amount_clp: 301000 })));
  });
  it("a refused payment gets a new key, so the corrected one is saved; a lost answer keeps its key", async () => {
    api.payOrdersByPartner.mockRejectedValueOnce(new OperatorApiError("no calza", 422)).mockRejectedValueOnce(new Error("sin red"));
    sheet();
    fireEvent.click(screen.getByRole("button", { name: "Sebastián nos transfirió" }));
    for (const n of [1, 2, 3]) {
      await waitFor(() => expect(screen.getByRole("button", { name: "Registrar" })).toBeEnabled());
      fireEvent.click(screen.getByRole("button", { name: "Registrar" }));
      await waitFor(() => expect(api.payOrdersByPartner).toHaveBeenCalledTimes(n));
    }
    const keys = api.payOrdersByPartner.mock.calls.map((c) => c[1]);
    expect(keys[1]).not.toBe(keys[0]);  // refused by the API: nothing was recorded
    expect(keys[2]).toBe(keys[1]);  // no answer: it may have been recorded
  });
  it("paying directly shows the estimate and warns when the pesos typed are far from it", () => {
    sheet();
    fireEvent.click(screen.getByRole("button", { name: "Sebastián pagó directo" }));
    expect(screen.getByText(/Estimado ≈ \$ 300\.000/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Pesos que salieron de su cuenta/), { target: { value: "30.000" } });
    expect(screen.getByText(/muy distinto del estimado/)).toBeTruthy();
  });
  it("once Sebastián sent the money it says so and does not offer to register it again", () => {
    sheet(item({ held_clp: 300000 }));
    expect(screen.getByText(/Sebastián ya transfirió \$ 300\.000/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sebastián nos transfirió" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sebastián pagó directo" })).toBeNull();
    expect(screen.getByRole("link", { name: "Marcar pagado" })).toBeTruthy();
  });
});
