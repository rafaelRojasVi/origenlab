import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PanelProvider, usePanel } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { RegistrarPreset } from "../snapshot/types";
import { elegirRegistrandoComo } from "./registrandoComo";
import { Registrar } from "./Registrar";

/** Opens the drawer with a preset and shows two headline figures so the test can see what saving did. */
function Arnes({ preset }: { preset?: RegistrarPreset }) {
  const { registrarAbrir, S, undo } = usePanel();
  return (
    <>
      <button onClick={() => registrarAbrir(preset)}>abrir</button>
      <button onClick={undo}>deshacer</button>
      <output aria-label="caja">{S.movimientos.resumen.saldo_caja_en_la_base}</output>
      <output aria-label="adelanto">{S.socios.tatiana.adelanto_tomado.clp}</output>
      <Registrar />
    </>
  );
}
const montar = (preset?: RegistrarPreset) => {
  elegirRegistrandoComo("tatiana");
  render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><Arnes preset={preset} /></PanelProvider>);
  fireEvent.click(screen.getByText("abrir"));
};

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

  it("an adelanto: type the amount (formatted as you type), see «Cómo queda», save, and Deshacer brings it all back", () => {
    montar({ tipo: "adelanto" });
    const monto = screen.getByLabelText("Monto");
    fireEvent.change(monto, { target: { value: "150000" } });
    expect(monto).toHaveValue("150.000");
    const strip = screen.getByRole("region", { name: "Cómo queda" });
    expect(within(strip).getByText(/Su mitad cobrada − su adelanto/)).toBeInTheDocument();
    expect(within(strip).getAllByText("− $ 150.000").length).toBeGreaterThan(0); // the cash goes down
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("adelanto")).toHaveTextContent("390000");
    expect(screen.getByLabelText("caja")).toHaveTextContent("40000");
    fireEvent.click(screen.getByText("deshacer"));
    expect(screen.getByLabelText("adelanto")).toHaveTextContent("240000");
    expect(screen.getByLabelText("caja")).toHaveTextContent("190000");
  });

  it("refuses to save without an amount and says what is missing", () => {
    montar({ tipo: "entrega" });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Escribe el monto en pesos.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("a financing preset for an already ceded invoice explains why and never picks another", () => {
    render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><Arnes preset={{ tipo: "factoring", factura: 104 }} /></PanelProvider>);
    fireEvent.click(screen.getByText("abrir"));
    expect(screen.getByText(/La factura 104 ya está cedida/)).toBeInTheDocument();
    expect((screen.getByLabelText("Factura que se cede") as HTMLSelectElement).value).toBe("");
  });

  it("the person typing is a choice: «Registrando como»", () => {
    montar({ tipo: "entrega" });
    fireEvent.change(screen.getByLabelText("Monto"), { target: { value: "1000" } });
    expect(screen.getByText(/^Queda por confirmar por Sebastián/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sebastián", pressed: false }));
    expect(screen.getByText(/^Queda por confirmar por Tatiana/)).toBeInTheDocument();
  });
});
