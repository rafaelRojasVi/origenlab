import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { CHIPS, conteos, csvDe, filas, idsPorConfirmar, pendientesDe, totalesPorMes, unidades } from "./movimientosModelo";

const base = (): PanelSnapshot => structuredClone(fixtureSnapshot);

describe("one row per movement (read from the snapshot)", () => {
  it("only a unit with a partner row is editable", () => {
    const all = unidades(base());
    expect(all.length).toBeGreaterThan(0);
    for (const u of all) expect(u.editable).toBe(u.socioRow !== null);
    expect(all.some((u) => u.cajaRow && !u.socioRow && !u.editable)).toBe(true); // a client's cobro: no command edits it from here
  });

  it("every key is unique", () => {
    const keys = unidades(base()).map((u) => u.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("a partner paying a supplier directly is outside the cash", () => {
    const u = unidades(base()).find((x) => x.kind === "pago_proveedor")!;
    expect(u).toMatchObject({ fuera: true, cajaRow: null });
  });
});

describe("confirming (the API's rule: anyone but the one who registered it or edited it last)", () => {
  const registra = { id: "op-t" }, otra = { id: "op-otra" };
  it("lists only what the signed-in person may confirm, as partner-transfer ids", () => {
    const S = base();
    expect(pendientesDe(S, registra)).toBe(0); // the one pending transfer was registered by this person
    expect(idsPorConfirmar(S, otra)).toEqual(["m3"]);
    expect(pendientesDe(S, otra)).toBe(1);
    expect(pendientesDe(S, { id: "" })).toBe(0); // nobody signed in: nothing
  });

  it("whoever edited it last cannot confirm it either", () => {
    const S = base();
    S.movimientos.socios = S.movimientos.socios.map((x) => (x.id === "m3" ? { ...x, editada_por_id: "op-otra" } : x));
    expect(idsPorConfirmar(S, otra)).toEqual([]);
    expect(idsPorConfirmar(S, registra)).toEqual([]); // the registrant stays out too
    expect(idsPorConfirmar(S, { id: "op-tercera" })).toEqual(["m3"]);
  });

  it("nothing is left to confirm once every transfer is confirmed", () => {
    const S = base();
    S.movimientos.socios = S.movimientos.socios.map((x) => ({ ...x, confirmado: true, estado: "confirmada" as const }));
    expect(pendientesDe(S, otra)).toBe(0);
    expect(idsPorConfirmar(S, otra)).toEqual([]);
  });
});

describe("the list", () => {
  it("chips count and filter, the search narrows them, newest first", () => {
    const S = base();
    const all = unidades(S);
    const c = conteos(all, S, "");
    expect(c.todo).toBe(all.length);
    expect(c.sin).toBe(all.filter((u) => u.comprobante === false).length);
    const f = filas(all, S, "todo", "").map((u) => u.fecha);
    expect(f).toEqual([...f].sort().reverse());
    const uno = all[0];
    expect(filas(all, S, "todo", uno.fecha.slice(0, 10)).length).toBeGreaterThan(0);
    expect(CHIPS.map((x) => x.label)).toEqual(["Todo", "Cobros", "Pagos a proveedor", "Gastos", "Entregas", "Devoluciones", "Adelantos", "Sin comprobante", "Por confirmar"]);
  });

  it("month totals separate what a partner paid directly from the cash", () => {
    const S = base();
    const m = totalesPorMes(filas(unidades(S), S, "todo", ""));
    expect(m.length).toBeGreaterThan(0);
    expect(m.some((x) => x.fuera > 0)).toBe(true);
    expect(m.reduce((a, x) => a + x.n, 0)).toBe(unidades(S).length);
  });

  it("the CSV has the header, semicolons and the Excel mark", () => {
    const S = base();
    const csv = csvDe(filas(unidades(S), S, "todo", ""), S);
    expect(csv.startsWith("\ufeffFecha;Qué;Detalle")).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(unidades(S).length + 1);
  });
});
