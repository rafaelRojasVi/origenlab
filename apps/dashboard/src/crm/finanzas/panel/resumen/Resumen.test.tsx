import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../shell/acciones";
import { ComoPersona } from "../shell/personaPrueba";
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
const montar = (S = snapshotDePrueba()) => render(<ComoPersona><PanelProvider initial={S}><ResumenPage /></PanelProvider></ComoPersona>);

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
    const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "oc", removeOc: async () => undefined };
    const despues = snapshotDePrueba();
    despues.socios.tatiana.adelanto_tomado = { ...despues.socios.tatiana.adelanto_tomado, por_confirmar: 0, confirmado: 240000 };
    despues.movimientos.socios = despues.movimientos.socios.map((x) => (x.id === "m3" ? { ...x, confirmado: true, estado: "confirmada" as const } : x));
    vi.mocked(loadPanelSnapshot).mockResolvedValue(despues);
    render(<ComoPersona><PanelProvider initial={snapshotDePrueba()} ctx={ctx}><ResumenPage /></PanelProvider></ComoPersona>);
    const tatiana = () => screen.getByRole("region", { name: /Tatiana/ });
    expect(tatiana()).toHaveTextContent("por confirmar $ 240.000");
    fireEvent.click(screen.getByRole("button", { name: /^Confirmar: Adelanto de Tatiana/ }));
    await waitFor(() => expect(tatiana()).toHaveTextContent("todo confirmado"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/v2/commands/confirm-partner-transfer", expect.objectContaining({ transfer_id: "m3", expected_version: 1 }));
  });

  it("the person who registered a transfer does not get a «Confirmar» for it: someone else confirms", () => {
    render(<ComoPersona id="op-t"><PanelProvider initial={snapshotDePrueba()}><ResumenPage /></PanelProvider></ComoPersona>);
    expect(screen.queryByRole("button", { name: /^Confirmar: Adelanto de Tatiana/ })).toBeNull();
    expect(screen.getAllByText(/la confirma otra persona/).length).toBeGreaterThan(0);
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
    render(<ComoPersona><PanelProvider initial={snapshotDePrueba()}><Pestana /></PanelProvider></ComoPersona>);
    fireEvent.click(screen.getByRole("button", { name: /^Ocultar por ahora: Entrega/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Confirmar: Entrega/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "cambiar-pestana" }));
    fireEvent.click(screen.getByRole("button", { name: "cambiar-pestana" }));
    expect(screen.queryByRole("button", { name: /^Confirmar: Entrega/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar la propuesta oculta" })).toBeInTheDocument();
  });

  it("opens the registrar with a preset for a registration, and goes to the sale for a task", () => {
    render(<ComoPersona><PanelProvider initial={snapshotDePrueba()}><ResumenPage /><Sonda /></PanelProvider></ComoPersona>);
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

  it("Sebastián's card shows what is confirmed and what is not apart, never «real», and a way to reach it", () => {
    const S = snapshotDePrueba();
    const d = (clp: number) => ({ clp, estimado: false, fuente: "prueba" });
    S.socios.sebastian = { ...S.socios.sebastian, puso_menos_le_volvio: d(1000000), puso_menos_le_volvio_confirmado: d(1500000), puso_menos_le_volvio_sin_confirmar: d(-500000),
      si_se_cierra_todo: { ...d(2000000), estimado: true, nota: "no incluye lo que aún no se paga" } };
    montar(S);
    const card = screen.getByRole("region", { name: /Sebastián · falta devolverle/ });
    expect(card).toHaveTextContent("Contando solo lo confirmado: $ 1.500.000");
    expect(card).toHaveTextContent("Lo que aún no confirma la otra persona: −$ 500.000");
    expect(within(card).queryByText("real")).toBeNull();
    expect(within(card).getByText(/incluye .* sin confirmar/)).toBeInTheDocument();
    expect(card).toHaveTextContent("Si se cierra todo hoy");
    expect(screen.getByRole("button", { name: "la tarjeta de Sebastián" })).toBeInTheDocument();
  });

  it("Tatiana's card keeps one statement, the number after the rest is collected and ONE short reason; the rest sits folded in «Cómo se calcula»", () => {
    const S = snapshotDePrueba();
    S.socios.tatiana = { ...S.socios.tatiana, queda_hoy: { clp: -100000, estimado: true, fuente: "prueba" }, titular: { sentido: "adelanto_mayor", diferencia: 100000, estimado: true, puede_cambiar_de_signo: true, peso_de_las_estimaciones: 150000,
      frase: "Tu adelanto es mayor que tu mitad cobrada por ≈ $ 100.000 (un adelanto no es una deuda).", cuando_se_cobre: { clp: 700000, estimado: true, frase: "Cuando se cobre lo que falta: ≈ $ 700.000 a tu favor" },
      motivo_corto: "flete y aduana estimados", detalle: ["Con el flete y la aduana estimados, esta diferencia puede cambiar de signo."],
      por_que_aproximado: ["la ganancia de lo cobrado usa un flete y una aduana estimados", "lo que falta cobrar son ventas todavía abiertas"], fuente: "prueba" } };
    montar(S);
    const card = screen.getByRole("region", { name: /Tatiana · su adelanto es mayor/ });
    expect(card).toHaveTextContent("un adelanto no es una deuda");
    expect(card).toHaveTextContent("Cuando se cobre lo que falta: ≈ $ 700.000 a tu favor");
    expect(card).toHaveTextContent("≈ porque: flete y aduana estimados");
    expect(within(card).getByText(/puede cambiar de signo/)).not.toBeVisible();
    fireEvent.click(within(card).getByRole("button", { name: "Cómo se calcula" }));
    expect(within(card).getByText(/puede cambiar de signo/)).toBeVisible();
    expect(within(card).getByText(/ventas todavía abiertas/)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/retiró de más/i);
  });

  it("«Confirmar N entregas…» lists each transfer with its date, kind, amount, receipt and who confirms before it asks", async () => {
    montar(snapshotDePrueba());
    fireEvent.click(await screen.findByRole("button", { name: /^Confirmar \d+ (entregas?|devoluci|adelantos?)/ }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(dialogo).toHaveTextContent(/entrega de \$\s520\.000/);
    expect(dialogo).toHaveTextContent(/SIN comprobante/);
    expect(dialogo).toHaveTextContent(/la confirma (Tatiana|Sebastián)/);
    expect(dialogo).toHaveTextContent(/Total: \$\s/);
  });

  it("«Ojo esta semana» settles a single «¿misma compra?» on the spot, with the same command as the row", async () => {
    const send = vi.fn(async () => ({ link_id: "l1", version: 1 }));
    const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "oc", removeOc: async () => undefined };
    const S = snapshotDePrueba();
    S.salidas.reviews = [{ order_id: "so-1", purchase_document_id: "pd-1", supplier: "Proveedor Demo", order_total: 3000000, document_total: 238000, folio: 77 }];
    render(<ComoPersona><PanelProvider initial={S} ctx={ctx}><ResumenPage /></PanelProvider></ComoPersona>);
    fireEvent.click(await screen.findByRole("button", { name: "Son compras distintas: Proveedor Demo" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/link-order-document", expect.objectContaining({ supplier_order_id: "so-1", purchase_document_id: "pd-1", kind: "distinta" })));
  });
});

