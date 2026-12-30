import { afterEach, describe, expect, it, vi } from "vitest";
import { OperatorApiError } from "../../api/operatorClient";
import { postOnce } from "./financeApi";

const keyOf = (call: unknown) => ((call as [string, RequestInit])[1].headers as Record<string, string>)["Idempotency-Key"];

describe("postOnce: one key per save", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a lost answer keeps the key; a refusal or success renews it; a changed body is a new save", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockImplementationOnce(async () => new Response(JSON.stringify({}), { status: 422 }))
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const path = "/v2/commands/upsert-expense";
    await expect(postOnce(path, { amount_clp: 1 })).rejects.toThrow();
    await expect(postOnce(path, { amount_clp: 1 })).rejects.toThrow();
    await expect(postOnce(path, { amount_clp: 1 })).rejects.toBeInstanceOf(OperatorApiError); // 422: refused
    await postOnce(path, { amount_clp: 1 });
    await postOnce(path, { amount_clp: 2 });
    const keys = fetchMock.mock.calls.map(keyOf);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]); // the refusal came on the same key (nothing was recorded)
    expect(keys[3]).not.toBe(keys[0]); // new try after a refusal
    expect(keys[4]).not.toBe(keys[3]);
  });
});
