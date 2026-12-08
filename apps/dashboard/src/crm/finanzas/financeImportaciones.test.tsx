import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import type { ImportacionesData } from "./financeApi";
import { ImportacionesSection } from "./FinanzasImportaciones";

// Every value below is invented; the repository is public.
const CASE_A = "0b6c1e2a-0000-4000-8000-00000000000a";
const CASE_B = "0b6c1e2a-0000-4000-8000-00000000000b";

const DATA: ImportacionesData = {
  today: "2026-12-04", since: "2025-12-01", unassigned_documents: 2,
  gasto_documents: [{ document_id: "g1", supplier_name: "Maquinaria Ficticia SpA", folio: 701, issued_on: "2026-11-09", net_amount: 500_000, total_amount: 595_000 }],
  envios: [{
    id: "d1", kind: "envio", date: "2026-10-20", goods: 4_000_000, landing: 1_000_000, landing_pct: 25, unassigned: 2, estimate_missing: 0,
    cases: [], comparison: null,
    documents: [
      { document_id: "d1", doc_type: 914, supplier_name: "Aduana Ficticia", folio: 1234567, classification: "importacion", issued_on: "2026-10-20",
        net_amount: 4_000_000, vat_recoverable: 760_000, total_amount: 4_760_000, allocations: [], assigned_share: 0 },
      { document_id: "f1", doc_type: 33, supplier_name: "Courier Ficticio", folio: 4976082, classification: "flete", issued_on: "2026-10-22",
        net_amount: 1_000_000, vat_recoverable: 190_000, total_amount: 1_190_000, allocations: [], assigned_share: 0 },
    ],
  }],
};

const card = (id: string, title: string, net: string) => ({
  opportunity_id: id, title, stage: "won", quote_numbers: [], latest_revision: null, organization: { organization_id: "o", name: "Instituto Ficticio" },
  money: [{ currency: "CLP", net_total: net }],
});

function stub() {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return json({ ok: true });
    }
    if (path === "/v2/workspace/finance/importaciones") return json(DATA);
    if (path.endsWith("/pipeline")) return json({ items: [card(CASE_A, "Balanza A", "3000000"), card(CASE_B, "Balanza B", "1000000")], total: 2, drive_configured: false });
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return posts;
}

const session = {
  kind: "signed_in", method: "google_profile",
  operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" },
  caseCommandsEnabled: true, crmAuthoringEnabled: true,
} as AuthSessionState;

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("«Importaciones»", () => {
  it("shows what an envío cost and flags the documents without a sale", async () => {
    stub();
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><ImportacionesSection /></AuthSessionContext.Provider>);
    expect(await screen.findByText(/Costó traerla/)).toHaveTextContent("25 % de la mercadería");
    expect(screen.getAllByText("sin asignar")).toHaveLength(2);
    expect(screen.getByText(/2 documentos sin asignar/)).toBeInTheDocument();
  });

  it("assigns every document of the envío to the chosen sales, proportional to their sale neto", async () => {
    const posts = stub();
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><ImportacionesSection /></AuthSessionContext.Provider>);
    fireEvent.click(await screen.findByRole("button", { name: "Asignar a ventas" }));
    const drawer = await screen.findByRole("dialog");
    fireEvent.change(within(drawer).getByLabelText("Buscar venta"), { target: { value: "balanza" } });
    fireEvent.click(await within(drawer).findByRole("button", { name: /Balanza A/ }));
    fireEvent.change(within(drawer).getByLabelText("Buscar venta"), { target: { value: "balanza" } });
    fireEvent.click(await within(drawer).findByRole("button", { name: /Balanza B/ }));
    expect(within(drawer).getByLabelText(/Porcentaje de .*Balanza A/)).toHaveValue("75");
    expect(within(drawer).getByLabelText(/Porcentaje de .*Balanza B/)).toHaveValue("25");
    fireEvent.click(within(drawer).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((p) => p.path)).toEqual(["/v2/commands/allocate-purchase", "/v2/commands/allocate-purchase"]);
    expect(posts.map((p) => p.body.purchase_document_id)).toEqual(["d1", "f1"]);
    expect(posts[0]?.body.allocations).toEqual([{ opportunity_id: CASE_A, share: 0.75 }, { opportunity_id: CASE_B, share: 0.25 }]);
  });

  it("moves a gasto that is goods to mercadería, and a goods row back to gasto, with one command each", async () => {
    const posts = stub();
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><ImportacionesSection /></AuthSessionContext.Provider>);
    fireEvent.click(await screen.findByText(/Compras clasificadas como gasto \(1\)/));
    fireEvent.click(await screen.findByRole("button", { name: "No es gasto: es mercadería" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ path: "/v2/commands/reclassify-purchase", body: { purchase_document_id: "g1", classification: "mercaderia" } });
    expect(String(posts[0]?.body.note)).toMatch(/no es gasto/);
    fireEvent.click(screen.getAllByRole("button", { name: "Es un gasto" })[0] as HTMLElement);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toMatchObject({ path: "/v2/commands/reclassify-purchase", body: { purchase_document_id: "f1", classification: "gasto" } });
  });

  it("offers no reclassification on a customs declaration", async () => {
    stub();
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><ImportacionesSection /></AuthSessionContext.Provider>);
    expect(await screen.findAllByRole("button", { name: "Es un gasto" })).toHaveLength(1); // the flete row only, not the DIN
  });
});
