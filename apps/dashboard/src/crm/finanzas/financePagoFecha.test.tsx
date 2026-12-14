import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../useResource";
import { FinanzasPagarPage } from "./FinanzasPagarPage";
import { FinanzasPorPagarPage } from "./FinanzasPorPagarPage";

// Every value below is invented; the repository is public.
const NOW = new Date("2026-11-18T15:00:00Z");
const ORDER = {
  order_id: "o-1", version: 7, supplier_name: "Proveedor Ficticio GmbH", ordered_on: "2026-11-03", paid_on: "2026-11-04",
  amount_original: 3200, currency: "USD", amount_clp: 3_000_000, expected_arrival_on: null, received_on: null,
  notes: null, created_at: "2026-11-03T12:00:00Z", opportunity_id: "case-1", quote_id: "q-1", opportunity_title: "Caso ficticio",
};
const RESUMEN = {
  caja: [], meta: {}, indicadores: {}, cobrar_hoy: [], ganado_mes: [],
  pedidos_estimados: [{ opportunity_id: "case-2", title: "Balanza ficticia", supplier_name: "Proveedor Ejemplo", supplier_org_id: null, estimated_cost_clp: 500_000 }],
};

let keys: string[] = [];
function stub(order: Record<string, unknown> = ORDER, postStatus = 200, extra: Record<string, unknown>[] = []) {
  const posts: Record<string, unknown>[] = [];
  keys = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      keys.push(new Headers(init.headers).get("Idempotency-Key") ?? "");
      if (postStatus !== 200) return Promise.resolve(new Response("{}", { status: postStatus }));
      return json({ order_id: "o-2", version: 1 });
    }
    if (path === "/v2/workspace/finance/resumen") return json({ ...RESUMEN, pedidos_estimados: [...RESUMEN.pedidos_estimados, ...extra] });
    if (path === "/v2/workspace/finance/supplier-orders") return json({ items: [order], in_flight_total: 0, in_flight_count: 0 });
    if (path === "/v2/workspace/finance/quien-hace-que") return Promise.resolve(new Response("{}", { status: 404 }));
    return json({});
  }));
  return posts;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  clearResourceCache();
});

describe("«Confirmar pago» saves the payment date", () => {
  it("sends paid_on = today by default and says freight is its own order", async () => {
    const posts = stub();
    render(<FinanzasPagarPage navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar pago" }));
    expect(screen.getByLabelText("Pagado el")).toHaveValue("2026-11-18");
    expect(screen.getByText(/flete y la aduana.*su propio pedido/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ opportunity_id: "case-2", ordered_on: "2026-11-18", paid_on: "2026-11-18" });
  });

  it("a cleared date sends no paid_on (todavía no pagado)", async () => {
    const posts = stub();
    render(<FinanzasPagarPage navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar pago" }));
    fireEvent.change(screen.getByLabelText("Pagado el"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).not.toHaveProperty("paid_on");
  });

  it("the edit drawer can clear an order's paid_on", async () => {
    const posts = stub();
    render(<FinanzasPorPagarPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(await screen.findByLabelText("Fecha de pago"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Actualizar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ order_id: "o-1", expected_version: 7 });
    expect(posts[0]).not.toHaveProperty("paid_on");
  });
});

describe("money typed into «Pagar»", () => {
  const open = async () => {
    const posts = stub();
    render(<FinanzasPagarPage navigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar pago" }));
    return posts;
  };

  it("reads «1.250.000» as pesos, not as 1", async () => {
    const posts = await open();
    fireEvent.change(screen.getByLabelText("Monto (CLP)"), { target: { value: "$ 1.250.000" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ amount_original: 1_250_000, amount_clp: 1_250_000 });
  });

  it("reads «1250,00» and «1.250.000,00» as whole pesos (zero decimals)", async () => {
    const posts = await open();
    fireEvent.change(screen.getByLabelText("Monto (CLP)"), { target: { value: "1.250.000,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ amount_original: 1_250_000 });
  });

  it("refuses decimals instead of storing «1250000,50» as 125000050", async () => {
    const posts = await open();
    fireEvent.change(screen.getByLabelText("Monto (CLP)"), { target: { value: "1250000,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(posts).toHaveLength(0);
  });

  it("a second submit of the same intent carries the same Idempotency-Key", async () => {
    const posts = await open();
    const form = screen.getByRole("button", { name: "Registrar pedido" }).closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(posts.length).toBeGreaterThan(0));
    expect(new Set(keys).size).toBe(1);
  });
});

describe("one Idempotency-Key per order", () => {
  it("a drawer reopened for a different order after a failed save does not reuse the first order's key", async () => {
    const second = { opportunity_id: "case-3", title: "Centrífuga ficticia", supplier_name: "Proveedor Otro", supplier_org_id: null, estimated_cost_clp: 700_000 };
    const posts = stub(ORDER, 503, [second]);
    render(<FinanzasPagarPage navigate={vi.fn()} />);
    const buttons = await screen.findAllByRole("button", { name: "Confirmar pago" });
    fireEvent.click(buttons[0]);
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    fireEvent.click(screen.getAllByRole("button", { name: "Confirmar pago" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Registrar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((p) => p.opportunity_id)).toEqual(["case-2", "case-3"]);
    expect(new Set(keys).size).toBe(2);
  });
});

describe("editing a CLP supplier order", () => {
  it("sends the new amount as amount_clp too, not the stale one", async () => {
    const posts = stub({ ...ORDER, currency: "CLP", amount_original: 1_000_000, amount_clp: 1_000_000 });
    render(<FinanzasPorPagarPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(await screen.findByLabelText(/^Monto \(CLP\)/), { target: { value: "1200000" } });
    fireEvent.click(screen.getByRole("button", { name: "Actualizar pedido" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ amount_original: 1_200_000, amount_clp: 1_200_000 });
  });
});
