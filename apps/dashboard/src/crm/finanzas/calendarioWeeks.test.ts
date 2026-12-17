import { describe, expect, it } from "vitest";
import { capitalHeadline, chipActor, chipTone, clpShort, dayLabel, groupByWeek, headerFor, mergeOrders, monthGrid, monthSummary, shiftMonth, weekLabel, weekStart } from "./calendarioWeeks";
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
      .toBe("Sebastián necesita poner ~$1000 antes del 10 dic, si todo lo sin dato fuera suyo; le vuelve hacia el 15 ene.");
  });
  it("says so when it does not come back, or when no capital is needed", () => {
    expect(capitalHeadline({ amount: 5, needed_by: "2026-12-10", recovers_on: null }, money)).toContain("no le vuelve");
    expect(capitalHeadline({ amount: 0, needed_by: null, recovers_on: null }, money)).toContain("no necesita");
  });
});

describe("month view", () => {
  it("covers December 2026 in Monday-first weeks, marks today and sums each day", () => {
    const weeks = monthGrid([
      mv({ date: "2026-12-07", amount_clp: 1000 }),
      mv({ date: "2026-12-07", amount_clp: 400, direction: "sale", kind: "pedido_proveedor" }),
    ], "2026-12", "2026-12-09");
    expect(weeks).toHaveLength(5);
    expect(weeks[0]![0]!.date).toBe("2026-11-30");
    expect(weeks[0]![0]!.inMonth).toBe(false);
    expect(weeks[4]![6]!.date).toBe("2027-01-03");
    const mon = weeks[1]![0]!;
    expect([mon.date, mon.entra, mon.sale, mon.items.length]).toEqual(["2026-12-07", 1000, 400, 2]);
    expect(weeks.flat().filter((d) => d.today).map((d) => d.date)).toEqual(["2026-12-09"]);
  });

  it("totals the month: IVA apart from supplier payments, saldo = entra - sale - IVA", () => {
    const s = monthSummary([
      mv({ amount_clp: 1000 }),
      mv({ amount_clp: 300, direction: "sale", kind: "pedido_proveedor" }),
      mv({ amount_clp: 100, direction: "sale", kind: "iva" }),
      mv({ date: "2027-01-05", amount_clp: 999 }),
    ], "2026-12");
    expect(s).toEqual({ entra: 1000, sale: 300, iva: 100, saldo: 600 });
  });

  it("the current month's header is the forecast row (overdue counted), other months sum their own movements", () => {
    const moves = [mv({ date: "2026-11-24", amount_clp: 700, overdue: true }), mv({ amount_clp: 1000 })];
    const row = { month: "2026-12", entra: 1700, sale_proveedores: 0, iva: 0, saldo: 1700 };
    expect(headerFor(moves, "2026-12", "2026-12-09", [row])).toEqual({ entra: 1700, sale: 0, iva: 0, saldo: 1700, includesOverdue: true });
    expect(headerFor(moves, "2026-11", "2026-12-09", [row]).includesOverdue).toBe(false);
    expect(headerFor(moves, "2026-12", "2026-12-09", undefined).entra).toBe(1000);
  });

  it("moves across the year end", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("names the type and who acts, and shortens the amounts", () => {
    expect(chipTone(mv({ kind: "iva", direction: "sale" }))).toBe("iva");
    expect(chipTone(mv({ kind: "pedido_proveedor", direction: "sale" }))).toBe("sale");
    expect(chipActor(mv({ kind: "pedido_proveedor", direction: "sale" }))).toBe("Seba transfiere");
    expect(chipActor(mv({ kind: "iva", direction: "sale" }))).toBe("Tati paga IVA");
    expect(chipActor(mv({ kind: "factura", estimated: true }))).toBe("Tati emite, cliente paga");
    expect(chipActor(mv({ kind: "anticipo" }))).toBe("Cliente paga anticipo");
    expect([clpShort(1_250_000), clpShort(350_400), clpShort(900)]).toEqual(["$1,3 M", "$350 mil", "$900"]);
  });
});

describe("mergeOrders", () => {
  it("shows one row per supplier order placed on one day: amounts and the original currency summed, no single case link", () => {
    const order = { kind: "pedido_proveedor" as const, direction: "sale" as const, label: "Proveedor Ficticio — pedido 9-99 · pedido a proveedor", date: "2026-12-02", overdue: true, estimado: true };
    const input = [
      mv({ ...order, amount_clp: 300, case_id: "a", original: { amount: 1.5, currency: "USD" } }),
      mv({ date: "2026-12-03", amount_clp: 50 }),
      mv({ ...order, amount_clp: 700, case_id: "b", original: { amount: 2.25, currency: "USD" } }),
      mv({ ...order, date: "2026-12-09", amount_clp: 40, case_id: "c" }),
    ];
    const out = mergeOrders(input);
    expect(out.map((m) => [m.date, m.amount_clp, m.case_id])).toEqual([["2026-12-02", 1000, null], ["2026-12-03", 50, null], ["2026-12-09", 40, "c"]]);
    expect(out[0].original).toEqual({ amount: 3.75, currency: "USD" });
    expect(input[0].amount_clp).toBe(300); // the API's rows are left as they came
  });
});
