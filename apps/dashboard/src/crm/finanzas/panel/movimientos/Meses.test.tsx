import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../../ui";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { MovimientosTab } from ".";
import { porMes, unidades } from "./movimientosModelo";
import { FILAS_POR_TANDA } from "./Mes";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

/** The fixture plus one old cash row (November) and many December rows, all fictional. */
function snap(extra = 0): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  const base = S.movimientos.caja[0];
  S.movimientos.caja.push({ ...base, fecha: "2026-11-20", texto: "Cobro antiguo de Cliente Viejo ID TEF_IPE000000000009 Archivo origenlab-sii/x/banco.json", entra: 50_000, sale: 0, saldo_corrido: -400_000, sujeto: null });
  for (let i = 0; i < extra; i++) S.movimientos.caja.push({ ...base, fecha: `2026-12-${String(1 + (i % 9)).padStart(2, "0")}`, texto: `Cobro de prueba ${i}`, entra: 1000 + i, sale: 0, saldo_corrido: 1000, sujeto: null });
  return S;
}
const montar = (S: PanelSnapshot) => render(<ComoPersona><PanelProvider initial={S}><MovimientosTab /><Toaster /></PanelProvider></ComoPersona>);

beforeEach(() => {
  window.scrollTo = vi.fn();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});

describe("Movimientos by month", () => {
  it("groups by month with a count and the totals on each", () => {
    const meses = porMes(unidades(snap()));
    expect(meses.map((m) => m.mes)).toEqual(["2026-12", "2026-11"]);
    expect(meses[1]).toMatchObject({ n: 1, entro: 50_000 });
    expect(meses[0].filas.length).toBe(meses[0].n);
  });

  it("opens the newest month and folds the older one with its count and total on the fold", () => {
    montar(snap());
    const nov = screen.getByRole("button", { name: /noviembre/i });
    expect(nov).toHaveAttribute("aria-expanded", "false");
    expect(nov).toHaveTextContent(/1 movimiento · entró \$\s?50\.000/);
    expect(screen.getByRole("button", { name: /^diciembre/i })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText(/Cobro antiguo/)).toBeNull(); // folded rows are not on the page
    fireEvent.click(nov);
    expect(screen.getAllByText(/Cobro antiguo/).length).toBeGreaterThan(0);
  });

  it("a search opens the folded month that has the match", () => {
    montar(snap());
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "cliente viejo" } });
    expect(screen.getAllByText(/Cobro antiguo/).length).toBeGreaterThan(0);
  });

  it("shows the bank's reference only inside the opened detail, never a file path", () => {
    montar(snap());
    fireEvent.click(screen.getByRole("button", { name: /noviembre/i }));
    expect(screen.queryByText(/origenlab-sii|Archivo /)).toBeNull();
    expect(screen.queryByText(/TEF_IPE000000000009/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /ver detalle/ })[0]);
    expect(screen.getAllByText("Referencia del banco: TEF_IPE000000000009").length).toBeGreaterThan(0);
  });

  it("a negative cash balance says why", () => {
    montar(snap());
    fireEvent.click(screen.getByRole("button", { name: /noviembre/i }));
    expect(screen.getAllByText(/negativa: solo suma lo anotado desde el 1 dic, no es la caja que muestra el banco/).length).toBeGreaterThan(0);
  });

  it("caps a long month at one batch and «Ver más» shows the rest", () => {
    montar(snap(30));
    const dic = within(screen.getByRole("region", { name: /diciembre/i }));
    const antes = dic.getAllByRole("row").length;
    fireEvent.click(dic.getByRole("button", { name: /^Ver \d+ más/ }));
    expect(dic.getAllByRole("row").length).toBeGreaterThan(antes);
    expect(FILAS_POR_TANDA).toBe(20);
  });

  it("says how many rows the cap hides, and a search shows every match whatever the cap", () => {
    montar(snap(30));
    const dic = within(screen.getByRole("region", { name: /diciembre/i }));
    expect(dic.getByRole("status")).toHaveTextContent(/faltan \d+/);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Cobro de prueba" } });
    const filas = within(screen.getByRole("region", { name: /diciembre/i })).getAllByRole("row").length;
    expect(filas).toBeGreaterThan(FILAS_POR_TANDA + 5);
    expect(within(screen.getByRole("region", { name: /diciembre/i })).queryByRole("status")).toBeNull();
  });
});
