/** «Importaciones» in Papeles: the current tool mounted, its two saves going through the store (command + reload + «Deshacer»). Invented data only. */
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../../../api/authClient";
import { AuthSessionContext } from "../../../../context/AuthSessionContext";
import { Toaster } from "../../../ui";
import { clearResourceCache } from "../../../useResource";
import type { ImportacionesData } from "../../financeApi";
import { PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import { loadPanelSnapshot } from "../snapshot/loader";
import { PapelesTab } from "./index";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
const CASE_A = "0b6c1e2a-0000-4000-8000-00000000000a";
const DATA: ImportacionesData = {
  today: "2026-12-04", since: "2025-12-01", unassigned_documents: 1,
  gasto_documents: [{ document_id: "g1", supplier_name: "Maquinaria Ficticia SpA", folio: 701, issued_on: "2026-11-09", net_amount: 500_000, total_amount: 595_000 }],
  envios: [{ id: "d1", kind: "envio", date: "2026-10-20", goods: 4_000_000, landing: 1_000_000, landing_pct: 25, unassigned: 1, estimate_missing: 0, cases: [], comparison: { estimated: 900_000, real: 1_000_000, difference: 100_000, difference_pct: 11 },
    documents: [{ document_id: "d1", doc_type: 914, supplier_name: "Aduana Ficticia", folio: 1234567, classification: "importacion", issued_on: "2026-10-20", net_amount: 4_000_000, vat_recoverable: 760_000, total_amount: 4_760_000, allocations: [{ allocation_id: "al-1", opportunity_id: CASE_A, title: "Balanza A", share: 1 }], assigned_share: 1 }] }],
};
const session = { kind: "signed_in", method: "google_profile", operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" }, caseCommandsEnabled: true, crmAuthoringEnabled: true } as AuthSessionState;
const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({}));

beforeEach(() => {
  send.mockClear();
  window.scrollTo = vi.fn();
  vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(fixtureSnapshot));
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost").pathname;
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
    if (path === "/v2/workspace/finance/importaciones") return json(DATA);
    return new Response("{}", { status: 404 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

const montar = () => render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={{ send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined }}><PapelesTab /><Toaster /></PanelProvider></AuthSessionContext.Provider>);

describe("Papeles › Importaciones", () => {
  it("is a view of Papeles with no count and no Excel download, and shows each shipment against its estimate", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Importaciones" }));
    expect(await screen.findByText(/Costó traerla/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Descargar para Excel" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Importaciones" })).not.toHaveTextContent("(");
  });

  it("«Es un gasto» goes through the store: reclassify-purchase, then «Deshacer» sends the other class", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Importaciones" }));
    fireEvent.click(await screen.findByText(/Compras clasificadas como gasto \(1\)/));
    fireEvent.click(await screen.findByRole("button", { name: "No es gasto: es mercadería" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/reclassify-purchase", expect.objectContaining({ purchase_document_id: "g1", classification: "mercaderia" })));
    fireEvent.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(send).toHaveBeenLastCalledWith("/v2/commands/reclassify-purchase", expect.objectContaining({ purchase_document_id: "g1", classification: "gasto" })));
  });

  it("«Asignar a ventas» → allocate-purchase per document; «Deshacer» puts the earlier split back", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Importaciones" }));
    fireEvent.click(await screen.findByRole("button", { name: "Asignar a ventas" }));
    const d = await screen.findByRole("dialog");
    fireEvent.change(within(d).getByLabelText(/Porcentaje de Balanza A/), { target: { value: "60" } });
    fireEvent.click(within(d).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/allocate-purchase", expect.objectContaining({ purchase_document_id: "d1", allocations: [{ opportunity_id: CASE_A, share: 0.6 }] })));
    fireEvent.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(send).toHaveBeenLastCalledWith("/v2/commands/allocate-purchase", expect.objectContaining({ purchase_document_id: "d1", allocations: [{ opportunity_id: CASE_A, share: 1 }] })));
  });
});
