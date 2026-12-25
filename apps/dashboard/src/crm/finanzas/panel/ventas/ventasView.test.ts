import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { agrupar, anotarOc, clienteYaPago, csvDe, filtrar, marcarRepartida, ordenar, partesDelCobro, totales, vistasDe } from "./ventasView";

const fresh = (): PanelSnapshot => structuredClone(fixtureSnapshot);
const nombres = (ms: ReturnType<typeof vistasDe>) => ms.map((m) => m.v.cliente);

describe("grouping", () => {
  it("keeps a finished sale open while its client has not paid the financing company, and moves it back when they have", () => {
    const S = fresh();
    S.financiamientos.items[0].caso_id = S.ventas[0].caso_id; // the finished sale now has a financed invoice
    expect(agrupar(vistasDe(S)).find((g) => g.grupo === "abierta")?.ms.map((m) => m.v.id)).toContain("V1");
    const pago = clienteYaPago(S, 104, { fecha: "2026-12-25", monto: 3808000 });
    expect(agrupar(vistasDe(pago)).find((g) => g.grupo === "abierta")?.ms.map((m) => m.v.id)).not.toContain("V1");
    expect(S.financiamientos.items[0].cliente_pago_a_la_factora).toBeNull(); // the old snapshot is untouched: that is what «Deshacer» restores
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
    expect(desc).toEqual([...desc].sort((a, b) => ms.find((m) => m.v.cliente === b)!.T.total - ms.find((m) => m.v.cliente === a)!.T.total));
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

describe("changes return a copy and can be put back", () => {
  it("«repartida» and the amount by the purchase order", () => {
    const S = fresh();
    const id = S.ventas[0].caso_id;
    const a = marcarRepartida(S, id, "2026-12-25");
    expect((a.ventas[0]).repartida_el).toBe("2026-12-25");
    expect((S.ventas[0]).repartida_el).toBeUndefined();
    expect((marcarRepartida(a, id, null).ventas[0]).repartida_el).toBeNull();
    const b = anotarOc(S, id, 900000, "OC distinta");
    expect((b.ventas[0]).monto_oc).toEqual({ neto: 900000, motivo: "OC distinta", antes: S.ventas[0].venta.neto });
    expect((anotarOc(b, id, 800000, "").ventas[0]).monto_oc?.antes).toBe(S.ventas[0].venta.neto); // «antes» stays the quote's amount
    expect((anotarOc(b, id, null, "").ventas[0]).monto_oc).toBeNull();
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
