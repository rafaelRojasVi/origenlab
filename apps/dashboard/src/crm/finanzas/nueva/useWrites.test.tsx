import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useWrites } from "./useWrites";

const ui = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../../ui", async (orig) => ({ ...(await orig<typeof import("../../ui")>()), toast: ui.toast }));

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
  it("a write with no message stays quiet (a batch shows one summary of its own)", async () => {
    ui.toast.mockClear();
    const { result } = renderHook(() => useWrites<{ n: number }>({ n: 1 }, vi.fn(), vi.fn()));
    await act(async () => { await result.current.run("a", (d) => d, () => Promise.resolve(), ""); });
    expect(ui.toast).not.toHaveBeenCalled();
    await act(async () => { await result.current.run("b", (d) => d, () => Promise.resolve(), "Guardado."); });
    expect(ui.toast).toHaveBeenCalledWith("Guardado.", "good", {});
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
  it("a refused write undoes only itself: the other pending write stays applied", async () => {
    let page = { a: 0, b: 0 };
    const patch = (f: (d: typeof page) => typeof page) => { page = f(page); };
    const { result } = renderHook(() => useWrites<typeof page>(page, patch, vi.fn()));
    let finishA: () => void = () => {};
    let pa: Promise<unknown> = Promise.resolve();
    await act(async () => { pa = result.current.run("a", (d) => ({ ...d, a: 1 }), () => new Promise<void>((r) => { finishA = r; }), "ok", { inline: true }); });
    await act(async () => { await result.current.run("b", (d) => ({ ...d, b: 1 }), () => Promise.reject(new TypeError("Failed to fetch")), "ok", { inline: true }); });
    expect(page).toEqual({ a: 1, b: 0 });
    await act(async () => { finishA(); await pa; });
  });
});
