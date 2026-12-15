import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../../api/authClient";
import { AuthSessionContext } from "../../../context/AuthSessionContext";
import { clearResourceCache } from "../../useResource";
import { GastosPage } from "./GastosPage";

const row = (id: string, supplier: string, paid_by: string | null) => ({
  id: `supplier_order_id:${id}`, kind: "caso", date: "2026-12-07", supplier, description: "Pedido 1", currency: "CLP", neto: 100000, exento: 0, iva: 19000, total: 119000, amount_kind: "calculado",
  case: { id: "c1", title: "Cotización 00001-26 — Cliente Demo", org_name: "Cliente Demo" }, paid_by, paid_on: null, paid: null, estado: "sin_fecha_de_pago", group: "caso", estimado: false, version: 1, source: "pedido",
  refs: { supplier_order_id: id, purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null }, allocated_clp: 0, pending_clp: 119000, documents: [], payments: [],
});
const bucket = { neto: 200000, exento: 0, iva: 38000, total: 238000, count: 2, sin_dato: 1, dinero_salido: { total: 0, count: 0 }, paid_by: { sebastian: { total: 0, count: 0 }, tatiana: { total: 119000, count: 1 }, sin_dato: { total: 119000, count: 1 } } };
const totals = { ...bucket, total_sin_duplicar: 0, aduana_iva_pagado: { total: 0, count: 0 }, notas_credito: { total: 0, count: 0 }, caso: bucket, empresa: bucket, impuesto: bucket, retiro: bucket, all: bucket, estado: { pagado: { total: 0, count: 0 }, sin_fecha_de_pago: { total: 238000, count: 2 }, por_pagar: { total: 0, count: 0 }, estimado: { total: 0, count: 0 }, aduana: { total: 0, count: 0 } } };
const session = { status: "authenticated", operator: { email: "x@example.test", role: "admin" }, caseCommandsEnabled: true, crmAuthoringEnabled: true } as unknown as AuthSessionState;
afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("the picked rows follow the filter", () => {
  it("applies only to the rows still on screen and says how many are hidden", async () => {
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (init?.method === "POST") { posts.push(u + " " + String(init.body)); return Promise.resolve(new Response(JSON.stringify({ version: 2 }), { status: 200, headers: { "Content-Type": "application/json" } })); }
      const body = u.includes("/gastos") ? { period: null, rows: [row("o1", "Proveedor Uno", null), row("o2", "Proveedor Dos", "tatiana")], totals } : {};
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><GastosPage navigate={() => undefined} /></AuthSessionContext.Provider>);
    await screen.findAllByText(/Proveedor Uno/);
    fireEvent.click(screen.getByRole("checkbox", { name: /Elegir todas/ }));
    expect(await screen.findByText(/2 filas/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Falta dato/ }));
    await waitFor(() => expect(screen.getByText(/1 elegida está oculta por el filtro/)).toBeInTheDocument());
    const bar = screen.getByText(/1 fila ·/).closest("section") ?? document.body;
    fireEvent.click(within(bar as HTMLElement).getByRole("button", { name: "Sebastián" }));
    await waitFor(() => expect(posts.length).toBe(1));
    expect(posts[0]).toContain("o1");
    expect(posts.join("")).not.toContain("o2");
  });
});
