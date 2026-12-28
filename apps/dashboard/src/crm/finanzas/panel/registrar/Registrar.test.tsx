import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../shell/acciones";
import { PanelProvider, cambioDeCifras, usePanel } from "../shell/store";
import { CABEZA_SEBASTIAN, CABEZA_TATIANA, AVISO_IVA_ANTICIPO, PAGO_EMPRESA, PUSO_SEBASTIAN, SOLO_DIA } from "../shell/palabras";
import { estadoF29 } from "../shell/f29";
import { moneyText } from "../kit/Monto";
import type { GastoRow } from "../../nueva/gastosApi";
import { loadPanelSnapshot } from "../snapshot/loader";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { RegistrarPreset } from "../snapshot/types";
import { ComoPersona } from "../shell/personaPrueba";
import { Registrar } from "./Registrar";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

/** Opens the drawer with a preset. */
function Arnes({ preset }: { preset?: RegistrarPreset }) {
  const { registrarAbrir } = usePanel();
  return (
    <>
      <button onClick={() => registrarAbrir(preset)}>abrir</button>
      <Registrar />
    </>
  );
}
/** Commands go to a fake `Ctx`; the reload answers a snapshot where Tatiana's advance grew by what was typed. */
const send = vi.fn(async (_path: string, _body: Record<string, unknown>) => ({ transfer_id: "tr-1", version: 1 }));
const ctx: Ctx = { send, attach: async () => "doc", attachOc: async () => "oc", removeOc: async () => undefined };
const montar = (preset?: RegistrarPreset) => {
  render(<ComoPersona><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}><Arnes preset={preset} /></PanelProvider></ComoPersona>);
  fireEvent.click(screen.getByText("abrir"));
};

beforeEach(() => {
  send.mockClear();
  vi.mocked(loadPanelSnapshot).mockReset().mockResolvedValue(structuredClone(fixtureSnapshot));
});

describe("Registrar", () => {
  it("step 1 offers the eight plain choices and the arrow keys walk them", () => {
    montar();
    const dlg = screen.getByRole("dialog");
    const opciones = within(dlg).getAllByRole("button").filter((b) => b.hasAttribute("data-tipo"));
    expect(opciones.map((b) => b.getAttribute("data-tipo"))).toEqual(["cobro", "pago_proveedor", "gasto", "entrega", "devolucion", "adelanto", "factoring", "impuesto"]);
    expect(within(dlg).getByText("Financiamiento de factura (factoring)")).toBeInTheDocument();
    opciones[0].focus();
    fireEvent.keyDown(opciones[0], { key: "ArrowDown" });
    expect(opciones[1]).toHaveFocus();
    fireEvent.keyDown(opciones[1], { key: "ArrowUp" });
    fireEvent.keyDown(opciones[0], { key: "ArrowUp" });
    expect(opciones[7]).toHaveFocus(); // wraps
  });

  it("an adelanto: the amount formats as you type, there is no «Cómo queda» strip, and saving sends ONE command, reloads and closes", async () => {
    montar({ tipo: "adelanto" });
    const monto = screen.getByLabelText("Monto retirado");
    fireEvent.change(monto, { target: { value: "12000" } });
    expect(monto).toHaveValue("12.000");
    expect(screen.queryByRole("region", { name: "Cómo queda" })).toBeNull(); // the browser no longer computes the result
    fireEvent.click(screen.getByRole("button", { name: /^Guardar el adelanto de \$\s12\.000$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/v2/commands/upsert-partner-transfer", expect.objectContaining({ partner: "tatiana", direction: "out", amount_clp: 12000, paid_to: "empresa" }));
    expect(loadPanelSnapshot).toHaveBeenCalledTimes(1);
  });

  it("«Guardar» is off until the form is valid, and says why and what it will save", () => {
    montar({ tipo: "entrega" });
    const guardar = screen.getByRole("button", { name: "Guardar la entrega" });
    expect(guardar).toBeDisabled();
    expect(screen.getByText(/Todavía no se puede guardar: escribe el monto en pesos\./)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Monto entregado"), { target: { value: "5000" } });
    expect(screen.getByRole("button", { name: /^Guardar la entrega de \$\s5\.000$/ })).toBeEnabled();
    expect(screen.queryByText(/Todavía no se puede guardar/)).toBeNull();
  });

  it("a financing preset for an already ceded invoice explains why and never picks another", () => {
    render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><Arnes preset={{ tipo: "factoring", factura: 104 }} /></PanelProvider>);
    fireEvent.click(screen.getByText("abrir"));
    expect(screen.getByText(/La factura 104 ya está cedida/)).toBeInTheDocument();
    expect((screen.getByLabelText("Factura que se cede") as HTMLSelectElement).value).toBe("");
  });

  it("«Registrando como» is the signed-in person, not a switch; the sentence before saving names who confirms", () => {
    montar({ tipo: "entrega" });
    expect(screen.getByText(/Registrando como:/)).toHaveTextContent("Registrando como: Tatiana Ficticia");
    expect(screen.queryByRole("button", { name: "Sebastián" })).toBeNull();
    const pasara = screen.getByRole("region", { name: "Qué va a pasar" });
    expect(pasara).toHaveTextContent("Lo confirma Sebastián desde su sesión: quien lo anota no puede confirmarlo.");
  });

  it("when the signed-in person is neither partner, the sentence says so and names the partner who confirms, by kind", () => {
    render(<ComoPersona nombre="Administrador Ficticio"><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}><Arnes preset={{ tipo: "entrega" }} /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByText("abrir"));
    expect(screen.getByRole("region", { name: "Qué va a pasar" })).toHaveTextContent("Entraste como Administrador Ficticio, que no es uno de los socios, y no puedes confirmarlo. Lo confirma Tatiana desde su sesión.");
    fireEvent.click(screen.getByRole("button", { name: "Elegir otra cosa" }));
    fireEvent.click(document.querySelector('[data-tipo="adelanto"]')!);
    expect(screen.getByRole("region", { name: "Qué va a pasar" })).toHaveTextContent("Lo confirma Sebastián desde su sesión.");
  });

  it("a sale with an advance already: the form says so, shows it and asks before replacing; nothing is sent until the person agrees", async () => {
    const S = structuredClone(fixtureSnapshot);
    const v = S.ventas.find((x) => x.por_cobrar_con_iva > 0)!;
    v.anticipo = { on: "2026-11-01", clp: 700000 };
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><Arnes preset={{ tipo: "cobro", ventaId: v.caso_id }} /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByText("abrir"));
    fireEvent.change(screen.getByLabelText("Factura"), { target: { value: "" } }); // «un anticipo, aún sin factura»
    expect(screen.getByRole("group", { name: "El anticipo de esta venta" })).toHaveTextContent(/ya tiene un anticipo de \$\s700\.000/);
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: "5000" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Marca «cambiar el anticipo»");
    expect(screen.getByRole("button", { name: /^Guardar el anticipo/ })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/Cambiar el anticipo a/));
    fireEvent.click(screen.getByRole("button", { name: /^Guardar el anticipo de \$\s5\.000$/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/set-case-advance-received", expect.objectContaining({ opportunity_id: v.caso_id, advance_received_clp: 5000 })));
  });
});

/** The form says what saving will do in the SAME words the toast uses afterwards; no figure is invented in the browser. */
describe("Registrar: «Qué va a pasar» before saving", () => {
  const frase = () => screen.getByRole("region", { name: "Qué va a pasar" }).textContent ?? "";
  const abrirTipo = (tipo: string) => fireEvent.click(document.querySelector(`[data-tipo="${tipo}"]`)!);

  it("an adelanto lowers Tatiana's «le queda hoy», leaves the profit and Sebastián alone, and uses the toast's headline words", () => {
    montar({ tipo: "adelanto" });
    expect(frase()).toContain(`Baja «${CABEZA_TATIANA}»`);
    expect(frase()).toContain("No cambia la ganancia de las ventas");
    expect(frase()).toContain(CABEZA_SEBASTIAN);
    const antes = structuredClone(fixtureSnapshot);
    expect(cambioDeCifras(antes, antes)).toContain(CABEZA_TATIANA); // the toast after saving
    expect(cambioDeCifras(antes, antes)).toContain(CABEZA_SEBASTIAN);
  });

  it("a cobro with no sale chosen yet asks for it instead of guessing an advance", () => {
    montar({ tipo: "cobro" });
    expect(frase()).toContain("elige el cliente y la venta");
    expect(frase()).not.toContain("Anticipo recibido");
  });

  it("every choice has a sentence, and none of them states an amount the browser made up", () => {
    montar();
    for (const t of ["cobro", "pago_proveedor", "gasto", "entrega", "devolucion", "adelanto", "factoring", "impuesto"]) {
      abrirTipo(t);
      expect(frase().length, t).toBeGreaterThan(40);
      expect(frase(), t).toContain("Lo ves en");
      fireEvent.click(screen.getByRole("button", { name: "Elegir otra cosa" }));
    }
  });

  it("a cobro for exactly the expected payment shows the API's own split (partner halves, capital, taxes); another amount says the exact split shows on saving", () => {
    const S = structuredClone(fixtureSnapshot);
    const v = S.ventas.find((x) => x.por_cobrar_con_iva > 0 && x.partes_del_cobro?.cabe)!;
    const p = v.partes_del_cobro!;
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><Arnes preset={{ tipo: "cobro", ventaId: v.caso_id }} /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByText("abrir"));
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: String(p.base) } });
    expect(frase()).toMatch(/Se reparte así/);
    expect(frase()).toContain(moneyText(p.tatiana, { base: "con_iva" }));
    expect(frase()).toContain(moneyText(p.capital, { base: "con_iva" }));
    expect(frase()).toContain("El IVA nunca se reparte");
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: String(p.base - 1) } });
    expect(frase()).not.toMatch(/Se reparte así/);
    expect(frase()).toContain("el reparto exacto aparece al guardar");
    expect(frase()).not.toMatch(/\bAPI\b/);
  });

  it("an advance with no invoice warns in one line about the IVA timing", () => {
    const S = structuredClone(fixtureSnapshot);
    const v = S.ventas.find((x) => x.por_cobrar_con_iva > 0)!;
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><Arnes preset={{ tipo: "cobro", ventaId: v.caso_id }} /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByText("abrir"));
    expect(frase()).not.toContain("débito de ese mes");
    fireEvent.change(screen.getByLabelText("Factura"), { target: { value: "" } });
    expect(frase()).toContain("Anticipo recibido");
    expect(frase()).toContain(AVISO_IVA_ANTICIPO);
  });

  it("a gasto comes off the profit once, half each, with nobody reimbursed; honorarios ask for the bruto and the retención, never «con IVA»", async () => {
    montar({ tipo: "gasto" });
    expect(frase()).toContain("mitad cada socio, y nadie lo reembolsa");
    expect(screen.getByLabelText("Monto con IVA")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Qué fue"), { target: { value: "honorarios" } });
    expect(screen.queryByLabelText("Monto con IVA")).toBeNull();
    fireEvent.change(screen.getByLabelText("Monto bruto de la boleta"), { target: { value: "100000" } });
    fireEvent.change(screen.getByLabelText("Retención de la boleta"), { target: { value: "210000" } });
    expect(frase()).toContain("La retención va en el detalle");
    expect(await screen.findByText("La retención no puede ser mayor que el monto bruto.")).toHaveAttribute("id", "r-retencion-error");
    expect(screen.getByRole("button", { name: /^Guardar el gasto/ })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Retención de la boleta"), { target: { value: "15250" } });
    fireEvent.click(screen.getByRole("button", { name: /^Guardar el gasto/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/upsert-expense", expect.objectContaining({ category: "honorarios", amount_clp: 100000, expense_notes: expect.stringMatching(/retención de la boleta: \$\s15\.250/) })));
  });

  it("an amount that cannot be read says so beside its field, in Spanish, and the field points to it; «Guardar» waits", () => {
    montar({ tipo: "devolucion" });
    const monto = screen.getByLabelText("Monto devuelto");
    fireEvent.change(monto, { target: { value: "12,5" } });
    const err = screen.getByText("Los pesos no llevan decimales");
    expect(monto).toHaveAttribute("aria-describedby", expect.stringContaining(err.id));
    expect(monto).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /^Guardar la devolución/ })).toBeDisabled();
  });

  it("Enter saves only when the form is valid", async () => {
    montar({ tipo: "entrega" });
    const monto = screen.getByLabelText("Monto entregado");
    fireEvent.submit(monto.closest("form")!); // what Enter in a field does
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(monto, { target: { value: "5000" } });
    fireEvent.submit(monto.closest("form")!);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("Escape asks before discarding typed data, closes at once when nothing was typed", async () => {
    montar({ tipo: "entrega" });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); // nothing typed
    cleanup();
    montar({ tipo: "entrega" });
    fireEvent.change(screen.getByLabelText("Monto entregado"), { target: { value: "5000" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/Escribiste datos que no se han guardado/)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" }); // Escape on the question = keep editing
    expect(screen.queryByText(/Escribiste datos que no se han guardado/)).toBeNull();
    expect(screen.getByLabelText("Monto entregado")).toHaveValue("5.000");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Descartar lo escrito" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

/** An order or purchase row of the Gastos read, fictional. */
const fila = (id: string, extra: Partial<GastoRow> & { orden?: string } = {}): GastoRow => ({
  id, kind: "caso", date: "2026-12-05", supplier: `Proveedor Demo — pedido ${id}`, description: `Pedido ${id}`, currency: "CLP", neto: 100000, exento: null, iva: 19000, total: 119000, amount_kind: "total",
  case: null, paid_by: null, paid_on: null, paid: null, estado: "por_pagar", group: "caso", estimado: false, pagado_clp: 0, version: 1, source: "supplier_order",
  refs: { supplier_order_id: extra.orden ?? `so-${id}`, purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null }, allocated_clp: 0, pending_clp: 119000, documents: [], ...extra,
}) as GastoRow;

describe("Registrar: «Pago a proveedor»", () => {
  const conFilas = (rows: GastoRow[], pedidos: Array<{ id: string; estimado?: boolean }> = []) => {
    const S = structuredClone(fixtureSnapshot);
    S.salidas.rows = rows;
    S.pedidos.items = rows.filter((r) => r.refs.supplier_order_id).map((r) => ({ ...structuredClone(fixtureSnapshot.pedidos.items[0]), id: r.refs.supplier_order_id as string, version: 3, estimado: pedidos.find((p) => p.id === r.refs.supplier_order_id)?.estimado ?? false }));
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><Arnes preset={{ tipo: "pago_proveedor" }} /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByText("abrir"));
  };
  const frase = () => screen.getByRole("region", { name: "Qué va a pasar" }).textContent ?? "";

  it("says the three cases in plain words, and what each does to «lo que puso» and where it shows", () => {
    conFilas([fila("a")]);
    const grupo = screen.getByRole("radiogroup", { name: "Cómo se pagó" });
    expect(within(grupo).getByRole("radio", { name: /La empresa pagó desde su cuenta/ })).toBeInTheDocument();
    expect(within(grupo).getByRole("radio", { name: /Sebastián pagó con su propia plata/ })).toHaveAttribute("aria-checked", "true");
    expect(within(grupo).getByRole("radio", { name: /Todavía no se pagó/ })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Proveedor Demo/));
    expect(frase()).toContain(PUSO_SEBASTIAN);
    expect(frase()).toContain("«probado»");
    expect(frase()).toContain("Movimientos, lista «Pagos a proveedor»");
    fireEvent.click(within(grupo).getByRole("radio", { name: /La empresa pagó desde su cuenta/ }));
    expect(frase()).toContain(PAGO_EMPRESA);
    fireEvent.click(within(grupo).getByRole("radio", { name: /Todavía no se pagó/ }));
    expect(frase()).toContain(SOLO_DIA);
    expect(frase()).toContain("Pedidos a proveedor");
    expect(frase()).not.toContain("Entregas");
  });

  it("an estimated cost is not offered as something to pay", () => {
    conFilas([fila("a"), fila("est", { estimado: true }), fila("b", { orden: "so-pedido-estimado" })], [{ id: "so-pedido-estimado", estimado: true }]);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByText(/Proveedor Demo — pedido a|pedido a/i)).toBeInTheDocument();
  });

  it("«todavía no se pagó» saves only the assumed day (a future one is allowed), never a payment", async () => {
    conFilas([fila("a")]);
    fireEvent.click(screen.getByRole("radio", { name: /Todavía no se pagó/ }));
    expect(screen.queryByLabelText("Monto con IVA")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Proveedor Demo/));
    fireEvent.change(screen.getByLabelText("Día en que se pagará"), { target: { value: "15-01-2027" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar el día de pago" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/set-assumed-pay-on", expect.objectContaining({ order_id: "so-a", expected_version: 3, assumed_pay_on: "2027-01-15" })));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("the company paying from its account saves a row payment by Tatiana, with no entrega of Sebastián", async () => {
    conFilas([fila("a")]);
    fireEvent.click(screen.getByRole("radio", { name: /La empresa pagó desde su cuenta/ }));
    fireEvent.click(screen.getByLabelText(/Proveedor Demo/));
    fireEvent.click(screen.getByRole("button", { name: /^Guardar el pago a proveedor de/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/add-row-payment", expect.objectContaining({ paid_by: "tatiana" })));
    expect(send).not.toHaveBeenCalledWith("/v2/commands/pay-orders-by-partner", expect.anything());
  });
});

describe("Registrar: «Impuesto»", () => {
  it("a convenio instalment can be registered as paid, with the warning about the three unpaid ones", async () => {
    const S = structuredClone(fixtureSnapshot);
    S.impuestos.convenios = [{ id: "cv-1", resolucion: "Res. ficticia 1", acordado_el: "2026-10-01", giros: [1], total_clp: 330000, con_condonacion: false, nota: null, pagadas: 0, atrasadas: 1, por_pagar: 1, monto_pagado: 0, monto_atrasado: 10000, monto_que_falta: 20000, cuota: 10000, impagas: 1, impaga_detalle: null, proxima: "2026-11-30", proxima_n: 1, ultima: "2026-12-31", fuente: "f",
      cuotas: [{ id: "q-1", version: 4, numero: 1, vence: "2026-11-30", monto: 10000, pagada_el: null, pagado: null, estado: "atrasada" }, { id: "q-2", version: 1, numero: 2, vence: "2026-12-31", monto: 10000, pagada_el: null, pagado: null, estado: "por_pagar" }] }];
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><Arnes preset={{ tipo: "impuesto" }} /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByText("abrir"));
    fireEvent.change(screen.getByLabelText("Qué se pagó"), { target: { value: "cuota:q-1" } });
    expect(screen.getByLabelText("Monto pagado")).toHaveValue("10.000");
    const frase = screen.getByRole("region", { name: "Qué va a pasar" }).textContent ?? "";
    expect(frase).toContain("cuota 1 del convenio Res. ficticia 1");
    expect(frase).toContain("con 3 impagas Tesorería lo da por caducado");
    fireEvent.click(screen.getByRole("button", { name: /^Guardar el pago del impuesto/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/record-tgr-instalment-payment", expect.objectContaining({ instalment_id: "q-1", paid_amount_clp: 10000 })));
  });
});

describe("estadoF29", () => {
  it("a month with its F29 recorded is filed; one with no row is not, and the text says what is not verified", () => {
    expect(estadoF29(fixtureSnapshot, "2026-11").presentado).toBe(true);
    expect(estadoF29(fixtureSnapshot, "2026-11").texto).toContain("no está verificado");
    const sin = estadoF29(fixtureSnapshot, "2026-12");
    expect(sin.presentado).toBe(false);
    expect(sin.texto).toContain("antes de presentar el F29");
  });
});
