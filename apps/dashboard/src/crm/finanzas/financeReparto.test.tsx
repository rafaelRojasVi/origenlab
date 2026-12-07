import "@testing-library/jest-dom";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../useResource";
import type { IvaData, RepartoData, VentasData } from "./financeApi";
import { FinanzasContabilidadPage } from "./FinanzasContabilidadPage";
import { repartoHeadline } from "./repartoHeadline";

// Every value below is invented; the repository is public.
const REPARTO: RepartoData = {
  month: "2026-11", entro: 595_000, iva: 47_500, capital: 297_500, reserva: 1_250, ganancia: 248_750, gastos: 220_000,
  gastos_registrados: 420_000, a_repartir: 28_750, split_pct: 0.5,
  sebastian: { capital: 297_500, mitad: 14_375, reembolso: 0, total: 311_875 },
  tatiana: { mitad: 14_375, reembolso: 200_000, total: 214_375 },
  ventas: [{ case_id: "0b6c1e2a-0000-4000-8000-000000000001", title: "Balanza", org_name: "Instituto Ficticio", cost_kind: "estimado", entro: 595_000, ganancia: 248_750 }],
  sin_ficha: [{ folio: 987, case_id: null, paid_on: "2026-11-10", amount: 50_000, reason: "la factura no está ligada a un caso" }],
  warnings: ["«Balanza»: costo estimado, no real"],
};
const IVA: IvaData = { today: "2026-12-04", months: [], giros: [] };
const VENTAS: VentasData = { today: "2026-12-04", days: 90, items: [] };
const clp = (n: number) => `$ ${n.toLocaleString("es-CL")}`;

afterEach(() => {
  vi.unstubAllGlobals();
  clearResourceCache();
});

describe("«Reparto del mes»", () => {
  it("says who gets what first", () => {
    expect(repartoHeadline(REPARTO, clp)).toBe(
      "En noviembre entraron $ 595.000. A Sebastián $ 311.875 (capital $ 297.500 + mitad $ 14.375) · a Tatiana $ 214.375");
    expect(repartoHeadline({ ...REPARTO, entro: 0 }, clp)).toBe("En noviembre no entró ningún pago.");
  });

  it("shows the math, the sale linked to its ficha, the unmatched payment and the warning", async () => {
    const months: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
      const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
      if (url.pathname === "/v2/workspace/finance/reparto") { months.push(url.searchParams.get("month") ?? ""); return json(REPARTO); }
      if (url.pathname === "/v2/workspace/finance/ventas") return json(VENTAS);
      return url.pathname === "/v2/workspace/finance/iva" ? json(IVA) : Promise.resolve(new Response("{}", { status: 404 }));
    }));
    render(<FinanzasContabilidadPage navigate={() => undefined} />);
    const headline = await screen.findByTestId("reparto-headline");
    expect(headline).toHaveTextContent(/^En noviembre entraron/);
    expect(months[0]).toBe("2026-12");
    const section = headline.closest("section")!;
    expect(within(section).getByText("= A repartir")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "Instituto Ficticio" })).toHaveAttribute("href", "#/finanzas/venta/0b6c1e2a-0000-4000-8000-000000000001");
    expect(within(section).getByText(/Sin ficha: factura 987/)).toBeInTheDocument();
    expect(within(section).getByText("«Balanza»: costo estimado, no real")).toBeInTheDocument();
    await waitFor(() => expect(section).toBeInTheDocument());
  });
});
