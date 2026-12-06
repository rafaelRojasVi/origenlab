import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import { FinanzasOcsPage } from "./FinanzasOcsPage";

// Every value below is invented; the repository is public.
const CASE_A = "0b6c1e2a-0000-4000-8000-00000000000a";
const CASE_B = "0b6c1e2a-0000-4000-8000-00000000000b";
const doc = (id: string, kind: string, name: string) => ({ document_id: id, kind, document_number: "09876", original_filename: name, attached_at: "2026-12-02T10:00:00Z" });
const DATA = { items: [
  { opportunity_id: CASE_A, title: "Balanza Ficticia", org_name: "Instituto Ficticio", closed_on: "2026-12-01",
    purchase_orders: [doc("d1", "purchase_order", "oc.pdf")], supplier_orders: [] },
  { opportunity_id: CASE_B, title: "Sonicador Ficticio", org_name: null, closed_on: null, purchase_orders: [], supplier_orders: [doc("d2", "supplier_order", "pedido.pdf")] },
] };

function stub() {
  const posts: Array<{ path: string; form: FormData }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") { posts.push({ path, form: init.body as FormData }); return json({ document: {}, replayed: false }); }
    if (path === "/v2/workspace/finance/ocs") return json(DATA);
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return posts;
}

const session = {
  kind: "signed_in", method: "google_profile",
  operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" },
  caseCommandsEnabled: true, caseDocumentsEnabled: true,
} as AuthSessionState;
const renderPage = () => render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><FinanzasOcsPage navigate={() => {}} /></AuthSessionContext.Provider>);

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("«OCs»", () => {
  it("lists won cases with their documents and flags what is missing", async () => {
    stub();
    renderPage();
    expect(await screen.findByText("Balanza Ficticia")).toBeInTheDocument();
    expect(screen.getByText(/oc\.pdf/)).toBeInTheDocument();
    expect(screen.getByText("falta pedido a proveedor")).toBeInTheDocument();
    expect(screen.getByText("falta OC del cliente")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Descargar" })).toHaveLength(2);
  });

  it("attaches a supplier order with kind supplier_order", async () => {
    const posts = stub();
    renderPage();
    const input = await screen.findByLabelText("Archivo del pedido a proveedor de Balanza Ficticia");
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "pedido.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.path).toBe("/v2/commands/attach-case-document");
    expect(posts[0]?.form.get("kind")).toBe("supplier_order");
    expect(posts[0]?.form.get("opportunity_id")).toBe(CASE_A);
  });
});
