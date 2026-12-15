import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import type { VentaFicha } from "./financeApi";
import { VentaFichaDrawer } from "./nueva/VentaFicha";

// Every value below is invented; the repository is public.
const ID = "0b6c1e2a-0000-4000-8000-00000000000a";
const FICHA = (kind: "real" | "estimado", distributed: string | null): VentaFicha => ({
  case_id: ID, title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01", distributed_on: distributed,
  distributed: distributed ? { sebastian: 800_000, tatiana: 250_000 } : null,
  sale: { neto: 1_000_000, iva: 190_000, total: 1_190_000 },
  cost: { kind, neto: 500_000, iva: 95_000, total: 595_000, lines: [] },
  iva_a_pagar_venta: 95_000, renta: { rate: null, reserva: 0 }, ganancia_real: 500_000, split_pct: 0.5,
  sebastian: { capital: 595_000, capital_puesto: 595_000, mitad: 250_000, total: 845_000 }, tatiana: { mitad: 250_000 },
  cobrado: 1_190_000, por_cobrar: 0, timeline: [], warnings: [],
  won_amount: { quoted_net: 1_000_000, oc_net: null, case_version: 7 },
});

function stub(kind: "real" | "estimado", distributed: string | null, terminada = true) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return json({ ok: true });
    }
    if (path.includes("/finance/venta/")) return json(FICHA(kind, distributed));
    if (path === "/v2/workspace/finance/ocs") return json({ items: [{
      opportunity_id: ID, title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01", purchase_orders: [], supplier_orders: [],
      steps: [], falta: null, terminada, total_con_iva: 1_190_000, ganancia_real: 500_000, cost_kind: kind }] });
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
  <VentaFichaDrawer id={ID} navigate={() => undefined} onClose={() => undefined} /></AuthSessionContext.Provider>);

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("«Marcar repartida»", () => {
  it("marks a fully collected sale with a real cost on the day chosen, at the case version shown", async () => {
    const posts = stub("real", null);
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Marcar repartida" }));
    fireEvent.change(screen.getByLabelText("Fecha del reparto"), { target: { value: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Marcar repartida" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ path: "/v2/commands/set-case-distributed", body: { opportunity_id: ID, opportunity_version: 7, distributed_on: "2026-12-02" } });
  });

  it("offers no button while the cost is an estimate or the client has not paid it all", async () => {
    stub("estimado", null);
    page();
    expect(await screen.findByText(/el costo todavía es una estimación/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Marcar repartida" })).toBeNull();
    clearResourceCache();
    stub("real", null, false);
    page();
    expect(await screen.findByText(/el cliente aún no paga todo/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Marcar repartida" })).toBeNull();
  });

  it("shows the day of a shared-out sale and takes it back", async () => {
    const posts = stub("real", "2026-12-02");
    page();
    const line = await screen.findByTestId("repartida");
    expect(line).toHaveTextContent(/Repartida/);
    // What was stored that day, and a warning: the ficha now says 845.000 for Sebastián, not the 800.000 shared out.
    expect(line).toHaveTextContent(/Sebastián recibió \$\s?800\.000 · Tatiana \$\s?250\.000/);
    expect(line).toHaveTextContent(/cambió después del reparto/);
    fireEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.body).toMatchObject({ opportunity_id: ID, opportunity_version: 7, distributed_on: null });
  });

  it("shows the sale as shared out before the server answers, reloads only once behind it, and puts it back if refused", async () => {
    const reads = { ficha: 0 };
    const held: Array<(ok: boolean) => void> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, "http://localhost").pathname;
      const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
      if (init?.method === "POST") return new Promise<Response>((resolve) => held.push((ok) => resolve(ok ? reply({ ok: true }) : reply({ detail: "x" }, 502))));
      if (path.includes("/finance/venta/")) { reads.ficha += 1; return Promise.resolve(reply(FICHA("real", null))); }
      return Promise.resolve(reply({ items: [{ opportunity_id: ID, title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01", purchase_orders: [], supplier_orders: [],
        steps: [], falta: null, terminada: true, total_con_iva: 1_190_000, ganancia_real: 500_000, cost_kind: "real" }] }));
    }));
    page();
    fireEvent.click(await screen.findByRole("button", { name: "Marcar repartida" }));
    fireEvent.click(screen.getByRole("button", { name: "Marcar repartida" }));
    expect(await screen.findByTestId("repartida")).toHaveTextContent(/Repartida/); // at once, the command still running
    expect(reads.ficha).toBe(1); // nothing re-read while it runs
    expect(screen.queryByRole("button", { name: "Marcar repartida" })).toBeNull(); // cannot be sent twice
    held[0]?.(false);
    expect(await screen.findByRole("button", { name: "Marcar repartida" })).toBeInTheDocument(); // refused: back as it was
    expect(screen.queryByTestId("repartida")).toBeNull();
  });
});
