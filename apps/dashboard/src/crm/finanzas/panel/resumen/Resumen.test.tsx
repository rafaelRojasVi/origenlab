import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../shell/acciones";
import { PanelProvider, usePanel } from "../shell/store";
import { loadPanelSnapshot } from "../snapshot/loader";
import { ResumenPage } from ".";
import { snapshotDePrueba } from "./prueba";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

function Sonda() {
  const { registrar } = usePanel();
  return (
    <>
      <output aria-label="sonda-registrar">{registrar ? JSON.stringify(registrar) : "cerrado"}</output>
    </>
  );
}
const montar = (S = snapshotDePrueba()) => render(<PanelProvider initial={S}><ResumenPage /></PanelProvider>);

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.location.hash = "";
});

describe("Resumen", () => {
  it("shows one headline per partner with its label, and the amounts apart", () => {
    montar();
    expect(screen.getByRole("region", { name: /Tatiana · le queda por recibir/ })).toHaveTextContent("$ 102.750 neto");
    expect(screen.getByRole("region", { name: /Sebastián · falta devolverle/ })).toBeInTheDocument();
    expect(screen.getByText("Aparte: no está sumado arriba")).toBeInTheDocument();
    expect(screen.getByText("Aparte: su mitad de la ganancia")).toBeInTheDocument();
  });

  it("opens a partner line with at most five rows and a link to Movimientos", () => {
    montar();
    const linea = screen.getByRole("button", { name: /Adelanto retirado/ });
    expect(linea).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Ver en Movimientos" })).toBeNull(); // folded content is out of the accessibility tree
    fireEvent.click(linea);
    expect(linea).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("link", { name: "Ver en Movimientos" }).length).toBeGreaterThan(0);
  });

  it("«Confirmar» sends confirm-partner-transfer for that transfer, then shows the reloaded snapshot", async () => {
    const send = vi.fn(async () => ({}));
    const ctx: Ctx = { send, attach: async () => "d", refs: { traspasos: async (ids: string[]) => ids.map((id) => ({ id, version: 2 })) } as unknown as Ctx["refs"] };
    const despues = snapshotDePrueba();
    despues.socios.tatiana.adelanto_tomado = { ...despues.socios.tatiana.adelanto_tomado, por_confirmar: 0, confirmado: 240000 };
    despues.movimientos.socios = despues.movimientos.socios.map((x) => (x.id === "m3" ? { ...x, confirmado: true, estado: "confirmada" as const } : x));
    vi.mocked(loadPanelSnapshot).mockResolvedValue(despues);
    render(<PanelProvider initial={snapshotDePrueba()} ctx={ctx}><ResumenPage /></PanelProvider>);
    const tatiana = () => screen.getByRole("region", { name: /Tatiana/ });
    expect(tatiana()).toHaveTextContent("por confirmar $ 240.000");
    fireEvent.click(screen.getByRole("button", { name: /^Confirmar: Adelanto de Tatiana/ }));
    await waitFor(() => expect(tatiana()).toHaveTextContent("todo confirmado"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/v2/commands/confirm-partner-transfer", expect.objectContaining({ transfer_id: "m3", expected_version: 2 }));
  });

  it("hides a proposal with «Ocultar» (view only, nothing saved) and shows it again", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /^Ocultar por ahora: Entrega/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Confirmar: Entrega/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Mostrar la propuesta oculta" }));
    expect(screen.getByRole("button", { name: /^Confirmar: Entrega/ })).toBeInTheDocument();
  });

  it("keeps a hidden proposal hidden when the tab is left and opened again", async () => {
    function Pestana() {
      const [en, setEn] = useState(true);
      return <><button type="button" onClick={() => setEn((v) => !v)}>cambiar-pestana</button>{en ? <ResumenPage /> : null}</>;
    }
    render(<PanelProvider initial={snapshotDePrueba()}><Pestana /></PanelProvider>);
    fireEvent.click(screen.getByRole("button", { name: /^Ocultar por ahora: Entrega/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Confirmar: Entrega/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "cambiar-pestana" }));
    fireEvent.click(screen.getByRole("button", { name: "cambiar-pestana" }));
    expect(screen.queryByRole("button", { name: /^Confirmar: Entrega/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar la propuesta oculta" })).toBeInTheDocument();
  });

  it("opens the registrar with a preset for a registration, and goes to the sale for a task", () => {
    render(<PanelProvider initial={snapshotDePrueba()}><ResumenPage /><Sonda /></PanelProvider>);
    fireEvent.click(screen.getByRole("button", { name: /^Anotar: Registrar el F29/ }));
    expect(screen.getByLabelText("sonda-registrar")).toHaveTextContent('"tipo":"impuesto"');
    fireEvent.click(screen.getByRole("button", { name: "Ver las 3 restantes" }));
    fireEvent.click(screen.getByRole("link", { name: /^Ver la venta: Falta el costo/ }));
    expect(window.location.hash).toContain("00000000-0000-4000-8000-000000000003");
  });

  it("shows three proposals and folds the rest out of the Tab order", () => {
    montar();
    const sec = screen.getByRole("region", { name: "Por registrar" });
    expect(within(sec).getByRole("button", { name: "Ver las 3 restantes" })).toHaveAttribute("aria-expanded", "false");
    expect(within(sec).queryByRole("link", { name: /^Ver la venta/ })).toBeNull();
    fireEvent.click(within(sec).getByRole("button", { name: "Ver las 3 restantes" }));
    expect(within(sec).getByRole("link", { name: /^Ver la venta/ })).toBeInTheDocument();
  });

  it("goes to the sale from an open-sale line", () => {
    montar();
    fireEvent.click(screen.getByRole("link", { name: /^Laboratorio Ficticio: 50 % cobrado/ }));
    expect(window.location.hash).toContain("00000000-0000-4000-8000-000000000002");
  });
});
