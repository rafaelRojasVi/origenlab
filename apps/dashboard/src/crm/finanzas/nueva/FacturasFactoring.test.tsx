import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthSessionContext } from "../../../context/AuthSessionContext";
import type { AuthSessionState } from "../../../api/authClient";
import { clearResourceCache } from "../../useResource";
import { useState } from "react";
import { FacturasVenta } from "./FacturasVenta";

/** The page keeps the open invoice in the address; here a state stands in for it. */
function Routed() { const [id, setId] = useState<string | null>(null); return <FacturasVenta id={id} navigate={(_s, i) => setId(i ?? null)} />; }

// Every value below is invented; the repository is public.
const INV = (over: Record<string, unknown> = {}) => ({
  id: "inv-1", doc_type: 33, folio: 501, date: "2026-11-01", client: "Cliente Demo SpA", case: null, version: 3,
  neto: 840_336, exento: 0, iva: 159_664, total: 1_000_000, cobrado: 0, por_cobrar: 0, alertas: ["falta_liquidacion", "pago_podria_ser_la_liquidacion"],
  payments: [{ id: "pay-1", paid_on: "2026-11-05", amount_clp: 1_000_000, posible_liquidacion: true }], documents: [], attach_to: { subject_kind: "invoice", subject_id: "inv-1" },
  cesion: { id: "ces-1", version: 2, ceded_on: "2026-11-02", factor_name: "Factoring Demo", factor_rut: null, amount_ceded: 1_000_000, recibido_clp: 0, retenido_clp: 0, descuento_clp: 0,
    estado: "cedida_sin_liquidar", falta_liquidacion: true, attach_to: { subject_kind: "invoice_cession", subject_id: "ces-1" }, documents: [], payouts: [] },
  ...over,
});
function stub() {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") { posts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> }); return json({ ok: true }); }
    if (path.endsWith("/facturas-venta")) return json({ period: null, rows: [INV()], totals: { total: 1_000_000, cobrado: 0, por_cobrar: 0 } });
    return json({}, 404);
  }));
  return posts;
}
const session = { kind: "signed_in", method: "google_profile", operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" }, caseCommandsEnabled: true, crmAuthoringEnabled: true } as AuthSessionState;
afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("a ceded invoice", () => {
  it("says it is ceded, explains both alerts with what to do, and registers the settlement with a retention", async () => {
    const posts = stub();
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><Routed /></AuthSessionContext.Provider>);
    fireEvent.click((await screen.findAllByText("501"))[0]);
    expect(await screen.findByText("Cedida a factoring")).toBeInTheDocument();
    expect(screen.getByText(/todavía no liquida/)).toBeInTheDocument();
    expect(screen.getByText(/parece ser el depósito del factoring/)).toBeInTheDocument();
    // A client payment that looks like the deposit offers the one-click path instead of «quita el pago».
    fireEvent.click(screen.getByRole("button", { name: "Es la liquidación del factoring" }));
    expect(posts.some((p) => p.path === "/v2/commands/convert-payment-to-payout")).toBe(false);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Sí, es la liquidación" }));
    await waitFor(() => expect(posts.map((p) => p.path)).toContain("/v2/commands/convert-payment-to-payout"));
    expect(posts.find((p) => p.path === "/v2/commands/convert-payment-to-payout")!.body).toMatchObject({ payment_id: "pay-1" });
    fireEvent.click(screen.getByRole("button", { name: "+ Registrar liquidación" }));
    fireEvent.change(screen.getByLabelText(/Fecha en que te depositaron/), { target: { value: "10-11-2026" } });
    fireEvent.change(screen.getByLabelText(/Monto que te depositaron/), { target: { value: "900.000" } });
    fireEvent.change(screen.getByLabelText(/Monto que el factoring retiene/), { target: { value: "50.000" } });
    expect(await screen.findByText(/Descuento del factoring/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar liquidación" }));
    await waitFor(() => expect(posts.some((p) => p.path === "/v2/commands/record-cession-payout")).toBe(true));
    expect(posts.find((p) => p.path === "/v2/commands/record-cession-payout")!.body).toMatchObject({ cession_id: "ces-1", paid_on: "2026-11-10", amount_received: 900_000, retained_amount: 50_000 });
  });
});
