import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePanel, PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { CalendarColumn, resetCalendarMemory } from "./CalendarColumn";

let api: ReturnType<typeof usePanel>;
function Harness() {
  api = usePanel();
  return (
    <>
      <CalendarColumn S={api.S} />
      <output data-testid="reg">{JSON.stringify(api.registrar)}</output>
    </>
  );
}
const mount = (edit?: (S: PanelSnapshot) => void) => {
  const S = structuredClone(fixtureSnapshot);
  edit?.(S);
  return render(<PanelProvider initial={S}><Harness /></PanelProvider>);
};
const caja = () => within(screen.getByRole("region", { name: "Caja de la empresa hoy" }));
const row = (k: string) => document.querySelector(`li[data-k="${k}"]`) as HTMLElement;

describe("CalendarColumn", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    window.location.hash = "";
    resetCalendarMemory();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows the company cash in one line with the rule folded, and Sebastián's part apart", () => {
    mount();
    expect(caja().getByText("$ 190.000")).toBeInTheDocument();
    const how = caja().getByRole("button", { name: /¿Cómo se calcula\?/ });
    expect(how).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(/Regla: lo que anotas hoy/)).not.toBeVisible();
    fireEvent.click(how);
    expect(screen.getByText(/Regla: lo que anotas hoy/)).toBeVisible();
    // the verdict is one line; the 90-day line is folded under it
    expect(screen.queryByRole("img", { name: /Caja de la empresa, con IVA, los próximos 90 días/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /No baja de cero/ }));
    expect(screen.getByRole("img", { name: /Caja de la empresa, con IVA, los próximos 90 días/ })).toBeInTheDocument();
  });

  it("lists Atrasado first, then the weeks; a sale row goes to the sale and «+» opens a cobro preset", () => {
    mount();
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles.indexOf("Atrasado")).toBeLessThan(titles.findIndex((t) => /semana/i.test(t ?? "")));
    fireEvent.click(row("e1").querySelectorAll("button")[0]);
    expect(window.location.hash).toBe(`#/finanzas-nuevo/ventas/${fixtureSnapshot.ventas[1].caso_id}`);
    fireEvent.click(within(row("e1")).getByRole("button", { name: /^Registrar:/ }));
    expect(JSON.parse(screen.getByTestId("reg").textContent!)).toMatchObject({ tipo: "cobro", ventaId: fixtureSnapshot.ventas[1].caso_id, monto: 1190000 });
    fireEvent.click(within(row("e2")).getByRole("button", { name: /^Registrar:/ }));
    expect(JSON.parse(screen.getByTestId("reg").textContent!)).toMatchObject({ tipo: "impuesto", eventoId: "e2" });
    fireEvent.click(within(row("e2")).getByRole("button", { name: /Sin fuente|De dónde sale/ }));
    expect(within(row("e2")).getByText(/Fuente:/)).toBeInTheDocument();
  });

  it("has no «+» on a financing due date, and the chips hide rows", () => {
    mount((S) => { S.calendario.eventos[2].direccion = "informativo"; });
    expect(within(row("e3")).queryByRole("button", { name: /^Registrar:/ })).toBeNull();
    const entra = screen.getByRole("button", { name: /Entra/ });
    expect(entra).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(entra);
    expect(entra).toHaveAttribute("aria-pressed", "false");
    expect(row("e1")).toBeNull();
    expect(row("e2")).not.toBeNull();
  });

  it("switches to the month grid and opens a day's rows under it", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Mes" }));
    fireEvent.click(screen.getByRole("button", { name: /^30 de diciembre/ }));
    expect(screen.getByRole("region", { name: /Movimientos del/ })).toHaveTextContent("Saldo de Laboratorio Ficticio");
  });

  it("adds a registered cobro to today's cash and gives it back on undo", async () => {
    // the 450 ms count-up needs animation frames, which starve while the whole suite runs: ask for reduced motion so the figure jumps
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
    mount();
    act(() => api.apply("Cobro", (S: PanelSnapshot) => ({ ...S, movimientos: { ...S.movimientos, caja: [...S.movimientos.caja, { fecha: "2026-12-25", tipo: "cobro", tipo_texto: "Cobro", texto: "x", entra: 500000, sale: 0, saldo_corrido: 0, fecha_estimada: false, fuente: "y", nuevo: true }] } })));
    expect(await caja().findByText("$ 690.000")).toBeInTheDocument(); // the figure counts up for 450 ms
    act(() => api.undo());
    expect(await caja().findByText("$ 190.000")).toBeInTheDocument();
  });
});
