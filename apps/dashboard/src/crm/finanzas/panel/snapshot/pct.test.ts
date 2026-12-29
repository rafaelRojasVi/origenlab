import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "./fixture";
import { pctCobrado } from "./pct";

describe("pctCobrado", () => {
  it("reads the stored percent (0..100) as a whole number", () => {
    expect(pctCobrado({ pct_cobrado: 50 })).toBe(50);
    expect(pctCobrado({ pct_cobrado: 82.8 })).toBe(83);
    expect(pctCobrado({ pct_cobrado: 100 })).toBe(100);
  });
  it("the fixture holds percents, as the real data", () => {
    expect(fixtureSnapshot.ventas.map(pctCobrado)).toEqual([100, 50, 0, 0]);
  });
});
