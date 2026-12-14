import { describe, expect, it } from "vitest";
import { deudaOf, negativeText, plainWarning, stepNotes, stepsOf } from "./deudaCalc";
import type { MiPlata } from "./plataApi";

const base = { estimado: true, cobrado_clp: 0, capital: 0, antes_de_gastos_y_ppm: 0, despues_de_gastos: 0, reembolso: 0, te_volvio: 0, falta_antes: 0, falta_despues: 500, gastos_clp: 0, ppm_clp: 0, warnings: [], sin_ficha: [] } as MiPlata["falta_entregar"];
describe("deudaOf", () => {
  it("guards an API without the round 8 fields", () => {
    const d = deudaOf(base);
    expect(d.hasParts).toBe(false); expect(d.probado).toBeNull(); expect(d.fallback).toBe(500);
  });
  it("reads the four parts and both results, as numbers or objects", () => {
    const d = deudaOf({ ...base, capital_probado: 100, capital_de_tatiana: 20, capital_sin_respaldo: 30, capital_estimado: 5, probado: 90, si_todo_fuera_suyo: { falta_despues: 140 } });
    expect(d.hasParts).toBe(true);
    expect(d.parts.map((p) => p.amount)).toEqual([100, 20, 30, 5]);
    expect([d.probado, d.siTodoFueraSuyo]).toEqual([90, 140]);
  });
  it("explains a negative and an odd amount in words", () => {
    const n = stepNotes({ ...base, steps: [{ key: "a_repartir", label: "x", amount_clp: -1_886_265 }] });
    expect(n.join(" ")).toMatch(/negativo/); expect(n.join(" ")).toMatch(/impar/);
    expect(stepNotes({ ...base, steps: [{ key: "a_repartir", label: "x", amount_clp: 1_000 }] })).toEqual([]);
  });
  it("words the developer-ish warnings", () => {
    expect(plainWarning("20 gasto(s) sin «pagó con»: restan de la ganancia")).toMatch(/no se sabe quién puso/);
    expect(plainWarning("algo nuevo")).toBe("algo nuevo");
  });
});

describe("the proven calculation by default", () => {
  const steps = (cap: number) => [{ key: "capital", label: "Capital probado", amount_clp: cap }, { key: "total", label: "Su total", amount_clp: cap - 100 }];
  it("uses the proven steps and keeps the ceiling as the alternative", () => {
    const f = { ...base, probado: { capital: 0, steps: steps(0) }, si_todo_fuera_suyo: { capital: 900, steps: steps(900) } } as never;
    const v = stepsOf(f);
    expect(v.proven).toBe(true); expect(v.main[0].amount_clp).toBe(0); expect(v.ceiling?.[0].amount_clp).toBe(900);
  });
  it("falls back to the single list when the API has no split", () => expect(stepsOf({ ...base, steps: steps(7) } as never)).toMatchObject({ proven: false, ceiling: null }));
  it("says what is true when nothing is proven: he has put in nothing yet, not that he was paid back", () => {
    const t = negativeText({ ...base, probado: { capital: 0 } } as never);
    expect(t).toMatch(/todavía no puso plata en compras/); expect(t).not.toMatch(/devolvió/);
  });
});
