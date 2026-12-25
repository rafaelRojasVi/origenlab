import { describe, expect, it } from "vitest";
import { snapshotDePrueba } from "../resumen/prueba";
import { fixtureSnapshot } from "../snapshot/fixture";
import { contarPestanas } from "./navCounts";

describe("navigation counts", () => {
  it("counts nothing until the snapshot is there", () => {
    expect(contarPestanas(null, new Set())).toEqual({});
  });
  it("counts the proposals still showing, the missing papers and the taxes due within 14 days", () => {
    const S = snapshotDePrueba();
    const c = contarPestanas(S, new Set());
    expect(c["fn-resumen"]).toBeGreaterThan(0);
    expect(contarPestanas(S, new Set(["tr-m4"]))["fn-resumen"]).toBe(c["fn-resumen"]! - 1);
    expect(c["fn-papeles"]).toBeGreaterThan(0);
    // the fixture's next F29 falls on 2027-01-12, 18 days after «today»: outside the window
    expect(contarPestanas(fixtureSnapshot, new Set())["fn-impuestos"]).toBe(0);
    const S2 = structuredClone(fixtureSnapshot);
    S2.calendario.hoy = "2027-01-02";
    expect(contarPestanas(S2, new Set())["fn-impuestos"]).toBe(1);
  });
});
