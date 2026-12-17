import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import type { VentaFicha } from "./financeApi";
import { VentaFichaDrawer } from "./nueva/VentaFicha";

// Every value below is invented; the repository is public.
const ID = "0b6c1e2a-0000-4000-8000-00000000000b";
const FICHA: VentaFicha = {
  case_id: ID, title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01", distributed_on: null, distributed: null,
  sale: { neto: 1_000_000, iva: 190_000, total: 1_190_000 },
  cost: { kind: "mixto", neto: 500_000, iva: 95_000, total: 595_000, lines: [
    { supplier: "Proveedor Demo", source: "Pedido Demo", total: 400_000, kind: "pedido" },
    { supplier: "Cotización", source: "Gastos de importación", total: 150_000, kind: "est_import" },
  ] as VentaFicha["cost"]["lines"] },
  iva_a_pagar_venta: 95_000, renta: { rate: null, reserva: 0 }, ganancia_real: 400_000, split_pct: 0.5,
  sebastian: { capital: 400_000, capital_puesto: 400_000, mitad: 200_000, total: 600_000 }, tatiana: { mitad: 200_000 },
  cobrado: 1_190_000, por_cobrar: 0, timeline: [], warnings: ["falta el costo real de importación: la ganancia usa el estimado de la cotización"],
  won_amount: { quoted_net: 1_000_000, oc_net: null, case_version: 3 },
};
const session = { kind: "signed_in", method: "google_profile", operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "sales" }, caseCommandsEnabled: true, crmAuthoringEnabled: true } as AuthSessionState;

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("a sale with a real order and an estimated import", () => {
  it("says the cost is mixed, marks the import line as estimated and shows the API's warning", async () => {
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const known = url.includes("/finance/venta/") || url.includes("/finance/ocs");
      const body = url.includes("/finance/venta/") ? FICHA : { items: [{ opportunity_id: ID, title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-12-01", purchase_orders: [], supplier_orders: [], steps: [], falta: null, terminada: true, total_con_iva: 1_190_000, ganancia_real: 400_000, cost_kind: "mixto" }] };
      return Promise.resolve(new Response(JSON.stringify(body), { status: known ? 200 : 404, headers: { "Content-Type": "application/json" } }));
    }));
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><VentaFichaDrawer id={ID} navigate={() => undefined} onClose={() => undefined} /></AuthSessionContext.Provider>);
    expect(await screen.findByText(/Costo mixto: pedido real, importación estimada/)).toBeInTheDocument();
    expect(screen.getByText("Fletes y aduana (estimado)")).toBeInTheDocument();
    expect(screen.getByText(/Falta el costo real de la importación/)).toBeInTheDocument();
    expect(screen.getByText("estimado", { selector: "span" })).toBeInTheDocument();
  });
});
