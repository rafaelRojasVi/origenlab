import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "./fixture";
import { loadPanelSnapshot, snapshotFromFin } from "./loader";

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.FIN;
});

describe("loadPanelSnapshot", () => {
  it("resolves null when no source answers", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))));
    expect(await loadPanelSnapshot({ localScript: null })).toBeNull();
  });

  it("resolves null when the API call itself fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    expect(await loadPanelSnapshot({ localScript: null })).toBeNull();
  });

  it("turns a window.FIN-shaped object into an independent typed snapshot", async () => {
    window.FIN = structuredClone(fixtureSnapshot);
    const snap = await loadPanelSnapshot({ localScript: "/__fin-local/data.js" });
    expect(snap).toEqual(fixtureSnapshot);
    expect(snap).not.toBe(window.FIN);
    expect(snap?.ventas[0].caso_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("falls back to the API snapshot", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(fixtureSnapshot), { status: 200, headers: { "Content-Type": "application/json" } }))));
    expect(await loadPanelSnapshot({ localScript: null })).toEqual(fixtureSnapshot);
  });

  it("rejects an object with a block missing", () => {
    const { calendario: _drop, ...partial } = fixtureSnapshot;
    expect(snapshotFromFin(partial)).toBeNull();
    expect(snapshotFromFin(null)).toBeNull();
    expect(snapshotFromFin("x")).toBeNull();
  });
});
