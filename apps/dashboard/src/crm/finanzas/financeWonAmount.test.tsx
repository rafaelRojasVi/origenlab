import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import type { VentaFicha } from "./financeApi";
import { VentaFichaDrawer } from "./nueva/VentaFicha";
import { wonAmountLine } from "./WonAmount";

// Every value below is invented; the repository is public.
const FICHA = (oc: number | null): VentaFicha => ({
  case_id: "0b6c1e2a-0000-4000-8000-00000000000a", title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01",
  sale: { neto: oc ?? 1_000_000, iva: 190_000, total: 1_190_000 },
  cost: { kind: "estimado", neto: 500_000, iva: 0, total: 500_000, lines: [] },
  iva_a_pagar_venta: 0, renta: { rate: null, reserva: 0 }, ganancia_real: 500_000, split_pct: 0.5,
  sebastian: null, tatiana: null, cobrado: 0, por_cobrar: null, timeline: [],
  warnings: oc ? ["el costo estimado se escaló al monto de la OC: la cotización lo calculó para menos unidades"] : [],
  won_amount: { quoted_net: 1_000_000, oc_net: oc, case_version: 7 },
});

function stub(oc: number | null) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return json({ ok: true });
    }
    if (path.includes("/finance/venta/")) return json(FICHA(oc));
    if (path === "/v2/workspace/finance/ocs") return json({ items: [{
      opportunity_id: "0b6c1e2a-0000-4000-8000-00000000000a", title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01",
      purchase_orders: [], supplier_orders: [], steps: [], falta: null, terminada: false, total_con_iva: 1_190_000, ganancia_real: null, cost_kind: "estimado" }] });
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return posts;
}

const session = {
  kind: "signed_in", method: "google_profile",
  operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" },
  caseCommandsEnabled: true, crmAuthoringEnabled: true,
} as AuthSessionState;

const page = () => render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}>
  <VentaFichaDrawer id="0b6c1e2a-0000-4000-8000-00000000000a" navigate={() => undefined} onClose={() => undefined} /></AuthSessionContext.Provider>);

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("«Monto según la OC»", () => {
  it("says «Cotizado · OC» only when they differ", () => {
    expect(wonAmountLine({ quoted_net: 1_000_000, oc_net: 3_000_000, case_version: 1 })).toMatch(/Cotizado .*1\.000\.000 · OC .*3\.000\.000/);
    expect(wonAmountLine({ quoted_net: 1_000_000, oc_net: null, case_version: 1 })).toMatch(/^Cotizado \$\s?1\.000\.000$/);
  });

  it("sends the net and the reason at the case version shown", async () => {
    const posts = stub(null);
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    const save = screen.getByRole("button", { name: "Guardar" });
    expect(save).toBeDisabled(); // an amount and a reason are both needed
    fireEvent.change(screen.getByLabelText(/Monto neto de la OC/), { target: { value: "3.000.000" } });
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "la OC pide 3 equipos" } });
    fireEvent.click(save);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ path: "/v2/commands/set-won-amount", body: {
      opportunity_id: "0b6c1e2a-0000-4000-8000-00000000000a", opportunity_version: 7, won_net: 3_000_000, note: "la OC pide 3 equipos" } });
  });

  it.each([["$ 1.250.000", 1_250_000], ["1250000", 1_250_000]])("reads %j as %i pesos", async (typed, want) => {
    const posts = stub(null);
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText(/Monto neto de la OC/), { target: { value: typed } });
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.body).toMatchObject({ won_net: want });
  });

  it.each(["1250000.50", "1.250.000,50", "1250000,5"])("refuses %j: pesos have no decimals", async (typed) => {
    stub(null);
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText(/Monto neto de la OC/), { target: { value: typed } });
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "x" } });
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
  });

  it("clears the amount with a reason and refuses a zero", async () => {
    const posts = stub(3_000_000);
    page();
    expect(await screen.findByTestId("won-amount-line")).toHaveTextContent(/OC .*3\.000\.000/);
    expect(screen.getByTestId("won-amount-scaled")).toHaveTextContent(/se escaló al monto de la OC/);
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText(/Monto neto de la OC/), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "error" } });
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Usar el monto de la cotización" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.body).toMatchObject({ won_net: null, note: "error", opportunity_version: 7 });
  });
});

describe("«Sin monto»", () => {
  it("names the gap when the quote has no net and no OC amount is set", () => {
    expect(wonAmountLine({ quoted_net: null, oc_net: null, case_version: 2 })).toBe("Sin monto: anota el monto según la OC");
  });
});
