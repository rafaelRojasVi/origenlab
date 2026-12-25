import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PanelProvider, usePanel } from "../shell/store";
import { ResumenPage } from ".";
import { snapshotDePrueba } from "./prueba";

function Sonda() {
  const { undo, registrar } = usePanel();
  return (
    <>
      <button type="button" onClick={undo}>sonda-deshacer</button>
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

  it("confirms one transfer, the «por confirmar» amount drops, and «Deshacer» brings it back", async () => {
    const S = snapshotDePrueba();
    render(<PanelProvider initial={S}><ResumenPage /><Sonda /></PanelProvider>);
    const tatiana = () => screen.getByRole("region", { name: /Tatiana/ });
    expect(tatiana()).toHaveTextContent("por confirmar $ 240.000");
    fireEvent.click(screen.getByRole("button", { name: /^Confirmar: Adelanto de Tatiana/ }));
    await waitFor(() => expect(tatiana()).toHaveTextContent("todo confirmado"));
    expect(screen.queryByRole("button", { name: /^Confirmar: Adelanto de Tatiana/ })).toBeNull();
    act(() => screen.getByRole("button", { name: "sonda-deshacer" }).click());
    await waitFor(() => expect(tatiana()).toHaveTextContent("por confirmar $ 240.000"));
    expect(screen.getByRole("button", { name: /^Confirmar: Adelanto de Tatiana/ })).toBeInTheDocument();
  });

  it("hides a proposal with «No es esto» and shows it again", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /^No es esto: Entrega/ }));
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
    fireEvent.click(screen.getByRole("button", { name: /^No es esto: Entrega/ }));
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
