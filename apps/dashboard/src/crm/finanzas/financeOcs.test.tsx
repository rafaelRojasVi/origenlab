import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import { FinanzasOcsPage } from "./FinanzasOcsPage";
import { FinanzasVentaPage } from "./FinanzasVentaPage";

// Every value below is invented; the repository is public.
const CASE_A = "0b6c1e2a-0000-4000-8000-00000000000a";
const CASE_B = "0b6c1e2a-0000-4000-8000-00000000000b";
const doc = (id: string, kind: string, name: string) => ({ document_id: id, kind, document_number: "09876", original_filename: name, attached_at: "2026-12-02T10:00:00Z" });
const step = (key: string, label: string, state: string, note = "", date: string | null = null) => ({ key, label, state, note, date });
const STEPS_A = [
  step("oc", "OC recibida", "hecho", "", "2026-12-02"), step("pedido", "Pedido al proveedor", "pendiente", "sin pedido registrado"),
  step("pagado", "Pagado por Sebastián", "pendiente"), step("llego", "Llegó", "pendiente"), step("facturado", "Facturado", "pendiente"),
  step("cobrado", "Cobrado", "pendiente"), step("repartido", "Repartido", "pendiente", "sin dato"),
];
STEPS_A[1].state = "siguiente";
const STEPS_B = STEPS_A.map((s, i) => (i < 6 ? { ...s, state: "hecho" } : s));
const DATA = { items: [
  { opportunity_id: CASE_A, title: "Balanza Ficticia", org_name: "Instituto Ficticio", closed_on: "2026-12-01",
    purchase_orders: [doc("d1", "purchase_order", "oc.pdf")], supplier_orders: [], steps: STEPS_A, terminada: false,
    falta: { step: "pedido", text: "Registrar el pedido al proveedor y guardar su PDF", action: "attach_supplier_order" },
    total_con_iva: 119000, ganancia_real: null, cost_kind: "sin_costo", won_amount: { quoted_net: 40000, oc_net: 100000, case_version: 3 } },
  { opportunity_id: CASE_B, title: "Sonicador Ficticio", org_name: null, closed_on: null, purchase_orders: [], supplier_orders: [doc("d2", "supplier_order", "pedido.pdf")],
    steps: STEPS_B, terminada: true, falta: null, total_con_iva: 238000, ganancia_real: 50000, cost_kind: "real" },
] };
const FICHA_A = {
  case_id: CASE_A, title: "Balanza Ficticia", org_name: "Instituto Ficticio", closed_on: "2026-12-01",
  sale: { neto: 100000, iva: 19000, total: 119000 }, cost: { kind: "sin_costo", neto: null, iva: null, total: null, lines: [] },
  iva_a_pagar_venta: null, renta: { rate: 0.0025, reserva: 250 }, ganancia_real: null, split_pct: 0.5, sebastian: null, tatiana: null,
  cobrado: 0, por_cobrar: 119000, timeline: [], warnings: ["sin costo de proveedor"],
  won_amount: { quoted_net: 40000, oc_net: 100000, case_version: 3 },
};

function stub() {
  const posts: Array<{ path: string; form: FormData }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") { posts.push({ path, form: init.body as FormData }); return json({ document: {}, replayed: false }); }
    if (path === "/v2/workspace/finance/ocs") return json(DATA);
    if (path === `/v2/workspace/finance/venta/${CASE_A}`) return json(FICHA_A);
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return posts;
}

const session = {
  kind: "signed_in", method: "google_profile",
  operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" },
  caseCommandsEnabled: true, caseDocumentsEnabled: true,
} as AuthSessionState;
const wrap = (node: React.ReactNode) => render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}>{node}</AuthSessionContext.Provider>);

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("«Ventas» list", () => {
  it("shows each sale once as a card with its pipeline in words, the next thing and the amount; En curso first", async () => {
    stub();
    wrap(<FinanzasOcsPage navigate={() => {}} />);
    expect(await screen.findByText("Instituto Ficticio")).toBeInTheDocument();
    expect(screen.getAllByTestId("sale-card")).toHaveLength(1);
    const card = screen.getByTestId("sale-card");
    expect(within(card).getByText(/Falta:/)).toBeInTheDocument();
    expect(within(card).getByText(/guardar su PDF/)).toBeInTheDocument();
    expect(within(card).getByText(/119\.000/)).toBeInTheDocument();
    expect(within(card).getByTestId("won-amount-card")).toHaveTextContent(/Cotizado .*40\.000 · OC .*100\.000/);
    expect(within(card).getByText("OC recibida: Hecho")).toBeInTheDocument();
    expect(within(card).getByText("Pedido al proveedor: Siguiente paso")).toBeInTheDocument();
    expect(within(card).getByText("Repartido: Pendiente")).toBeInTheDocument();
    expect(card).toHaveAttribute("href", expect.stringContaining(CASE_A));
    expect(screen.queryByText("Sonicador Ficticio")).not.toBeInTheDocument();
  });

  it("«Terminadas» lists the collected sales instead", async () => {
    stub();
    wrap(<FinanzasOcsPage navigate={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Terminadas/ }));
    expect(screen.getByText("Sonicador Ficticio")).toBeInTheDocument();
    expect(screen.getByText("Terminada")).toBeInTheDocument();
    expect(screen.getByText(/Cobrada completa/)).toBeInTheDocument();
    expect(screen.queryByText("Instituto Ficticio")).not.toBeInTheDocument();
  });
});

describe("«Venta» detail", () => {
  it("shows what is missing, the money with its sources, the path and the documents", async () => {
    stub();
    wrap(<FinanzasVentaPage id={CASE_A} navigate={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Instituto Ficticio" })).toBeInTheDocument();
    for (const h of ["Qué falta para avanzar", "La plata de esta venta", "Reparto de la ganancia", "Camino de la venta", "Documentos"]) expect(screen.getByRole("region", { name: h })).toBeInTheDocument();
    const plata = screen.getByRole("region", { name: "La plata de esta venta" });
    expect(within(plata).getAllByText(/119\.000/).length).toBeGreaterThan(0);
    expect(within(plata).getAllByText(/100\.000/).length).toBeGreaterThan(0);
    expect(within(plata).getByText("Sin pedido")).toBeInTheDocument();
    expect(within(plata).getAllByText("OC del cliente (PDF)").length).toBe(2);
    expect(within(plata).getByText("Falta")).toBeInTheDocument();
    expect(screen.getByText(/se calcula cuando estén el pedido/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Camino de la venta" }).querySelectorAll("li")).toHaveLength(7);
    const docs = screen.getByRole("region", { name: "Documentos" });
    expect(within(docs).getByText(/Nº 09876/)).toBeInTheDocument();
    expect(within(docs).getByText("Falta pedido al proveedor")).toBeInTheDocument();
    expect(within(docs).getAllByRole("button", { name: /Descargar/ })).toHaveLength(1);
  });

  it("attaches a supplier order with kind supplier_order, from «Qué falta» and from «Documentos»", async () => {
    const posts = stub();
    wrap(<FinanzasVentaPage id={CASE_A} navigate={() => {}} />);
    const input = await screen.findByLabelText("Archivo del pedido a proveedor de Balanza Ficticia");
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "pedido.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.path).toBe("/v2/commands/attach-case-document");
    expect(posts[0]?.form.get("kind")).toBe("supplier_order");
    expect(posts[0]?.form.get("opportunity_id")).toBe(CASE_A);
    expect(screen.getByLabelText("Archivo del pedido a proveedor de Balanza Ficticia (desde «Qué falta»)")).toBeInTheDocument();
    expect(screen.getByLabelText("Archivo de la OC del cliente de Balanza Ficticia")).toBeInTheDocument();
  });
});
