import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Fuentes, textoFuente } from "../shell/Fuentes";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import { loadPanelSnapshot } from "../snapshot/loader";
import { ResumenPage } from ".";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
beforeEach(() => { window.scrollTo = vi.fn(); window.location.hash = ""; vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(fixtureSnapshot)); });

describe("«Reparto del mes» y «En qué se fue, por venta»", () => {
  it("both start folded; opening the month shows the API's figures and lists the sale with no cost apart", () => {
    render(<ComoPersona><PanelProvider initial={structuredClone(fixtureSnapshot)}><ResumenPage /></PanelProvider></ComoPersona>);
    const mes = screen.getByRole("button", { name: /Reparto del mes/ });
    const venta = screen.getByRole("button", { name: /En qué se fue, por venta/ });
    expect(mes).toHaveAttribute("aria-expanded", "false");
    expect(venta).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(mes);
    expect(screen.getByLabelText("Mes")).toHaveValue("2026-12");
    expect(screen.getByText(/Sin repartir: Universidad Ejemplo/)).toBeInTheDocument();
    const t = screen.getByRole("table", { name: /Reparto de diciembre de 2026 por venta/ });
    expect(within(t).getAllByText("$ 349.375").length).toBeGreaterThan(0);
    fireEvent.click(venta);
    expect(screen.getByRole("table", { name: "En qué se fue lo cobrado, por venta" })).toBeInTheDocument();
  });
});

describe("De cuándo son los datos", () => {
  it("says who typed the bank balance and when, when the SII was read, and «sin conectar» for DHL", () => {
    const f = fixtureSnapshot.meta.fuentes!;
    expect(f.map(textoFuente)).toEqual([
      "SII (facturas, compras y giros): leído el 24 dic 2026 a las 09:30",
      "Saldo del banco: anotado a mano el 20 dic 2026 por Operadora Uno",
      "DHL (flete): sin conectar",
    ]);
    render(<Fuentes fuentes={[{ clave: "banco", nombre: "Saldo del banco", estado: "sin_dato", leido_el: null, por: null }]} />);
    expect(screen.getByText("Saldo del banco: nadie lo ha anotado")).toBeInTheDocument();
  });
  it("renders nothing for an older API that sends no sources", () => {
    const { container } = render(<Fuentes fuentes={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
