import { describe, expect, it } from "vitest";
import { cashHeadline, niceTicks } from "./hoyChart";
import { clp, dueChip, millions, shortDate } from "./hoyFormat";

const cell = (days: number, saldo: number) => ({ days, until: "2027-01-01", entra: 0, sale: 0, saldo });

describe("«Hoy» helpers", () => {
  it("words the cash headline from the 30/60/90 cells", () => {
    const m = (n: number) => millions(n, true);
    expect(cashHeadline([cell(30, -3_000_000), cell(60, 2_000_000), cell(90, 2_000_000)], m)).toContain("faltan ≈ $3,00 M. A los 60 días se da vuelta a +$2,00 M");
    expect(cashHeadline([cell(30, -1), cell(60, -1), cell(90, -1)], m)).toContain("sigue faltando");
    expect(cashHeadline([cell(30, 5_000_000), cell(60, 1), cell(90, -2_000_000)], m)).toContain("A los 90 días faltan");
    expect(cashHeadline([cell(30, 5_000_000), cell(60, 1), cell(90, 2)], m)).toMatch(/^En 30 días sobran/);
  });

  it("gives the axis round gridlines that always include zero", () => {
    const { ticks, lo, hi } = niceTicks(-3_100_000, 3_300_000);
    expect(ticks).toContain(0);
    expect(lo).toBeLessThanOrEqual(-3_100_000);
    expect(hi).toBeGreaterThanOrEqual(3_300_000);
  });

  it("formats pesos, dates and urgency", () => {
    expect(clp(-325_000)).toBe("−$ 325.000");
    expect(shortDate("2027-01-05", 2026)).toBe("5 ene 2027");
    expect(dueChip(3, "2026-12-04", "2026-12-07", "Vencida")).toEqual({ tone: "bad", text: "Vencida hace 3 días" });
    expect(dueChip(0, "2026-12-08", "2026-12-07", "Vencida")).toEqual({ tone: "warn", text: "Vence mañana, 8 dic" });
  });
});
