import { describe, expect, it } from "vitest";
import { cashHeadline, niceTicks } from "./hoyChart";
import { clp, dueChip, millions, shortDate } from "./hoyFormat";

const cell = (days: number, saldo: number) => ({ days, until: "2027-01-01", entra: 0, sale: 0, saldo });

describe("«Hoy» helpers", () => {
  it("words the cash headline as the money Sebastián puts in and when it comes back", () => {
    const m = (n: number) => millions(n);
    const d = (iso: string) => shortDate(iso);
    const low = (amount_clp: number, on: string, recovers_on: string | null) => ({ amount_clp, on, day: 3, recovers_on });
    expect(cashHeadline(low(-3_000_000, "2026-12-12", "2027-01-03"), cell(90, 2_000_000), "2026-12-07", m, d))
      .toBe("Sebastián tiene que poner ≈ $3,00\u00a0M antes del 12 dic. Vuelve a cero hacia el 3 ene.");
    expect(cashHeadline(low(-3_000_000, "2026-12-12", null), cell(90, -1_000_000), "2026-12-07", m, d))
      .toBe("Sebastián tiene que poner ≈ $3,00\u00a0M antes del 12 dic, y a los 90 días todavía tiene ≈ $1,00\u00a0M puestos.");
    expect(cashHeadline(low(-500_000, "2026-12-07", "2026-12-20"), cell(90, 1), "2026-12-07", m, d)).toMatch(/^Sebastián tiene que poner ≈ \$0,50\u00a0M hoy\. Vuelve/);
    expect(cashHeadline(low(0, "2026-12-07", null), cell(90, 2_000_000), "2026-12-07", m, d))
      .toBe("Sebastián no tiene que poner plata en los próximos 90 días: el saldo no baja de cero. A los 90 días quedan libres ≈ $2,00\u00a0M.");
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
