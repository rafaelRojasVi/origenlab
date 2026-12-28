import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../../ui";
import type { Ctx } from "../shell/acciones";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import { loadPanelSnapshot } from "../snapshot/loader";
import { conImpuestos } from "./datosPrueba";
import { ImpuestosTab } from "./index";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

const send = vi.fn(async (_p: string, _b: Record<string, unknown>): Promise<Record<string, unknown>> => ({ version: 7, tax_period_id: "tp-1" }));
const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined };
const montar = () => render(<ComoPersona><PanelProvider initial={conImpuestos()} ctx={ctx}><ImpuestosTab /><Toaster /></PanelProvider></ComoPersona>);
const confirmar = (motivo: string, boton: string) => {
  const d = screen.getByRole("alertdialog");
  fireEvent.change(within(d).getByLabelText(/Motivo/), { target: { value: motivo } });
  fireEvent.click(within(d).getByRole("checkbox"));
  return act(async () => { fireEvent.click(within(d).getByRole("button", { name: boton })); });
};

beforeEach(() => {
  send.mockClear();
  window.scrollTo = vi.fn();
  vi.mocked(loadPanelSnapshot).mockReset().mockImplementation(async () => conImpuestos());
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});

describe("«Anotar el F29» de cualquier mes", () => {
  it("a month with no row says «falta anotar»; the sheet creates it with the total, the PPM rate and the payment, without a version", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Meses anteriores/ }));
    expect(screen.getAllByText("falta anotar").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /^Anotar el F29 de octubre/i })[0]);
    const d = screen.getByRole("dialog");
    expect(d).toHaveTextContent("Todavía no hay un F29 anotado de este mes.");
    fireEvent.change(within(d).getByLabelText(/Total del F29/), { target: { value: "50000" } });
    fireEvent.change(within(d).getByLabelText("PPM, tasa (%)"), { target: { value: "0,125" } });
    await act(async () => { fireEvent.click(within(d).getByRole("button", { name: "Guardar F29" })); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith("/v2/commands/record-tax-period", expect.objectContaining({ period: "2026-10", f29_total: 50000, ppm_rate: 0.00125 }));
    expect(send.mock.calls[0][1]).not.toHaveProperty("expected_version");
  });

  it("a month that has a row opens with its values and is corrected at its version", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Meses anteriores/ }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Corregir el F29 de septiembre/i })[0]);
    const d = screen.getByRole("dialog");
    expect(within(d).getByLabelText(/Total del F29/)).toHaveValue("100500");
    fireEvent.change(within(d).getByLabelText(/Total del F29/), { target: { value: "101000" } });
    await act(async () => { fireEvent.click(within(d).getByRole("button", { name: "Guardar F29" })); });
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][1]).toMatchObject({ period: "2026-09", expected_version: 2, f29_total: 101000 });
  });
});

describe("«Quitar este F29»", () => {
  it("opens from the month, asks for the reason, says the payment goes too, sends remove-tax-period, and «Deshacer» notes it again", async () => {
    send.mockImplementationOnce(async () => ({ version: 2, before: { vat_debit: 190000, vat_credit: 114000, carried_credit: 0, ppm_rate: 0.00125, ppm_amount: 1250, f29_total: 77250, paid_on: "2026-12-12", paid_amount: 77250 } }));
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Meses anteriores/ }));
    fireEvent.click(screen.getAllByText(/noviembre 2026/i)[0]);
    fireEvent.click(screen.getByRole("button", { name: "Quitar este F29" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/pago anotado.*también se quita|también se quita.*pago/i);
    await confirmar("lo anoté por error", "Quitar el F29");
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/remove-tax-period", expect.objectContaining({ period: "2026-11", expected_version: 1, clear_payment: true, note: "lo anoté por error" })));
    fireEvent.click((await screen.findAllByRole("button", { name: "Deshacer" })).at(-1)!);
    await waitFor(() => expect(send).toHaveBeenLastCalledWith("/v2/commands/record-tax-period", expect.objectContaining({ period: "2026-11", expected_version: 2, f29_total: 77250, paid_amount: 77250 })));
  });
  it("a month the API calls not noted (`anotado: false`) is «falta anotar» and offers no «Quitar»", () => {
    const S = conImpuestos();
    S.impuestos.periodos_f29[1] = { ...S.impuestos.periodos_f29[1], anotado: false };
    vi.mocked(loadPanelSnapshot).mockImplementation(async () => S);
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><ImpuestosTab /><Toaster /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByRole("button", { name: /Meses anteriores/ }));
    expect(screen.getAllByRole("button", { name: /^Anotar el F29 de noviembre/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Quitar este F29" })).toBeNull();
  });
});

describe("Giros y convenios", () => {
  it("each SII giro says when it was issued, when it falls due, its state, whether an agreement typed here covers it, and has its files", () => {
    montar();
    const g = screen.getByRole("region", { name: /Giro de IVA de agosto/i });
    expect(g).toHaveTextContent(/emitido el .*venció el .*estado en el SII: Vencido/);
    expect(within(g).getByText("vencido")).toBeInTheDocument();
    expect(within(g).getByText(/^sin convenio \(Tesorería/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Giro de IVA de julio/i })).toHaveTextContent(/convenio R-1001/);
    expect(within(g).getByRole("button", { name: /Adjuntar|Archivos|Sin archivo/i })).toBeInTheDocument();
  });

  it("«Quitar este convenio» asks for the reason, sends remove-tgr-agreement with it, and «Deshacer» records the agreement again", async () => {
    montar();
    fireEvent.click(screen.getAllByRole("button", { name: "Quitar este convenio" })[0]);
    await confirmar("era de otra empresa", "Quitar el convenio");
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/remove-tgr-agreement", expect.objectContaining({ agreement_id: "conv-1", note: "era de otra empresa" })));
    fireEvent.click((await screen.findAllByRole("button", { name: "Deshacer" })).at(-1)!);
    await waitFor(() => expect(send.mock.calls.map((c) => c[0].replace("/v2/commands/", ""))).toEqual(["remove-tgr-agreement", "record-tgr-agreement"]));
  });
});

describe("«Anotar lo que dice Tesorería»", () => {
  it("lists the overdue giros, sends only the ones with a total and the day it was read", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Anotar lo que dice Tesorería" }));
    const d = screen.getByRole("dialog");
    const cajas = within(d).getAllByLabelText(/^Total del giro \d+/);
    expect(cajas.length).toBeGreaterThan(0);
    await act(async () => { fireEvent.click(within(d).getByRole("button", { name: "Guardar" })); });
    expect(within(d).getByRole("alert")).toHaveTextContent("al menos un giro"); // nothing typed: nothing sent
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(cajas[0], { target: { value: "270000" } });
    await act(async () => { fireEvent.click(within(d).getByRole("button", { name: "Guardar" })); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const [ruta, cuerpo] = send.mock.calls[0];
    expect(ruta).toBe("/v2/commands/record-tgr-giro-totals");
    expect(cuerpo).toMatchObject({ read_on: conImpuestos().meta.fecha_datos, giros: [{ total_clp: 270000 }] });
    expect((cuerpo.giros as unknown[]).length).toBe(1);
  });
});
