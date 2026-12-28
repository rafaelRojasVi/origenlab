import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { agrupar, csvDe, filtrar, ordenar, partesDelCobro, totales, vistasDe } from "./ventasView";

const fresh = (): PanelSnapshot => structuredClone(fixtureSnapshot);
const nombres = (ms: ReturnType<typeof vistasDe>) => ms.map((m) => m.v.cliente);

describe("grouping", () => {
  it("keeps a finished sale open while its client has not paid the financing company, and moves it back when they have", () => {
    const S = fresh();
    S.financiamientos.items[0].caso_id = S.ventas[0].caso_id; // the finished sale now has a financed invoice
    expect(agrupar(vistasDe(S)).find((g) => g.grupo === "abierta")?.ms.map((m) => m.v.id)).toContain("V1");
    const pago = structuredClone(S);
    pago.financiamientos.items[0].cliente_pago_a_la_factora = { fecha: "2026-12-25", monto: 3808000 };
    expect(agrupar(vistasDe(pago)).find((g) => g.grupo === "abierta")?.ms.map((m) => m.v.id)).not.toContain("V1");
  });
  it("lists a financed invoice among the sale's pending items", () => {
    const m = vistasDe(fresh()).find((x) => x.v.id === "V4")!;
    expect(m.fin).toHaveLength(1);
    expect(m.items.some((f) => f.tipo === "plata" && f.fin === 104)).toBe(true);
  });
});

describe("filter, order, totals", () => {
  it("filters by client or quote and orders by a column in both directions", () => {
    const ms = vistasDe(fresh());
    expect(nombres(filtrar(ms, "universidad"))).toEqual(["Universidad Ejemplo"]);
    expect(nombres(filtrar(ms, "cn09872"))).toEqual(["Laboratorio Ficticio"]);
    const desc = nombres(ordenar(ms, "total", -1));
    expect(desc).toEqual([...desc].sort((a, b) => (ms.find((m) => m.v.cliente === b)!.T.total ?? 0) - (ms.find((m) => m.v.cliente === a)!.T.total ?? 0)));
    expect(nombres(ordenar(ms, "total", 1))).toEqual([...desc].reverse());
    expect(nombres(ordenar(ms, "", -1))).toEqual(nombres(ms));
  });
  it("sums a group from its rows and flags the provisional ones", () => {
    const ms = vistasDe(fresh());
    const t = totales(ms);
    expect(t.neta).toBe(ms.reduce((a, m) => a + m.v.venta.neto, 0));
    expect(t.ganado + t.saldo).toBe(t.total);
    expect(t.provisorias).toBe(1); // the sale with no cost
    expect(t.estimado).toBe(true);
  });
});

describe("the split of a payment", () => {
  it("adds up to the base, for the whole balance, for the next payment alone, and for a finished sale", () => {
    const v = fresh().ventas[1]; // collected half
    for (const monto of [undefined, 595000]) {
      const p = partesDelCobro(v, monto);
      expect(p.tatiana + p.sebastian + p.capital + p.impuestos).toBe(p.base);
      expect(p.cabe).toBe(true);
    }
    expect(partesDelCobro(v, 595000).proximo).toBe(true);
    expect(partesDelCobro(v, 595000).base).toBe(595000);
    expect(partesDelCobro(v).tatiana).toBe(v.por_socio.tatiana.con_el_saldo);
    const done = partesDelCobro(fresh().ventas[0]);
    expect(done.completa).toBe(true);
    expect(done.tatiana + done.sebastian + done.capital + done.impuestos).toBe(done.base);
  });
});

describe("what the API does not know (null) is never shown as 0 nor summed as a number", () => {
  it("a sale with no profit goes last in either order, is counted in «sinDato» and prints «sin dato» in the CSV", () => {
    const S = fresh();
    S.ventas[0].ganancia = { ...S.ventas[0].ganancia, neto: null, falta: "falta el costo del equipo" };
    const ms = vistasDe(S);
    expect(ordenar(ms, "ganancia", 1).at(-1)!.v.id).toBe("V1");
    expect(ordenar(ms, "ganancia", -1).at(-1)!.v.id).toBe("V1");
    expect(totales(ms).sinDato).toBe(1);
    expect(csvDe(agrupar(ms))).toContain("sin dato");
  });
  it("a sale whose partner shares are null has nothing to split", () => {
    const v = fresh().ventas[0];
    v.por_socio.tatiana = { ...v.por_socio.tatiana, ganado: null, con_el_saldo: null, total: null };
    expect(partesDelCobro(v)).toMatchObject({ cabe: false, tatiana: 0, sebastian: 0 });
  });
});

describe("download", () => {
  it("is a CSV Excel opens: BOM, «;», one line per sale", () => {
    const csv = csvDe(agrupar(vistasDe(fresh())));
    expect(csv.startsWith("\ufeffVenta;Cotización;")).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(5);
    expect(csv.split("\r\n")[1].split(";")).toHaveLength(12);
  });
});
