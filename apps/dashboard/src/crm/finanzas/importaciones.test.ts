import { describe, expect, it } from "vitest";
import type { Envio } from "./financeApi";
import { costLine, defaultShares, estimateLine } from "./importaciones";

const clp = (n: number) => `$ ${n.toLocaleString("es-CL")}`;
const ENVIO: Envio = {
  id: "d1", kind: "envio", date: "2026-10-20", goods: 4_000_000, landing: 1_000_000, landing_pct: 25, documents: [], cases: [],
  unassigned: 0, estimate_missing: 0,
  comparison: { estimated: 500_000, real: 1_000_000, difference: 500_000, difference_pct: 100 },
};

describe("defaultShares", () => {
  it("never gives a negative share and always sums to exactly 100", () => {
    const s = defaultShares([1000, 1000, 1000, 1000, 1000, 1000, 1]);
    expect(s.every((x) => x > 0)).toBe(true);
    expect(Math.round(s.reduce((a, b) => a + b, 0) * 1000)).toBe(100000);
    expect(defaultShares([1, 1, 1])).toEqual([33.334, 33.333, 33.333]);
  });
  it("splits in proportion to each sale neto and adds up to 100", () => {
    expect(defaultShares([3_000_000, 1_000_000])).toEqual([75, 25]);
    
  });
  it("splits equally when a sale neto is unknown", () => {
    expect(defaultShares([3_000_000, null])).toEqual([50, 50]);
    expect(defaultShares([])).toEqual([]);
    expect(defaultShares([5])).toEqual([100]);
  });
});

describe("envío texts", () => {
  it("says what it cost to bring and how far the estimate was", () => {
    expect(costLine(ENVIO, clp)).toBe("Costó traerla $ 1.000.000 (25 % de la mercadería).");
    expect(estimateLine(ENVIO, clp)).toBe("Las cotizaciones estimaban $ 500.000 · real $ 1.000.000 · diferencia +$ 500.000 (+100 %)");
  });
  it("says nothing without a comparison and explains a missing estimate", () => {
    expect(estimateLine({ ...ENVIO, comparison: null }, clp)).toBeNull();
    expect(estimateLine({ ...ENVIO, estimate_missing: 1, comparison: { estimated: null, real: 5, difference: null, difference_pct: null } }, clp))
      .toBe("Alguna cotización no tiene costo de importación estimado.");
  });
});
