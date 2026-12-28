import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../../useResource";
import { Toaster } from "../../ui";
import { QuitadasPanel, RegistroPanel } from "./RegistroPanel";
import { F29Sheet } from "./F29Sheet";
import type { IvaMonth } from "../financeApi";

const ev = (n: number) => ({ at: `2026-12-${String(10 + (n % 10)).padStart(2, "0")}T10:00:00Z`, who: "Operador", what: "Editó un gasto", event_type: "expense.updated", subject: { kind: "expense", id: `e${n}` }, changes: [], reason: null });
afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("Registro pages through every event", () => {
  it("asks for the next page with an offset and counts from the API's total", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url); urls.push(u);
      const off = Number(new URL(u, "http://x").searchParams.get("offset") ?? 0);
      const items = off === 0 ? Array.from({ length: 3 }, (_, i) => ev(i)) : Array.from({ length: 2 }, (_, i) => ev(10 + i));
      return Promise.resolve(new Response(JSON.stringify({ items, total: 5, offset: off, has_more: off === 0 }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    render(<RegistroPanel onClose={() => {}} />);
    expect(await screen.findByText(/3 de 5 movimientos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ver más \(2 más antiguos\)/ }));
    await waitFor(() => expect(screen.getByText(/5 de 5 movimientos/)).toBeInTheDocument());
    expect(urls.some((u) => u.includes("offset=3"))).toBe(true);
  });
});

describe("F29 sheet", () => {
  it("refuses an empty save", () => {
    render(<F29Sheet month={{ period: "2026-11", to_pay: 0, recorded: null } as unknown as IvaMonth} today="2026-12-15" onClose={() => {}} onSaved={() => {}} />);
    expect((screen.getByRole("button", { name: "Guardar F29" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Escribe al menos el total del F29/)).toBeInTheDocument();
  });
});

describe("Quitadas", () => {
  it("lists what the API says is removed and restores a payment with restore-row-payment", async () => {
    const posts: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (init?.method === "POST") { posts.push({ url: u, body: String(init.body) }); return Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })); }
      const items = [{ kind: "row_payment", id: "grp-1", label: "Pago del 10-12-2026", amount_clp: 50000, removed_at: "2026-12-11T10:00:00Z", removed_by: "Operador", reason: "error", restore: { command: "restore-row-payment", id: "grp-1" } }];
      return Promise.resolve(new Response(JSON.stringify({ items }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    render(<QuitadasPanel onClose={() => {}} />);
    expect(await screen.findByText(/Pago · Pago del 10-12-2026/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    await waitFor(() => expect(posts.length).toBe(1));
    expect(posts[0].url).toContain("restore-row-payment");
    expect(JSON.parse(posts[0].body)).toMatchObject({ payment_group: "grp-1" });
  });

  it("«Deshacer» after a restore removes the row again (a supplier order, with the version the restore answered)", async () => {
    const posts: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (init?.method === "POST") { posts.push({ url: u, body: String(init.body) }); return Promise.resolve(new Response(JSON.stringify({ version: 5 }), { status: 200, headers: { "Content-Type": "application/json" } })); }
      const items = [{ kind: "supplier_order", id: "so-1", label: "Pedido ficticio", amount_clp: 50000, removed_at: "2026-12-11T10:00:00Z", removed_by: "Operador", reason: "error", restore: { command: "restore-supplier-order", id: "so-1", expected_version: 4 } }];
      return Promise.resolve(new Response(JSON.stringify({ items }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    render(<><QuitadasPanel onClose={() => {}} /><Toaster /></>);
    expect(await screen.findByText(/Pedido · Pedido ficticio/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restaurar" }));
    await waitFor(() => expect(posts.length).toBe(1));
    fireEvent.click((await screen.findAllByRole("button", { name: "Deshacer" })).at(-1)!); // toasts pile up across tests: the newest is last
    await waitFor(() => expect(posts.length).toBe(2));
    expect(posts[0].url).toContain("restore-supplier-order");
    expect(posts[1].url).toContain("remove-supplier-order");
    expect(JSON.parse(posts[1].body)).toMatchObject({ order_id: "so-1", expected_version: 5 });
  });
});
