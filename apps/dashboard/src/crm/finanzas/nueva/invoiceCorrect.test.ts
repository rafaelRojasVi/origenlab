import { describe, expect, it, vi } from "vitest";
import { correctPayment } from "./invoiceCorrect";

describe("correctPayment", () => {
  it("removes the old payment, then registers the right one at the invoice's new version", async () => {
    const pay = vi.fn(async () => ({}));
    const out = await correctPayment({ unpay: async () => ({}), versionNow: async () => 5, pay });
    expect(out).toEqual({ ok: true });
    expect(pay).toHaveBeenCalledWith(5);
  });
  it("step 1 failing changes nothing", async () => {
    const pay = vi.fn();
    expect(await correctPayment({ unpay: async () => { throw new Error("x"); }, versionNow: async () => 1, pay })).toMatchObject({ ok: false, step: 1 });
    expect(pay).not.toHaveBeenCalled();
  });
  it("step 2 failing is reported as step 2: the invoice is left without that payment", async () => {
    expect(await correctPayment({ unpay: async () => ({}), versionNow: async () => 2, pay: async () => { throw new Error("x"); } })).toMatchObject({ ok: false, step: 2 });
  });
});
