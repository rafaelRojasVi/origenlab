/** «Editar un gasto de la empresa»: the command carries the row's id and version; the undo puts the old values back with the new version. */
import { describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ejecutar, type Ctx } from "./acciones";

describe("gasto_editar", () => {
  it("sends upsert-expense with the expense id and version, and takes it back with the old values", async () => {
    const llamadas: Array<[string, Record<string, unknown>]> = [];
    const ctx: Ctx = { send: vi.fn(async (p, b) => { llamadas.push([p, b]); return { expense_id: "ex-1", version: 5 }; }), attach: vi.fn(), attachOc: vi.fn(), removeOc: vi.fn() } as unknown as Ctx;
    const antes = { fecha: "2026-12-05", categoria: "software", detalle: "Licencia", monto: 119000, pagoCon: "sebastian" as const, retencion: 0, sinIva: false };
    const h = await ejecutar({ k: "gasto_editar", id: "ex-1", version: 4, fecha: "2026-12-06", categoria: "software", detalle: " Licencia anual ", monto: 130000, pagoCon: "tatiana", retencion: 0, sinIva: false, antes }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0][0]).toBe("/v2/commands/upsert-expense");
    expect(llamadas[0][1]).toMatchObject({ expense_id: "ex-1", expected_version: 4, month: "2026-12-01", spent_on: "2026-12-06", category: "software", amount_clp: 130000, paid_by: "tatiana", expense_notes: "Licencia anual" });
    expect(h.mensaje).toMatch(/Gasto guardado/);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ expense_id: "ex-1", expected_version: 5, spent_on: "2026-12-05", amount_clp: 119000, paid_by: "sebastian", expense_notes: "Licencia" });
  });
});
