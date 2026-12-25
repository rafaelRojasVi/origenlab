import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePanelStore, PanelProvider } from "../shell/store";
import { conImpuestos } from "./datosPrueba";
import { lineasF29 } from "./F29Suma";
import { ImpuestosTab } from "./index";
import { mesesAnteriores } from "./mesesView";
import { cuotasDe } from "./Tesoreria";

beforeEach(() => {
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

  it("counts paid, late and left instalments", () => {
    const [c1, c2] = conImpuestos().impuestos.convenios;
    expect(cuotasDe(c1)).toEqual({ pagadas: 1, atrasadas: 1, faltan: 21 });
    expect(cuotasDe(c2)).toEqual({ pagadas: 4, atrasadas: 0, faltan: 19 });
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
    const primero = screen.getAllByRole("listitem").find((li) => /cuotas de los convenios de pago/.test(li.textContent ?? ""))!;
    expect(within(primero).getByText("$ 52.000 con IVA")).toBeInTheDocument();
    fireEvent.click(within(primero).getByRole("button", { name: "Ya lo pagamos" }));
    expect(JSON.parse(screen.getByTestId("registrar").textContent!)).toEqual({ tipo: "impuesto", periodo: "2026-12", fecha: "2026-12-31", monto: 52000 });
  });

  it("keeps the long parts closed and out of the Tab order until opened", () => {
    montar();
    const cierre = screen.getByRole("button", { name: /Meses anteriores/ });
    expect(cierre).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "+ Registrar un F29" })).not.toBeInTheDocument(); // hidden = not in the accessibility tree
    fireEvent.click(cierre);
    expect(screen.getByRole("button", { name: "+ Registrar un F29" })).toBeInTheDocument();
    expect(screen.getAllByText("falta registrar").length).toBeGreaterThan(0);
  });

  it("calls out the giro with no agreement and gives each agreement a text alternative", () => {
    montar();
    expect(screen.getByLabelText("Giro sin convenio")).toHaveTextContent("no tiene convenio de pago");
    expect(screen.getByRole("img", { name: "1 cuota pagada, 1 atrasada, 21 por pagar" })).toBeInTheDocument();
  });

  it("offers the IVA chart as a table too", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Tabla" }));
    expect(screen.getByRole("table", { name: "IVA débito y crédito por mes, en pesos" })).toBeInTheDocument();
  });
});
