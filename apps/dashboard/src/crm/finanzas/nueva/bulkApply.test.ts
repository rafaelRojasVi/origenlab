import { describe, expect, it, vi } from "vitest";
import { applyBulk, undoBulk, type BulkRow } from "./bulkApply";

const row = (id: string, version = 1): BulkRow => ({ id, kind: "supplier_order", subjectId: `s-${id}`, version, paid_by: null, paid_on: null });
const api = () => ({ setPaidBy: vi.fn(async (..._a: unknown[]) => ({})), setPaidOn: vi.fn(async (..._a: unknown[]) => ({})) });

describe("applyBulk", () => {
  it("sends one payer and one date command per row, the date at the version the payer left", async () => {
    const a = api();
    const r = await applyBulk([row("a", 3), row("b", 5)], { paid_by: "tatiana", paid_on: "2026-12-10" }, a, String);
    expect(r.done).toHaveLength(2);
    expect(a.setPaidBy).toHaveBeenCalledWith("supplier_order", "s-a", 3, "tatiana");
    expect(a.setPaidOn).toHaveBeenCalledWith("supplier_order", "s-a", 4, "2026-12-10");
    expect(a.setPaidOn).toHaveBeenCalledWith("supplier_order", "s-b", 6, "2026-12-10");
  });
  it("lists a failed row with its reason and still does the rest", async () => {
    const a = api();
    a.setPaidBy.mockImplementation(async (_k: unknown, id: unknown) => { if (id === "s-b") throw new Error("stale"); return {}; });
    const r = await applyBulk([row("a"), row("b"), row("c")], { paid_by: "sebastian" }, a, (e) => `razón ${(e as Error).message}`);
    expect(r.done.map((x) => x.id)).toEqual(["a", "c"]);
    expect(r.failed).toEqual([{ row: expect.objectContaining({ id: "b" }), reason: "razón stale" }]);
  });
  it("a half-done row says so and is kept for the undo", async () => {
    const a = api();
    a.setPaidOn.mockRejectedValue(new Error("x"));
    const r = await applyBulk([row("a")], { paid_by: "tatiana", paid_on: "2026-12-10" }, a, String);
    expect(r.failed[0].reason).toMatch(/sí se guardó/);
    expect(r.applied).toEqual([{ row: expect.objectContaining({ id: "a" }), by: true, on: false }]);
  });
  it("undo puts back the previous payer and date", async () => {
    const a = api();
    await undoBulk([{ row: { ...row("a", 3), paid_by: "sebastian", paid_on: "2026-12-01" }, by: true, on: true }], a);
    expect(a.setPaidBy).toHaveBeenCalledWith("supplier_order", "s-a", 5, "sebastian");
    expect(a.setPaidOn).toHaveBeenCalledWith("supplier_order", "s-a", 6, "2026-12-01");
  });
});
