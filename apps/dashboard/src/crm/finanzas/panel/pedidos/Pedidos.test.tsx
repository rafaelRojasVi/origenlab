import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorApiError } from "../../../../api/operatorClient";
import { Toaster } from "../../../ui";
import { MovimientosTab } from "../movimientos";
import { PapelesTab } from "../papeles";
import { textoParaSebastian } from "../papeles/pedidosModelo";
import { Registrar } from "../registrar/Registrar";
import { ResumenPage } from "../resumen";
import type { Ctx } from "../shell/acciones";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider, usePanel } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import { loadPanelSnapshot } from "../snapshot/loader";
import type { PanelSnapshot } from "../snapshot/types";
import { snapshotConSalidas } from "./prueba";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ order_id: "so-9", version: 3, transfer_id: "tr-1", payment_group: "g-9", link_id: "lk-1" }));
const ctx: Ctx = { send, attach: async () => "doc", attachOc: async () => "oc", removeOc: async () => undefined };
const montar = (ui: React.ReactNode, S: PanelSnapshot = snapshotConSalidas()) =>
  render(<ComoPersona><PanelProvider initial={S} ctx={ctx}>{ui}<Toaster /></PanelProvider></ComoPersona>);

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.location.hash = "";
  send.mockClear();
  vi.mocked(loadPanelSnapshot).mockReset().mockImplementation(async () => snapshotConSalidas());
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});

describe("«Copiar para Sebastián»", () => {
  it("lists each unpaid order in its currency with the pesos, the total, both account details and what comes back", () => {
    const t = textoParaSebastian(snapshotConSalidas())!;
    expect(t).toContain("Pedidos a proveedores por pagar:");
    expect(t).toMatch(/• Proveedor Demo — pedido 7-26: USD 3\.000,00 \(≈ \$\s?3\.000\.000\)/);
    expect(t).toContain("Nuestra cuenta ficticia 000-2");
    expect(t).toContain("Cuenta ficticia 000-1");
    expect(t).toMatch(/Vuelve de estas ventas: \$\s?1\.190\.000 con IVA \(ya cobrado \$\s?1\.190\.000\)/);
  });

  it("is null when Sebastián already transferred for every order (nothing left to ask)", () => {
    const S = snapshotConSalidas();
    S.pedidos.por_pagar.transferir = S.pedidos.por_pagar.transferir.map((t) => ({ ...t, held_clp: 3000000 }));
    expect(textoParaSebastian(S)).toBeNull();
  });
});

describe("Resumen: «Hay que pagar ahora» y la venta sin costo", () => {
  it("shows the unpaid order with its dollars and pesos, and copies the message", async () => {
    const copiar = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: copiar } });
    montar(<ResumenPage />);
    const bloque = screen.getByRole("region", { name: "Hay que pagar ahora" });
    expect(bloque).toHaveTextContent(/Proveedor Demo/);
    expect(bloque).toHaveTextContent(/USD 3\.000,00/);
    fireEvent.click(within(bloque).getByRole("button", { name: "Copiar para Sebastián" }));
    await waitFor(() => expect(copiar).toHaveBeenCalledTimes(1));
    expect(String((copiar.mock.calls as unknown as string[][])[0][0])).toContain("Opción 2: pagas directo al proveedor");
  });

  it("the partner card says which sale its headline leaves out, with a link that opens it", () => {
    const S = snapshotConSalidas();
    S.socios.tatiana.falta = { texto: "x", venta_neto: 1, cobrado_con_iva: 0, ventas: [{ caso_id: S.ventas[1].caso_id, cliente: "Cliente Sin Costo", venta_neto: 1, cobrado_con_iva: 0 }] };
    montar(<ResumenPage />, S);
    const nota = screen.getAllByRole("note")[0];
    expect(nota).toHaveTextContent(/No incluye la venta de .*Cliente Sin Costo.*: falta su costo/);
    expect(within(nota).getByRole("link", { name: "Abrir esa venta" })).toHaveAttribute("href", expect.stringContaining(S.ventas[1].caso_id));
  });

  it("no note when every sale has its cost", () => {
    montar(<ResumenPage />);
    expect(screen.queryByRole("note")).toBeNull();
  });
});

describe("Papeles → Pedidos a proveedor", () => {
  const abrir = () => { montar(<PapelesTab />); fireEvent.click(screen.getByRole("button", { name: /^Pedidos a proveedor/ })); };

  it("one row per order: currency and pesos with the dollar, who paid, shipment estimate, the sales and what comes back", () => {
    abrir();
    const tabla = screen.getByRole("table", { name: "Pedidos a proveedor" });
    const filas = within(tabla).getAllByRole("row").slice(1);
    expect(filas).toHaveLength(2);
    expect(filas[0]).toHaveTextContent("USD 3.000,00");
    expect(filas[0]).toHaveTextContent(/dólar \$1\.000,00 \(estimado hasta pagar\)/);
    expect(filas[0]).toHaveTextContent(/sin pagar/);
    expect(filas[0]).toHaveTextContent(/640\.000.*neto/);
    expect(filas[0]).toHaveTextContent(/vendido .*1\.190\.000.*cobrado .*1\.190\.000.*falta .*0/);
    expect(filas[1]).toHaveTextContent(/pagado el .*pagó Tatiana/);
  });

  it("«Agregar pedido» → upsert-supplier-order through the store, then reloads", async () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Agregar pedido" }));
    const hoja = await screen.findByRole("dialog");
    expect(hoja).toBeInTheDocument();
    fireEvent.change(within(hoja).getByLabelText(/Proveedor/), { target: { value: "Proveedor Nuevo" } });
    fireEvent.change(within(hoja).getByLabelText(/Monto/), { target: { value: "1000" } });
    fireEvent.click(within(hoja).getByRole("button", { name: /Guardar/ }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toBe("/v2/commands/upsert-supplier-order");
    expect(send.mock.calls[0][1]).toMatchObject({ supplier_name: "Proveedor Nuevo", amount_original: 1000 });
    await waitFor(() => expect(loadPanelSnapshot).toHaveBeenCalledTimes(1));
  });

  it("a refused save reverts: the table is as it was and the refusal is shown", async () => {
    send.mockRejectedValueOnce(new OperatorApiError(JSON.stringify({ error: { code: "conflict", message: "x", details: { code: "stale_version" } } }), 409));
    abrir();
    fireEvent.click(within(screen.getByRole("table", { name: "Pedidos a proveedor" })).getAllByRole("row")[1]);
    const detalle = await screen.findByRole("dialog");
    fireEvent.click(within(detalle).getByRole("button", { name: "Quitar" }));
    const confirmar = await screen.findByRole("alertdialog");
    fireEvent.change(within(confirmar).getByRole("textbox"), { target: { value: "Duplicado" } });
    fireEvent.click(within(confirmar).getByRole("checkbox"));
    await act(async () => { fireEvent.click(within(confirmar).getByRole("button", { name: "Quitar el pedido" })); });
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toBe("/v2/commands/remove-supplier-order");
    expect(send.mock.calls[0][1]).toMatchObject({ order_id: "so-1", expected_version: 2, note: "Duplicado" });
    expect(within(screen.getByRole("table", { name: "Pedidos a proveedor" })).getAllByRole("row")).toHaveLength(3);
  });
});

describe("Registrar con un pedido", () => {
  function Abre() { const { registrarAbrir } = usePanel(); return <><button onClick={() => registrarAbrir({ tipo: "pago_proveedor", socio: "sebastian", pedidoId: "so-1" })}>abrir</button><Registrar /></>; }
  it("starts with that order ticked and what it still lacks; saving sends the payment over it", async () => {
    montar(<Abre />);
    fireEvent.click(screen.getByText("abrir"));
    const caja = await screen.findByRole("checkbox", { name: /Proveedor Demo/ });
    expect(caja).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /^Guardar/ }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toBe("/v2/commands/pay-orders-by-partner");
    expect(send.mock.calls[0][1]).toMatchObject({ order_ids: ["so-1"], amount_clp: 3000000 });
  });
});

describe("Movimientos → Compras y gastos", () => {
  const abrir = () => { montar(<MovimientosTab />); fireEvent.click(screen.getByRole("button", { name: /^Compras y gastos/ })); };

  it("lists everything going out with «Pagó con» and «Pagado el» in the cell", () => {
    abrir();
    const tabla = screen.getByRole("table", { name: "Compras y gastos" });
    expect(within(tabla).getAllByRole("row")).toHaveLength(5); // header, three rows and the total
    expect(within(tabla).getByLabelText(/^Pagó con, Gasto Ficticio/)).toBeInTheDocument();
    expect(within(tabla).getByRole("button", { name: /Pagado el, Gasto Ficticio/ })).toBeInTheDocument();
  });

  it("shows what went out, what has not, who paid, and the views «Por tipo» and «Por venta» group the same rows", () => {
    abrir();
    const tot = screen.getByLabelText("Totales de compras y gastos");
    expect(within(tot).getByText(/Plata que salió/)).toBeInTheDocument();
    expect(within(tot).getByText(/Todavía no salió/)).toBeInTheDocument();
    expect(within(tot).getByText(/Quién pagó, fila por fila/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Por tipo" }));
    expect(screen.getAllByRole("heading", { level: 3 }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("table").length).toBeGreaterThan(0);
  });

  it("«Ver neto, exento e IVA» adds the three columns; «Editar» on a company expense sends upsert-expense with its id and version", async () => {
    abrir();
    fireEvent.click(screen.getByRole("checkbox", { name: /Ver neto, exento e IVA/ }));
    const tabla = screen.getByRole("table", { name: "Compras y gastos" });
    for (const c of ["Neto", "Exento", "IVA"]) expect(within(tabla).getByRole("columnheader", { name: c })).toBeInTheDocument();
    fireEvent.click(within(tabla).getByRole("button", { name: /^Editar el gasto Gasto Ficticio/ }));
    fireEvent.change(await screen.findByLabelText("Total con IVA, en pesos"), { target: { value: "9.999" } });
    fireEvent.click(screen.getAllByRole("button", { name: /^Guardar/ }).at(-1)!);
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/upsert-expense", expect.objectContaining({ expense_id: "ex-1", expected_version: 4, amount_clp: 9999 })));
  });

  it("changing «Pagó con» sends set-paid-by at the row's version", async () => {
    abrir();
    fireEvent.change(within(screen.getByRole("table", { name: "Compras y gastos" })).getByLabelText(/^Pagó con, Gasto Ficticio/), { target: { value: "tatiana" } });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith("/v2/commands/set-paid-by", expect.objectContaining({ subject_kind: "expense", subject_id: "ex-1", expected_version: 4, paid_by: "tatiana" }));
  });

  it("the bulk bar sets the payer on all picked rows (one command each) and the toast offers «Deshacer»", async () => {
    abrir();
    const tabla = screen.getByRole("table", { name: "Compras y gastos" });
    const cajas = within(tabla).getAllByRole("checkbox", { name: "Elegir esta fila" });
    fireEvent.click(cajas[1]); fireEvent.click(cajas[2]);
    const barra = screen.getByRole("region", { name: "Filas elegidas" });
    expect(barra).toHaveTextContent(/2 filas/);
    fireEvent.click(within(barra).getByRole("button", { name: "Tatiana" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls.map((c) => c[0])).toEqual(["/v2/commands/set-paid-by", "/v2/commands/set-paid-by"]);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Deshacer" }).length).toBeGreaterThan(0));
  });

  it("«¿misma compra?» and «Elegir la venta…» are offered where they apply, and each is one command", async () => {
    abrir();
    const tabla = within(screen.getByRole("table", { name: "Compras y gastos" }));
    fireEvent.click(tabla.getAllByRole("button", { name: "Es la misma compra" })[0]);
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/link-order-document", expect.objectContaining({ supplier_order_id: "so-1", purchase_document_id: "pd-1", kind: "factura" })));
    send.mockClear();
    fireEvent.change(tabla.getByLabelText(/^Elegir la venta de Compra Ficticia/), { target: { value: fixtureSnapshot.ventas[0].caso_id } });
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/allocate-purchase", expect.objectContaining({ purchase_document_id: "pd-1", allocations: [{ opportunity_id: fixtureSnapshot.ventas[0].caso_id, share: 1 }] })));
  });
});

describe("«Quitar este pago»: a payment sent straight to the supplier", () => {
  const secuencia = () => send.mock.calls.map((c) => c[0].replace("/v2/commands/", ""));
  it("from the order's drawer: empties the split, removes the payment with the reason, opens the order again; «Deshacer» puts it all back", async () => {
    montar(<PapelesTab />);
    fireEvent.click(screen.getByRole("button", { name: /^Pedidos a proveedor/ }));
    fireEvent.click(within(screen.getByRole("table", { name: "Pedidos a proveedor" })).getAllByRole("row")[1]);
    const detalle = await screen.findByRole("dialog");
    fireEvent.click(within(detalle).getByRole("button", { name: /Quitar este pago del 03 dic 2026/ }));
    const c = await screen.findByRole("alertdialog");
    fireEvent.change(within(c).getByRole("textbox"), { target: { value: "Se pagó dos veces" } });
    fireEvent.click(within(c).getByRole("checkbox"));
    await act(async () => { fireEvent.click(within(c).getByRole("button", { name: "Quitar este pago" })); });
    await waitFor(() => expect(secuencia()).toEqual(["allocate-partner-transfer", "remove-partner-transfer", "upsert-supplier-order"]));
    expect(send.mock.calls[0][1]).toMatchObject({ transfer_id: "m1", allocations: [] });
    expect(send.mock.calls[1][1]).toMatchObject({ transfer_id: "m1", reason: "Se pagó dos veces" });
    expect(send.mock.calls[2][1]).toMatchObject({ order_id: "so-1", paid_by: null });
    fireEvent.click((await screen.findAllByRole("button", { name: "Deshacer" })).at(-1)!);
    await waitFor(() => expect(secuencia().slice(3)).toEqual(["restore-partner-transfer", "allocate-partner-transfer", "upsert-supplier-order"]));
  });

  it("from the Movimientos row: «Quitar este pago» asks for a reason and sends the same ordered commands", async () => {
    montar(<MovimientosTab />);
    fireEvent.click(within(screen.getByRole("table", { name: /Movimientos de plata/ })).getByRole("button", { name: /^Quitar Pago a proveedor de/ }));
    const c = await screen.findByRole("alertdialog");
    expect(within(c).getByText(/Primero se vacía a qué pedido o gasto se separó/)).toBeInTheDocument();
    fireEvent.change(within(c).getByRole("textbox"), { target: { value: "Pago duplicado" } });
    fireEvent.click(within(c).getByRole("checkbox"));
    await act(async () => { fireEvent.click(within(c).getByRole("button", { name: "Quitar este pago" })); });
    await waitFor(() => expect(secuencia()).toEqual(["allocate-partner-transfer", "remove-partner-transfer", "upsert-supplier-order"]));
    expect(send.mock.calls[1][1]).toMatchObject({ reason: "Pago duplicado" });
  });
});
