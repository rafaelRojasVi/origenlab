import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useWrites } from "./useWrites";

describe("useWrites", () => {
  it("on a lost connection: puts the page back, answers in Spanish and does NOT reload (the page must not turn into an error)", async () => {
    const patch = vi.fn();
    const reload = vi.fn();
    const { result } = renderHook(() => useWrites<{ n: number }>({ n: 1 }, patch, reload));
    let out: string | null = null;
    await act(async () => { out = await result.current.run("a", (d) => ({ n: d.n + 1 }), () => Promise.reject(new TypeError("Failed to fetch")), "ok", { inline: true }); });
    expect(out).toMatch(/Revisa la conexión/);
    expect(out).not.toMatch(/Failed to fetch/);
    expect(reload).not.toHaveBeenCalled();
    expect(patch).toHaveBeenLastCalledWith(expect.any(Function));
    expect(patch.mock.calls.at(-1)![0]({ n: 5 })).toEqual({ n: 1 });
  });
  it("while a save is on its way, closing the tab asks first", async () => {
    let finish: () => void = () => {};
    const { result } = renderHook(() => useWrites<{ n: number }>({ n: 1 }, vi.fn(), vi.fn()));
    let p: Promise<unknown> = Promise.resolve();
    await act(async () => { p = result.current.run("a", (d) => d, () => new Promise<void>((r) => { finish = r; }), "ok"); });
    const during = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(during);
    expect(during.defaultPrevented).toBe(true);
    await act(async () => { finish(); await p; });
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});
