import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../../ui";
import type { Ctx } from "../shell/acciones";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import { loadPanelSnapshot } from "../snapshot/loader";
import type { MovimientoSocio, PanelSnapshot } from "../snapshot/types";
import { MovimientosTab } from ".";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
vi.mock("../../nueva/plataApi", async (orig) => ({
  ...(await orig<typeof import("../../nueva/plataApi")>()),
  fetchSepararCandidatos: vi.fn(async () => ({ rows: [{ target_kind: "supplier_order", target_id: "so-1", label: "Proveedor Demo", date: null, total: 3_000_000, pending_clp: 3_000_000, case: null }] })),
}));

const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ version: 6, transfer_id: "ent-1" }));
const ctx: Ctx = { send, attach: async () => "doc", attachOc: async () => "oc", removeOc: async () => undefined };
function snap(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  const base = S.movimientos.socios[1];
  const entrega: MovimientoSocio = { ...base, id: "ent-1", tipo: "entrega", tipo_texto: "Entrega", monto: 1_000_000, pagado_a: "empresa", asignado: 250_000, por_asignar: 750_000, version: 5, asignaciones: [{ id: "a1", monto: 250_000, nota: null, destino: { tipo: "expense", id: "g-1", etiqueta: "Gasto Demo" } }] };
  const quitada: MovimientoSocio = { ...base, id: "q-1", estado: "quitada", monto: 77_000, version: 3, quitada_por: { at: "2026-12-20T10:00:00", by: "Operadora Uno", reason: "estaba duplicada" } };
  S.movimientos.socios = [entrega, quitada];
  S.movimientos.caja = [];
  return S;
}
const montar = () => { vi.mocked(loadPanelSnapshot).mockResolvedValue(snap()); return render(<ComoPersona><PanelProvider initial={snap()} ctx={ctx}><MovimientosTab /><Toaster /></PanelProvider></ComoPersona>); };

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.location.hash = "";
  send.mockClear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});

describe("Separar una entrega desde Movimientos", () => {
  it("the row says how much is already in expenses and how much is left to split; «Separar» saves the new split with allocate-partner-transfer", async () => {
    montar();
    const fila = screen.getByRole("table", { name: /Movimientos de plata/ });
    expect(within(fila).getByText(/ya en gastos/)).toHaveTextContent(/\$ 250\.000.*queda por separar \$ 750\.000/);
    fireEvent.click(within(fila).getByRole("button", { name: /^Separar la entrega de/ }));
    const hoja = await screen.findByRole("dialog");
    expect(within(hoja).getByText("Queda por separar").parentElement).toHaveTextContent("$ 750.000");
    fireEvent.click(await within(hoja).findByRole("button", { name: /Proveedor Demo/ }));
    await act(async () => { fireEvent.click(within(hoja).getByRole("button", { name: "Guardar reparto" })); });
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toBe("/v2/commands/allocate-partner-transfer");
    expect(send.mock.calls[0][1]).toMatchObject({ transfer_id: "ent-1", expected_version: 5, allocations: expect.arrayContaining([{ amount_clp: 250_000, expense_id: "g-1" }, { amount_clp: 750_000, supplier_order_id: "so-1" }]) });
  });
});

describe("«Mostrar quitadas» y «Quitar» con motivo", () => {
  it("lists who removed the row, when and why, and «Restaurar» sends restore-partner-transfer", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Mostrar quitadas \(1\)/ }));
    const lista = screen.getByRole("region", { name: "Movimientos entre socios quitados" });
    expect(lista).toHaveTextContent(/Quitada por Operadora Uno el .* Motivo: estaba duplicada/);
    expect(within(lista).getByRole("button", { name: /^Restaurar .* de \$\s\d{1,3}(\.\d{3})+ del / })).toBeInTheDocument(); // thousands separators, as on screen
    await act(async () => { fireEvent.click(within(lista).getByRole("button", { name: /^Restaurar/ })); });
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/restore-partner-transfer", expect.objectContaining({ transfer_id: "q-1", expected_version: 3 })));
  });

  it("«Quitar» asks why and sends that reason, never a generic one", async () => {
    montar();
    fireEvent.click(within(screen.getByRole("table", { name: /Movimientos de plata/ })).getByRole("button", { name: /^Quitar Entrega de/ }));
    const d = await screen.findByRole("alertdialog");
    fireEvent.change(within(d).getByLabelText(/Motivo/), { target: { value: "se anotó en la fecha equivocada" } });
    fireEvent.click(within(d).getByRole("checkbox"));
    await act(async () => { fireEvent.click(within(d).getByRole("button", { name: "Quitar" })); });
    await waitFor(() => expect(send.mock.calls.map((c) => c[0].replace("/v2/commands/", ""))).toContain("remove-partner-transfer"));
    expect(send.mock.calls.find((c) => c[0].endsWith("remove-partner-transfer"))![1]).toMatchObject({ reason: "se anotó en la fecha equivocada", note: "se anotó en la fecha equivocada" });
  });
});
