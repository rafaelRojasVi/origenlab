/** The money box, the date box, the labels and the one-flow «Entrega» of «Registrar», typed the way a person does (fictional data only). */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GastoRow } from "../../nueva/gastosApi";
import type { Ctx } from "../shell/acciones";
import { PanelProvider, usePanel } from "../shell/store";
import { ComoPersona } from "../shell/personaPrueba";
import { loadPanelSnapshot } from "../snapshot/loader";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { RegistrarPreset } from "../snapshot/types";
import { fetchJsonGet } from "../../../../api/operatorClient";
import { EnteroInput } from "../kit/EnteroInput";
import { MontoInput } from "../kit/MontoInput";
import { Registrar } from "./Registrar";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
vi.mock("../../../../api/operatorClient", async (orig) => ({ ...(await orig<typeof import("../../../../api/operatorClient")>()), fetchJsonGet: vi.fn() }));
const send = vi.fn(async (_path: string, _body: Record<string, unknown>) => ({ transfer_id: "tr-1", version: 1 }));
const ctx: Ctx = { send, attach: async () => "doc", attachOc: async () => "oc", removeOc: async () => undefined };
function Arnes({ preset }: { preset?: RegistrarPreset }) {
  const { registrarAbrir } = usePanel();
  return <><button onClick={() => registrarAbrir(preset)}>abrir</button><Registrar /></>;
}
const montar = (preset: RegistrarPreset, S = structuredClone(fixtureSnapshot)) => {
  render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><Arnes preset={preset} /></PanelProvider></ComoPersona>);
  fireEvent.click(screen.getByText("abrir"));
};
beforeEach(() => { send.mockClear(); vi.mocked(loadPanelSnapshot).mockReset().mockResolvedValue(structuredClone(fixtureSnapshot)); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const CASOS: Array<[string, string, string | null]> = [
  ["1.500.000", "1.500.000", null],
  ["1500000", "1.500.000", null],
  ["12,5", "12,5", "Los pesos no llevan decimales"],
  ["1.5", "1.5", "¿Quisiste decir 1.500 o 15? Escribe el monto completo"],
  ["-5000", "-5000", "El monto va sin signo; para una salida elige el tipo de movimiento"],
  ["1234567890123", "1.234.567.890.123", "El monto tiene demasiados dígitos (máximo 12)"],
  ["$ 2.000 CLP", "2.000", null],
  ["0", "0", "El monto debe ser mayor que cero"],
];
describe("the money box, typed into three different forms", () => {
  it.each([["adelanto", "Monto retirado"], ["devolucion", "Monto devuelto"], ["entrega", "Monto entregado"]] as const)("%s: every case reads or refuses the same way", (tipo, etiqueta) => {
    montar({ tipo });
    const caja = screen.getByLabelText(etiqueta);
    for (const [escrito, visto, mensaje] of CASOS) {
      fireEvent.change(caja, { target: { value: "" } });
      fireEvent.change(caja, { target: { value: escrito } });
      expect(caja, `${tipo} «${escrito}»`).toHaveValue(visto);
      if (mensaje) { expect(screen.getByRole("alert")).toHaveTextContent(mensaje); expect(screen.getByRole("button", { name: /^Guardar/ })).toBeDisabled(); } else expect(screen.queryByRole("alert")).toBeNull();
    }
  });
  it("typing digit by digit regroups; typing «1.5» one key at a time is refused, never turned into 15", () => {
    montar({ tipo: "entrega" });
    const caja = screen.getByLabelText("Monto entregado");
    for (const [t, v] of [["1", "1"], ["15", "15"], ["150", "150"], ["1500", "1.500"], ["1.5000", "15.000"]]) { fireEvent.change(caja, { target: { value: t } }); expect(caja).toHaveValue(v); }
    fireEvent.change(caja, { target: { value: "" } });
    for (const t of ["1", "1.", "1.5"]) fireEvent.change(caja, { target: { value: t } });
    expect(caja).toHaveValue("1.5");
    expect(screen.getByRole("alert")).toHaveTextContent("¿Quisiste decir 1.500 o 15?");
    fireEvent.change(caja, { target: { value: "1.50" } }); fireEvent.change(caja, { target: { value: "1.500" } });
    expect(caja).toHaveValue("1.500");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("key by key, a sign or a decimal comma is kept where it was typed (the text is not rewritten under the person)", () => {
    montar({ tipo: "entrega" });
    const caja = screen.getByLabelText("Monto entregado");
    for (const t of ["-", "-5", "-50", "-500", "-5000"]) fireEvent.change(caja, { target: { value: t } });
    expect(caja).toHaveValue("-5000");
    expect(screen.getByRole("alert")).toHaveTextContent("El monto va sin signo");
    fireEvent.change(caja, { target: { value: "" } });
    for (const t of ["1", "12", "12,", "12,5"]) fireEvent.change(caja, { target: { value: t } });
    expect(caja).toHaveValue("12,5");
    expect(screen.getByRole("alert")).toHaveTextContent("Los pesos no llevan decimales");
  });
  it("a prefilled value shows its separators («Corregir» with 2468135)", () => {
    const Corregir = () => { const [v, setV] = useState(2468135); return <MontoInput id="x" label="Monto" value={v} onChange={setV} />; };
    render(<Corregir />);
    expect(screen.getByLabelText("Monto")).toHaveValue("2.468.135");
  });
  it("where zero means «quitar» the box says so before saving", () => {
    const Quitar = () => { const [v, setV] = useState(500); return <MontoInput id="x" label="Estimación" value={v} onChange={setV} ceroSignifica="Con 0 se quita la estimación" />; };
    render(<Quitar />);
    fireEvent.change(screen.getByLabelText("Estimación"), { target: { value: "0" } });
    expect(screen.getByRole("status")).toHaveTextContent("Con 0 se quita la estimación");
  });
  it("dollars take the decimal comma: 5.776,91 → 5776.91", () => {
    const Dolares = () => { const [v, setV] = useState(0); return <><MontoInput id="x" label="Dólares" moneda="US$" decimales={2} value={v} onChange={setV} /><output>{v}</output></>; };
    render(<Dolares />);
    fireEvent.change(screen.getByLabelText("Dólares"), { target: { value: "5.776,91" } });
    expect(screen.getByRole("status", { hidden: true })).toHaveTextContent("5776.91");
  });
});

describe("the date box", () => {
  it("a day far from today asks «¿Seguro?» in words and «Guardar» waits for the tick", () => {
    montar({ tipo: "adelanto" });
    fireEvent.change(screen.getByLabelText("Monto retirado"), { target: { value: "5000" } });
    expect(screen.getByRole("button", { name: /^Guardar el adelanto/ })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Fecha del adelanto"), { target: { value: "01-01-1999" } });
    expect(screen.getByText(/¿Seguro\? 1 de enero de 1999/)).toBeInTheDocument();
    expect(screen.queryByText(/1999-01-01/)).toBeNull(); // never ISO text
    expect(screen.getByRole("button", { name: /^Guardar el adelanto/ })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Sí, es esa fecha/));
    expect(screen.getByRole("button", { name: /^Guardar el adelanto/ })).toBeEnabled();
  });
  it("a day before the accounts start says what that means for the partners' figures", () => {
    montar({ tipo: "entrega" });
    fireEvent.change(screen.getByLabelText("Fecha de la entrega"), { target: { value: "20-11-2026" } });
    expect(screen.getByRole("note")).toHaveTextContent("Es antes del 1 de diciembre de 2026, cuando empiezan las cuentas de los socios: la entrega queda guardado, pero no entra en las cifras de Tatiana ni de Sebastián.");
  });
  it("«10122026» becomes 10-12-2026; a day that does not exist is refused", () => {
    montar({ tipo: "entrega" });
    const f = screen.getByLabelText("Fecha de la entrega");
    fireEvent.change(f, { target: { value: "10122026" } });
    expect(f).toHaveValue("10-12-2026");
    fireEvent.change(f, { target: { value: "31-02-2026" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Escribe un día real");
  });
});

describe("labels and required marks", () => {
  it("cobro and gasto have a visible label above every blank, and the required ones are marked", () => {
    montar({ tipo: "gasto" });
    for (const t of ["Fecha del gasto", "Qué fue", "Quién lo pagó", "Monto con IVA", "Detalle (opcional)"]) expect(document.querySelector(`label[for]`) && [...document.querySelectorAll("label")].some((l) => l.textContent?.startsWith(t)), t).toBe(true);
    expect(screen.getAllByText("(obligatorio)").length).toBeGreaterThanOrEqual(4);
    cleanup();
    montar({ tipo: "cobro" });
    for (const t of ["Fecha del cobro", "Cliente", "Venta", "Monto cobrado, con IVA"]) expect([...document.querySelectorAll("label")].some((l) => l.textContent?.startsWith(t)), t).toBe(true);
  });
});

const fila = (id: string, total: number, extra: Partial<GastoRow> = {}): GastoRow => ({
  id, kind: "caso", date: "2026-12-05", supplier: `Proveedor Demo — pedido ${id}`, description: `Pedido ${id}`, currency: "CLP", neto: total, exento: null, iva: 0, total, amount_kind: "total",
  case: null, paid_by: null, paid_on: null, paid: null, estado: "por_pagar", group: "caso", estimado: false, pagado_clp: 0, version: 1, source: "supplier_order",
  refs: { supplier_order_id: `so-${id}`, purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null }, allocated_clp: 0, pending_clp: total, documents: [], ...extra,
}) as GastoRow;

describe("«Entrega de Sebastián» in one flow", () => {
  it("amount, purchases ticked, ONE save: the entrega and its split go together", async () => {
    const S = structuredClone(fixtureSnapshot);
    S.salidas.rows = [fila("a", 60000), fila("b", 70000, { refs: { supplier_order_id: null, purchase_document_ids: ["pd-1"], expense_id: null, tax_giro_id: null, transfer_id: null }, source: "sii" })];
    S.pedidos.items = [{ ...structuredClone(fixtureSnapshot.pedidos.items[0]), id: "so-a", version: 3, estimado: false }];
    montar({ tipo: "entrega" }, S);
    fireEvent.change(screen.getByLabelText("Monto entregado"), { target: { value: "100000" } });
    for (const c of screen.getAllByRole("checkbox")) fireEvent.click(c);
    expect(screen.getByText(/Se separa así: \$\s60\.000 a .*pedido a; \$\s40\.000 a .*pedido b/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Guardar la entrega de \$\s100\.000$/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[0][0]).toBe("/v2/commands/upsert-partner-transfer");
    expect(send.mock.calls[1][0]).toBe("/v2/commands/allocate-partner-transfer");
    expect(send.mock.calls[1][1]).toMatchObject({ allocations: [{ amount_clp: 60000, supplier_order_id: "so-a" }, { amount_clp: 40000, purchase_document_id: "pd-1" }] });
  });
});

describe("the Registrar button on a phone", () => {
  it("stays at the bottom of the screen, above the safe area, and opens the same drawer", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 767px"), addEventListener: () => undefined, removeEventListener: () => undefined }));
    render(<ComoPersona><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}><Registrar /></PanelProvider></ComoPersona>);
    const b = screen.getByRole("button", { name: "Registrar" });
    expect(b.parentElement?.className).toMatch(/fixed.*bottom-0.*safe-area-inset-bottom/);
    fireEvent.click(b);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("«Qué va a pasar» of a cobro with the exact split from the API", () => {
  const abrir = () => {
    const S = structuredClone(fixtureSnapshot);
    const v = S.ventas.find((x) => x.por_cobrar_con_iva > 0)!;
    montar({ tipo: "cobro", ventaId: v.caso_id }, S);
    return v;
  };
  const frase = () => screen.getByRole("region", { name: "Qué va a pasar" }).textContent ?? "";
  it("shows «calculando…», then the exact figures for the amount typed", async () => {
    vi.mocked(fetchJsonGet).mockResolvedValue({ caso_id: "x", monto: 12345, partes: { tatiana: 1000, sebastian: 2000, impuestos: 3000, capital: 4000 }, estimado: false, falta_cobrar_antes: 52000, falta_cobrar_despues: 39655, pasa_de_lo_que_falta: false, texto: "t" });
    abrir();
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: "12345" } });
    expect(frase()).toContain("Calculando el reparto exacto");
    await waitFor(() => expect(frase()).toMatch(/Se reparte así: \$\s1\.000 con IVA a Tatiana, \$\s2\.000 con IVA a Sebastián/));
    expect(frase()).toMatch(/Después de este cobro faltan \$\s39\.655 con IVA por cobrar/);
    expect(frase()).not.toContain("Calculando");
    expect(vi.mocked(fetchJsonGet).mock.calls.at(-1)?.[0]).toMatch(/\/reparto\?monto=12345$/);
  });
  it("the real endpoint sends texto: null when it has the split: the figures still show (W8)", async () => {
    vi.mocked(fetchJsonGet).mockResolvedValue({ caso_id: "x", monto: 100000, partes: { tatiana: 12618, sebastian: 12618, impuestos: 16071, capital: 58693 }, estimado: true, falta_cobrar_antes: 919275, falta_cobrar_despues: 819275, pasa_de_lo_que_falta: false, texto: null, fuente: "la ganancia de la venta" });
    abrir();
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: "100000" } });
    await waitFor(() => expect(frase()).toMatch(/Se reparte así \(aproximado[^:]*\): \$\s12\.618 con IVA a Tatiana/));
  });
  it("when the call fails the plain sentence stays and nothing says «calculando»", async () => {
    vi.mocked(fetchJsonGet).mockRejectedValue(new Error("sin red"));
    abrir();
    fireEvent.change(screen.getByLabelText("Monto cobrado, con IVA"), { target: { value: "12345" } });
    await waitFor(() => expect(frase()).not.toContain("Calculando"));
    expect(frase()).toContain("el reparto exacto aparece al guardar");
  });
});

describe("«Pago a proveedor» reads the API's list of what can be paid", () => {
  it("offers only the rows named by `pagables` when it came", () => {
    const S = structuredClone(fixtureSnapshot);
    S.salidas.rows = [fila("a", 60000), fila("b", 70000)];
    S.pedidos.items = ["a", "b"].map((i) => ({ ...structuredClone(fixtureSnapshot.pedidos.items[0]), id: `so-${i}`, version: 3, estimado: false }));
    S.pagables = { items: [{ id: "b", tipo: "pedido", proveedor: "Proveedor Demo", descripcion: null, fecha: null, caso_id: null, cliente_corto: null, moneda: "CLP", monto_original: 70000, total_con_iva: 70000, pagado_clp: 0, falta_clp: 70000, supplier_order_id: "so-b", purchase_document_id: null }], total_con_iva: 70000, n: 1, por_confirmar_fecha: [], por_confirmar_fecha_total: 0, nota: "" } as unknown as typeof S.pagables;
    montar({ tipo: "pago_proveedor" }, S);
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: /pedido b/ })).toBeInTheDocument();
  });
});

describe("the instalment count", () => {
  it("takes a whole number from 1 to 48 and says what is wrong as it is typed", () => {
    const Cuotas = () => { const [n, setN] = useState(0); return <><EnteroInput id="n" label="Cuántas cuotas" value={n} onChange={setN} /><output>{n}</output></>; };
    render(<Cuotas />);
    const caja = screen.getByLabelText("Cuántas cuotas");
    for (const t of ["-3", "9999", "2,5", "0"]) { fireEvent.change(caja, { target: { value: t } }); expect(screen.getByRole("alert")).toHaveTextContent("Escribe un número entero entre 1 y 48"); expect(screen.getByRole("status", { hidden: true })).toHaveTextContent("0"); }
    fireEvent.change(caja, { target: { value: "12" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status", { hidden: true })).toHaveTextContent("12");
  });
});
