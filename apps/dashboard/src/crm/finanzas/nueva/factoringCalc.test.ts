import { describe, expect, it } from "vitest";
import { cesionAlerts, checkSettlement } from "./factoringCalc";

const c = { amount_ceded: 1_000_000, recibido_clp: 0, retenido_clp: 0, descuento_clp: 0, payouts: [] };
describe("factoring", () => {
  it("names each alert with what to do", () => {
    const a = cesionAlerts(["falta_liquidacion", "pagos_de_cliente_no_cuentan"]);
    expect(a.map((x) => x.key)).toEqual(["falta_liquidacion", "pagos_de_cliente_no_cuentan"]);
    expect(a[0].fix).toMatch(/Registrar liquidación/);
    expect(cesionAlerts(undefined)).toEqual([]);
  });
  it("the discount is what is left after what was received and retained; over the ceded amount is refused", () => {
    expect(checkSettlement(c, 900_000, 50_000)).toEqual({ descuento: 50_000, error: null });
    expect(checkSettlement(c, 900_000, 150_000).error).toMatch(/pasa del monto cedido/);
    const settled = { ...c, payouts: [{ id: "p", kind: "payout" as const, paid_on: "2026-12-01", amount_clp: 900_000, retained_clp: 50_000, document_id: null }] };
    expect(checkSettlement(settled, 40_000, 0).descuento).toBe(10_000);
  });
});
