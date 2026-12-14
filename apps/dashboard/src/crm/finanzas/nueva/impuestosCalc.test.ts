import { describe, expect, it } from "vitest";
import type { IvaMonth } from "../financeApi";
import { dueText, hasMovement, periodText, resultOf } from "./impuestosCalc";

const m = (over: Partial<IvaMonth> = {}): IvaMonth => ({ period: "2026-10", vat_debit: 0, vat_credit: 0, difference: 0, carried_credit: 0, to_pay: 0, leftover_credit: 0, due_on: "2026-11-20", status: "a_favor", recorded: null, official: null, ...over });

describe("impuestosCalc", () => {
  it("writes periods and due dates in Spanish", () => {
    expect(periodText("2026-10")).toBe("octubre 2026");
    expect(dueText("2026-08-20", "2026-12-14")).toBe("vencido hace 116 días");
    expect(dueText("2026-12-15", "2026-12-14")).toBe("vence en 1 día");
    expect(dueText("2026-12-14", "2026-12-14")).toBe("vence hoy");
  });
  it("reads the result of a month", () => {
    expect(resultOf(m({ to_pay: 5 }))).toEqual({ text: "Pagas", tone: "warn" });
    expect(resultOf(m({ to_pay: 5, status: "pagado" })).text).toBe("Pagado");
    expect(resultOf(m({ leftover_credit: 9 }))).toEqual({ text: "A favor", tone: "good" });
    expect(resultOf(m()).tone).toBe("none");
  });
  it("skips months with nothing in them", () => {
    expect(hasMovement(m())).toBe(false);
    expect(hasMovement(m({ vat_debit: 1 }))).toBe(true);
  });
});
