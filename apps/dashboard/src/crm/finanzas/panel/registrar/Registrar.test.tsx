import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../shell/acciones";
import { PanelProvider, usePanel } from "../shell/store";
import { loadPanelSnapshot } from "../snapshot/loader";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { RegistrarPreset } from "../snapshot/types";
import { elegirRegistrandoComo } from "./registrandoComo";
import { Registrar } from "./Registrar";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

/** Opens the drawer with a preset. */
function Arnes({ preset }: { preset?: RegistrarPreset }) {
  const { registrarAbrir } = usePanel();
  return (
    <>
      <button onClick={() => registrarAbrir(preset)}>abrir</button>
      <Registrar />
    </>
  );
}
/** Commands go to a fake `Ctx`; the reload answers a snapshot where Tatiana's advance grew by what was typed. */
const send = vi.fn(async (_path: string, _body: Record<string, unknown>) => ({ transfer_id: "tr-1", version: 1 }));
const ctx: Ctx = { send, attach: async () => "doc", refs: {} as Ctx["refs"] };
const montar = (preset?: RegistrarPreset) => {
  elegirRegistrandoComo("tatiana");
  render(<PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}><Arnes preset={preset} /></PanelProvider>);
  fireEvent.click(screen.getByText("abrir"));
};

beforeEach(() => {
  send.mockClear();
  vi.mocked(loadPanelSnapshot).mockReset().mockResolvedValue(structuredClone(fixtureSnapshot));
});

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

  it("an adelanto: the amount formats as you type, there is no «Cómo queda» strip, and saving sends ONE command, reloads and closes", async () => {
    montar({ tipo: "adelanto" });
    const monto = screen.getByLabelText("Monto");
    fireEvent.change(monto, { target: { value: "12000" } });
    expect(monto).toHaveValue("12.000");
    expect(screen.queryByRole("region", { name: "Cómo queda" })).toBeNull(); // the browser no longer computes the result
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/v2/commands/upsert-partner-transfer", expect.objectContaining({ partner: "tatiana", direction: "out", amount_clp: 12000, paid_to: "empresa" }));
    expect(loadPanelSnapshot).toHaveBeenCalledTimes(1);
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
    expect(screen.getByText(/Lo confirma Sebastián/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sebastián", pressed: false }));
    expect(screen.getByText(/Lo confirma Tatiana/)).toBeInTheDocument();
  });
});
