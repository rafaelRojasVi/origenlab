import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import type { VentaFicha } from "./financeApi";
import { AdvanceReceived } from "./AdvanceReceived";

// Every value below is invented; the repository is public.
const ID = "0b6c1e2a-0000-4000-8000-00000000000a";
const FICHA = (advance: VentaFicha["advance_received"]): VentaFicha => ({
  case_id: ID, title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01", distributed_on: null, distributed: null,
  sale: { neto: 1_000_000, iva: 190_000, total: 1_190_000 },
  cost: { kind: "real", neto: 500_000, iva: 95_000, total: 595_000, lines: [] },
  iva_a_pagar_venta: 95_000, renta: { rate: null, reserva: 0 }, ganancia_real: 500_000, split_pct: 0.5,
  sebastian: null, tatiana: null, cobrado: advance?.clp ?? 0, por_cobrar: 1_190_000 - (advance?.clp ?? 0), timeline: [], warnings: [],
  won_amount: { quoted_net: 1_000_000, oc_net: null, case_version: 7 }, advance_received: advance,
});

const session = {
  kind: "signed_in", method: "google_profile",
  operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" },
  caseCommandsEnabled: true, crmAuthoringEnabled: true,
} as AuthSessionState;

function stubPost() {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    posts.push({ path: new URL(url, "http://localhost").pathname, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }));
  }));
  return posts;
}
const show = (f: VentaFicha, onDone = vi.fn()) =>
  render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><AdvanceReceived f={f} onDone={onDone} patch={vi.fn()} /></AuthSessionContext.Provider>);

afterEach(() => vi.unstubAllGlobals());

describe("«Anticipo recibido»", () => {
  it("defaults to half the sale with IVA and posts the day and amount at the case version shown", async () => {
    const posts = stubPost();
    const onDone = vi.fn();
    show(FICHA(null), onDone);
    fireEvent.click(screen.getByRole("button", { name: "Anticipo recibido" }));
    expect(screen.getByLabelText(/Monto con IVA/)).toHaveValue("595000");
    fireEvent.change(screen.getByLabelText(/Fecha en que llegó/), { target: { value: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ path: "/v2/commands/set-case-advance-received",
      body: { opportunity_id: ID, opportunity_version: 7, advance_received_on: "2026-12-02", advance_received_clp: 595_000 } });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it.each([["$ 595.000", true], ["595000.50", false], ["595.000,50", false]])("amount %j is %s", async (typed, ok) => {
    const posts = stubPost();
    show(FICHA(null));
    fireEvent.click(screen.getByRole("button", { name: "Anticipo recibido" }));
    fireEvent.change(screen.getByLabelText(/Monto con IVA/), { target: { value: typed } });
    const save = screen.getByRole("button", { name: "Guardar" });
    if (!ok) return expect(save).toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ advance_received_clp: 595_000 });
  });

  it("shows the advance received and «Quitar» sends both as null", async () => {
    const posts = stubPost();
    show(FICHA({ on: "2026-12-02", clp: 595_000 }));
    expect(screen.getByTestId("anticipo-recibido")).toHaveTextContent(/Anticipo recibido el .*\$ 595\.000/);
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ advance_received_on: null, advance_received_clp: null, opportunity_version: 7 });
  });
});
