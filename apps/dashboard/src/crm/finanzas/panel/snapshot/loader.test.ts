import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "./fixture";
import { loadPanelSnapshot, snapshotFromApi } from "./loader";

afterEach(() => vi.unstubAllGlobals());

describe("snapshotFromApi", () => {
  it("returns the nine blocks as they came, nulls included (nothing turns a null into 0)", () => {
    const raw = structuredClone(fixtureSnapshot);
    raw.ventas[0].ganancia = { ...raw.ventas[0].ganancia, neto: null, falta: "falta el costo del equipo" };
    raw.movimientos.resumen = { ...raw.movimientos.resumen, saldo_banco_real: null, saldo_banco_falta: "sin cartola" };
    const S = snapshotFromApi(raw);
    expect(S.ventas[0].ganancia.neto).toBeNull();
    expect(S.movimientos.resumen.saldo_banco_real).toBeNull();
  });

  it("refuses an answer with a block missing, naming it, instead of crashing a tab later", () => {
    const { calendario: _quitada, ...sinCalendario } = structuredClone(fixtureSnapshot);
    void _quitada;
    expect(() => snapshotFromApi(sinCalendario)).toThrow(/falta calendario/);
    const { reparto: _r, ...sinReparto } = structuredClone(fixtureSnapshot);
    void _r;
    expect(() => snapshotFromApi(sinReparto)).toThrow(/falta reparto/);
    expect(() => snapshotFromApi(null)).toThrow(/incompleta/);
    expect(() => snapshotFromApi({ ...fixtureSnapshot, ventas: {} })).toThrow(/incompleta/);
  });
});

describe("loadPanelSnapshot", () => {
  it("reads GET /v2/workspace/finance/panel and nothing else", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(fixtureSnapshot), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const S = await loadPanelSnapshot();
    expect(S.meta.fecha_datos).toBe(fixtureSnapshot.meta.fecha_datos);
    const urls = (fetchMock.mock.calls as unknown as Array<[string]>).map((c) => String(c[0]));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("/v2/workspace/finance/panel");
  });

  it("throws when the API refuses (the shell shows the error with «Reintentar»)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    await expect(loadPanelSnapshot()).rejects.toThrow();
  });
});
