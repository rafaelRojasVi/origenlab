import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Ganancia } from "./MiPlataTiles";
import type { MiPlata } from "./plataApi";

type FE = MiPlata["falta_entregar"];
const step = (key: string, amount_clp: number) => ({ key, label: `etiqueta ${key}`, amount_clp });
const fe = (over: Partial<FE> = {}): FE => ({
  estimado: true, warnings: [], sin_ficha: [], capital_estimado: 300_000,
  steps: [step("capital", 5_000_000), step("ganancia", 900_000), step("gastos", 100_000), step("a_repartir", 800_000), step("mitad", 400_000), step("reembolso", 70_000), step("total", 5_470_000)],
  ...over,
} as FE);

describe("Ganancia", () => {
  it("shows the profit and its split, and never a debt or the capital", () => {
    render(<Ganancia f={fe()} navigate={() => {}} />);
    for (const t of ["$ 900.000", "$ 100.000", "$ 800.000", "$ 400.000"]) expect(screen.getByText(t)).toBeTruthy();
    for (const t of ["$ 5.000.000", "$ 70.000", "$ 5.470.000"]) expect(screen.queryByText(t)).toBeNull();
    expect(screen.queryByText(/Le debes/)).toBeNull();
    expect(screen.getByText("La mitad de cada socio")).toBeTruthy();
    expect(screen.getByText(/Es estimada: \$ 300\.000/)).toBeTruthy();
  });
  it("explains a negative amount to split and puts API warnings in plain words", () => {
    render(<Ganancia f={fe({ capital_estimado: 0, warnings: ["2 gasto(s) sin «pagó con»: restan de la ganancia"], steps: [step("ganancia", 50_000), step("gastos", 90_000), step("a_repartir", -40_000), step("mitad", -20_000)] })} navigate={() => {}} />);
    expect(screen.getByText(/los gastos de la empresa son más que la ganancia cobrada/)).toBeTruthy();
    expect(screen.getByText(/no se sabe quién puso esa plata/)).toBeTruthy();
    expect(screen.queryByText(/estimada/)).toBeNull();
  });
});
