import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CajaBlock } from "./CajaBlock";
import type { Caja } from "./plataApi";

let answer: Caja;
vi.mock("./plataApi", () => ({ fetchCaja: () => Promise.resolve(answer) }));

const base: Caja = { desde: "2026-12-01", saldo_inicial: 0, saldo: 604000, por_pagar: 900000, falta: 296000, items: [
  { date: "2026-12-04", kind: "advance", label: "Anticipo · Instituto Ficticio", entra: 1666000, sale: 0, saldo: 1666000, link: null, fecha_estimada: false },
  { date: "2026-12-10", kind: "order", label: "Pago a Proveedor Ficticio", entra: 0, sale: 1062000, saldo: 604000, link: { kind: "supplier_order", id: "o1" }, fecha_estimada: true }] };

beforeEach(() => localStorage.clear());

describe("CajaBlock", () => {
  it("shows the rows, the balance and what is missing to pay", async () => {
    answer = base;
    render(<CajaBlock />);
    expect(await screen.findByText("Anticipo · Instituto Ficticio")).toBeTruthy();
    expect(screen.getByText("04-dic")).toBeTruthy();
    expect(screen.getAllByText("$ 604.000").length).toBe(1);
    expect(screen.getByText("$ 296.000")).toBeTruthy();
    expect(screen.getByText("fecha de la factura")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pago a Proveedor Ficticio" }).getAttribute("href")).toBe("#/finanzas/gastos/o1");
  });
  it("keeps the movements folded until someone opens them, with the balance in view", async () => {
    answer = base;
    render(<CajaBlock />);
    const fold = (await screen.findByText(/Ver los movimientos/)).closest("details") as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.textContent).toContain("Anticipo · Instituto Ficticio");
    expect(fold.textContent).not.toContain("$ 604.000");
  });
  it("starts from the day the accounts start unless the browser stored another", async () => {
    answer = base;
    const { unmount } = render(<CajaBlock inicio="2026-12-02" />);
    expect((screen.getByLabelText(/Desde/) as HTMLInputElement).value).toBe("2026-12-02");
    unmount();
    localStorage.setItem("origenlab.caja", JSON.stringify({ desde: "2026-12-07", saldo: 0 }));
    render(<CajaBlock inicio="2026-12-02" />);
    expect((screen.getByLabelText(/Desde/) as HTMLInputElement).value).toBe("2026-12-07");
  });
  it("says so when nothing moved", async () => {
    answer = { ...base, items: [], saldo: 0, falta: 900000 };
    render(<CajaBlock />);
    expect(await screen.findByText("Sin movimientos desde esa fecha.")).toBeTruthy();
  });
});
