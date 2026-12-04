import { describe, expect, it } from "vitest";
import { capitalHeadline, dayLabel, groupByWeek, weekLabel, weekStart } from "./calendarioWeeks";
import type { CalendarMovement } from "./financeApi";

// Every value is invented; the repository is public.
const mv = (over: Partial<CalendarMovement>): CalendarMovement => ({
  date: "2026-12-07", amount_clp: 100, direction: "entra", kind: "factura", label: "Cliente Ficticio · factura 1",
  case_id: null, estimated: false, overdue: false, ...over,
});

describe("groupByWeek", () => {
  it("puts Monday to Sunday in one week and Monday of the next in another", () => {
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // a Sunday
    expect(weekStart("2026-12-07")).toBe("2026-12-07"); // a Monday
    const g = groupByWeek([mv({ date: "2026-12-06" }), mv({ date: "2026-12-07" }), mv({ date: "2026-12-13" })]);
    expect(g.weeks.map((w) => [w.start, w.items.length])).toEqual([["2026-11-30", 1], ["2026-12-07", 2]]);
  });

  it("sums entra and sale per week and carries the running balance, starting from the overdue ones", () => {
    const g = groupByWeek([
      mv({ date: "2026-11-20", amount_clp: 500, overdue: true }),
      mv({ date: "2026-12-07", amount_clp: 1000 }),
      mv({ date: "2026-12-08", amount_clp: 400, direction: "sale", kind: "pedido_proveedor" }),
      mv({ date: "2026-12-15", amount_clp: 900, direction: "sale", kind: "pedido_proveedor" }),
    ]);
    expect(g.overdue).toHaveLength(1);
    expect(g.overdueNet).toBe(500);
    expect(g.weeks.map((w) => [w.entra, w.sale, w.saldo])).toEqual([[1000, 400, 1100], [0, 900, 200]]);
  });

  it("labels weeks relative to today", () => {
    expect(weekLabel("2026-11-30", "2026-12-04")).toBe("Esta semana");
    expect(weekLabel("2026-12-07", "2026-12-04")).toBe("Próxima semana");
    expect(weekLabel("2026-12-21", "2026-12-04")).toBe(`Semana del ${dayLabel("2026-12-21")}`);
  });
});

describe("capitalHeadline", () => {
  const money = (n: number) => `$${n}`;
  it("says how much, by when and when it comes back", () => {
    expect(capitalHeadline({ amount: 1000, needed_by: "2026-12-10", recovers_on: "2027-01-15" }, money))
      .toBe("Sebastián necesita poner ~$1000 antes del 10 dic; le vuelve hacia el 15 ene.");
  });
  it("says so when it does not come back, or when no capital is needed", () => {
    expect(capitalHeadline({ amount: 5, needed_by: "2026-12-10", recovers_on: null }, money)).toContain("no le vuelve");
    expect(capitalHeadline({ amount: 0, needed_by: null, recovers_on: null }, money)).toContain("no necesita");
  });
});
