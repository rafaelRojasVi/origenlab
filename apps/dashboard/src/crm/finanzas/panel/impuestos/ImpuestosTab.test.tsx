import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../../ui";
import type { Ctx } from "../shell/acciones";
import { ComoPersona } from "../shell/personaPrueba";
import { loadPanelSnapshot } from "../snapshot/loader";
import { usePanelStore, PanelProvider } from "../shell/store";
import { conImpuestos } from "./datosPrueba";
import { lineasF29 } from "./F29Suma";
import { ImpuestosTab } from "./index";
import { serieIva } from "./ivaSeries";
import { mesesAnotables, mesesAnteriores } from "./mesesView";
import { cuotasDe } from "./Tesoreria";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

beforeEach(() => {
  vi.mocked(loadPanelSnapshot).mockReset().mockImplementation(async () => conImpuestos());
  window.scrollTo = vi.fn();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});

function Sonda() {
  return <output data-testid="registrar">{JSON.stringify(usePanelStore().registrar)}</output>;
}
const montar = () => render(<PanelProvider initial={conImpuestos()}><ImpuestosTab /><Sonda /></PanelProvider>);

describe("pure rules", () => {
  it("marks a month with no F29 row as «falta registrar» and lists months newest first", () => {
    const filas = mesesAnteriores(conImpuestos());
    expect(filas.map((f) => [f.periodo, f.falta])).toEqual([["2026-11", false], ["2026-10", true], ["2026-09", false]]);
  });

  it("lists every month from the first F29 to the last one that can be filed, and the picker adds the current month", () => {
    const S = conImpuestos();
    S.impuestos.periodos_f29 = S.impuestos.periodos_f29.filter((p) => p.periodo !== "2026-11"); // November has no row yet, and today is in December
    expect(mesesAnteriores(S).map((f) => [f.periodo, f.falta])).toEqual([["2026-11", true], ["2026-10", true], ["2026-09", false]]);
    expect(mesesAnotables(S).map((f) => f.periodo)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09"]);
  });

  it("counts paid, late and left instalments", () => {
    const [c1, c2] = conImpuestos().impuestos.convenios;
    expect(cuotasDe(c1)).toEqual({ pagadas: 1, atrasadas: 1, faltan: 2 });
    expect(cuotasDe(c2)).toEqual({ pagadas: 1, atrasadas: 0, faltan: 2 });
  });

  it("sums the next F29 line by line to the data's amount", () => {
    const S = conImpuestos();
    const r = lineasF29(S)!;
    expect(r.suma).toBe(S.impuestos.proximo_f29!.a_pagar);
    expect(r.lineas.map((l) => l.op)).toEqual(["", "−", "−", "+"]);
  });
});

describe("ImpuestosTab", () => {
  it("shows the next obligations and opens the registrar with the amount, date and month", () => {
    montar();
    const primero = screen.getAllByRole("listitem").find((li) => /cuota 3 de 4 del convenio R-1001/.test(li.textContent ?? ""))!;
    expect(within(primero).getByText("$ 20.000")).toBeInTheDocument(); // an instalment is not «con IVA»: it is a tax debt in pesos
    fireEvent.click(within(primero).getByRole("button", { name: "Ya lo pagamos" }));
    expect(JSON.parse(screen.getByTestId("registrar").textContent!)).toEqual({ tipo: "impuesto", eventoId: "cuota:conv-1-q3", fecha: "2026-12-31", monto: 20000 });
  });

  it("keeps the long parts closed and out of the Tab order until opened", () => {
    montar();
    const cierre = screen.getByRole("button", { name: /Meses anteriores/ });
    expect(cierre).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "+ Anotar el F29 de un mes" })).not.toBeInTheDocument(); // hidden = not in the accessibility tree
    fireEvent.click(cierre);
    expect(screen.getByRole("button", { name: "+ Anotar el F29 de un mes" })).toBeInTheDocument();
    expect(screen.getAllByText("falta anotar").length).toBeGreaterThan(0);
  });

  it("«+ Anotar el F29 de un mes» asks WHICH month, any from the first to the current one; a month already noted opens for correction and says so", async () => {
    const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ version: 2 }));
    const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined };
    render(<ComoPersona><PanelProvider initial={conImpuestos()} ctx={ctx}><ImpuestosTab /><Toaster /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByRole("button", { name: /Meses anteriores/ }));
    fireEvent.click(screen.getByRole("button", { name: "+ Anotar el F29 de un mes" }));
    const d = screen.getByRole("dialog", { name: "¿De qué mes es el F29?" });
    const mes = within(d).getByLabelText("Mes") as HTMLSelectElement;
    expect([...mes.options].map((o) => o.value)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09"]);
    expect(within(d).getByRole("option", { name: /septiembre 2026.*ya anotado/ })).toBeInTheDocument();
    expect(within(d).getByRole("option", { name: /octubre 2026.*falta anotar/ })).toBeInTheDocument();
    fireEvent.change(mes, { target: { value: "2026-09" } });
    expect(d).toHaveTextContent("Ya hay un F29 anotado de septiembre 2026: lo que guardes lo reemplaza.");
    fireEvent.click(within(d).getByRole("button", { name: "Seguir" }));
    const f = screen.getByRole("dialog", { name: "F29 de septiembre 2026" });
    expect(f).toHaveTextContent("Ya hay un F29 anotado");
    fireEvent.change(within(f).getByLabelText(/Total del F29/), { target: { value: "100600" } });
    fireEvent.click(within(f).getByRole("button", { name: "Guardar F29" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/record-tax-period", expect.objectContaining({ period: "2026-09", f29_total: 100600 })));
  });

  it("calls out the giro with no agreement and gives each agreement a text alternative", () => {
    montar();
    expect(screen.getByLabelText("Giro sin convenio")).toHaveTextContent("Tesorería no lo tiene en ningún convenio");
    expect(screen.getByLabelText("Giro sin convenio")).toHaveTextContent("$ 452.000 con recargos según Tesorería al 24 dic 2026");
    expect(screen.getByRole("img", { name: "1 cuota pagada, 1 atrasada, 2 por pagar" })).toBeInTheDocument();
  });

  it("never says «sin convenio» about a giro nobody read Tesorería for, and puts both totals side by side with their day", () => {
    montar();
    const g = screen.getByRole("region", { name: /Giro de IVA de septiembre/i });
    expect(within(g).getByText("sin lectura de Tesorería")).toBeInTheDocument();
    expect(within(g).queryByText(/^sin convenio/)).toBeNull();
    expect(g).toHaveTextContent(/no sabemos el total con recargos ni si hay convenio/);
    expect(screen.getByLabelText("Giro 9003 sin lectura de Tesorería")).toHaveTextContent("no sabemos si tiene convenio");
    expect(screen.getByText(/Total con recargos según Tesorería al 24 dic 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Hoy la caja está con Sebastián/)).toBeInTheDocument();
  });

  it("warns on the agreement that has an unpaid instalment, without saying a lapse day as a fact, and lists the tax alerts with their detail folded", () => {
    montar();
    const alerta = screen.getAllByRole("alert").find((a) => /puede caducar/.test(a.textContent ?? ""))!;
    expect(alerta).toHaveTextContent("Con 3 cuotas impagas el convenio caduca");
    expect(alerta).toHaveTextContent("sin verificar");
    const panel = screen.getByRole("region", { name: "Renta de abril: el PPM no la cubre" });
    expect(panel).toHaveTextContent("pagaría ≈ $ 500.000");
    const detalle = within(panel).getByRole("button", { name: /De dónde sale y qué no está verificado/ });
    expect(detalle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("region", { name: /Fin de año/ })).toHaveTextContent("Quedan 3 días");
    expect(document.body.textContent).not.toMatch(/consulta a tu contador/i);
  });

  it("offers the IVA chart as a table too", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Tabla" }));
    expect(screen.getByRole("table", { name: "IVA débito y crédito por mes, en pesos" })).toBeInTheDocument();
  });

  it("«Anotar un convenio» sends record-tgr-agreement with the instalments typed, and says so with «Deshacer»", async () => {
    const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ agreement_id: "agr-9" }));
    const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined };
    render(<ComoPersona><PanelProvider initial={conImpuestos()} ctx={ctx}><ImpuestosTab /><Toaster /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByRole("button", { name: "Anotar un convenio" }));
    const d = screen.getByRole("dialog");
    fireEvent.change(within(d).getByLabelText("Resolución n.º"), { target: { value: "R-77" } });
    fireEvent.change(within(d).getByLabelText("Giros que cubre (folio del SII)"), { target: { value: "9002" } });
    fireEvent.change(within(d).getByLabelText("Total del convenio en pesos"), { target: { value: "60000" } });
    fireEvent.change(within(d).getByLabelText("Cuántas"), { target: { value: "2" } });
    fireEvent.change(within(d).getByLabelText("Primera vence"), { target: { value: "2027-01-31" } });
    fireEvent.change(within(d).getByLabelText("Monto de cada cuota en pesos"), { target: { value: "30000" } });
    fireEvent.click(within(d).getByRole("button", { name: "Armar las cuotas" }));
    expect(within(d).getByRole("list", { name: "Cuotas del convenio" }).children).toHaveLength(2);
    fireEvent.click(within(d).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith("/v2/commands/record-tgr-agreement", expect.objectContaining({ resolution: "R-77", giro_folios: [9002], total_clp: 60000, instalments: [{ number: 1, due_on: "2027-01-31", amount_clp: 30000 }, { number: 2, due_on: "2027-02-28", amount_clp: 30000 }] }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Deshacer" }).length).toBeGreaterThan(0));
  });

  it("an instalment marked paid by mistake goes back with «No estaba pagada»; «Pagada» opens the registrar on that instalment", async () => {
    const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ version: 3 }));
    const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined };
    render(<ComoPersona><PanelProvider initial={conImpuestos()} ctx={ctx}><ImpuestosTab /><Sonda /><Toaster /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByRole("button", { name: /Las 4 cuotas/ }));
    const lista = screen.getByRole("list", { name: "Cuotas del convenio R-1001" });
    fireEvent.click(within(lista).getByRole("button", { name: "La cuota 1 no estaba pagada" }));
    const d = screen.getByRole("alertdialog");
    fireEvent.change(within(d).getByLabelText(/Motivo/), { target: { value: "la marqué por error" } });
    fireEvent.click(within(d).getByRole("checkbox", { name: /Entiendo las consecuencias/ }));
    fireEvent.click(within(d).getByRole("button", { name: "Quitar el pago" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/remove-tgr-instalment-payment", expect.objectContaining({ instalment_id: "conv-1-q1", expected_version: 1, note: "la marqué por error" })));
    fireEvent.click(within(lista).getByRole("button", { name: "Anotar el pago de la cuota 2" }));
    expect(JSON.parse(screen.getByTestId("registrar").textContent!)).toMatchObject({ tipo: "impuesto", eventoId: "cuota:conv-1-q2" });
  });
});

describe("serieIva", () => {
  it("has one point per month: a typed F29 of the open month replaces its projection", () => {
    const S = conImpuestos();
    const abierto = S.impuestos.proximo_f29!.periodo;
    S.impuestos.periodos_f29 = [...S.impuestos.periodos_f29, { ...S.impuestos.periodos_f29[0], periodo: abierto }];
    const meses = serieIva(S).map((x) => x.periodo);
    expect(new Set(meses).size).toBe(meses.length);
  });
});
