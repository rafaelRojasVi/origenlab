import { describe, expect, it } from "vitest";
import type { OcCase, VentaFicha, VentaStep } from "./financeApi";
import { costSources, costSplit, filterSales, pipelineSummary, profitIsFinal, saleSource, stepLine } from "./ventasView";

// Invented values only: the repository is public.
const step = (key: string, state: VentaStep["state"], note = "", date: string | null = null): VentaStep => ({ key, label: key, state, note, date });
const sale = (over: Partial<OcCase>): OcCase => ({
  opportunity_id: "c", title: "Balanza Ficticia", org_name: "Instituto Ficticio", closed_on: null, purchase_orders: [], supplier_orders: [],
  steps: [], falta: null, terminada: false, total_con_iva: 119000, ganancia_real: null, cost_kind: null, ...over,
});
const ficha = (lines: Array<{ kind: string; neto: number }>, kind: "real" | "estimado" | "sin_costo" = "real", warnings: string[] = []): VentaFicha => ({
  warnings, cost: { kind, neto: 0, iva: 0, total: 0, lines: lines.map((l) => ({ supplier: "P", currency: "CLP", total: l.neto, neto: l.neto, iva: 0, paid_on: null, received_on: null, kind: l.kind as never })) },
} as unknown as VentaFicha);

describe("ventasView", () => {
  it("writes a step as date and note", () => {
    expect(stepLine(step("a", "hecho", "2 pedidos", "2026-12-02"))).toBe("2 dic · 2 pedidos");
    expect(stepLine(step("a", "pendiente"))).toBe("");
  });
  it("summarises the pipeline in one line", () => {
    const steps = [step("a", "hecho"), step("b", "siguiente"), step("c", "pendiente")];
    expect(pipelineSummary(steps)).toBe("1 de 3 hechos · Siguiente: b");
    expect(pipelineSummary([step("a", "hecho"), step("b", "parcial")])).toBe("1 de 2 hechos · Parcial: b");
  });
  it("filters en curso and terminadas", () => {
    const items = [sale({ opportunity_id: "1" }), sale({ opportunity_id: "2", terminada: true })];
    expect(filterSales(items, "curso").map((c) => c.opportunity_id)).toEqual(["1"]);
    expect(filterSales(items, "terminadas").map((c) => c.opportunity_id)).toEqual(["2"]);
  });
  it("splits goods from freight and customs", () => {
    expect(costSplit(ficha([{ kind: "pedido", neto: 1000 }, { kind: "flete", neto: 200 }, { kind: "din", neto: 50 }]))).toEqual({ goods: 1000, freight: 250, hasFreight: true });
    expect(costSplit(ficha([{ kind: "pedido", neto: 1000 }])).hasFreight).toBe(false);
  });
  it("names the source of each figure", () => {
    expect(saleSource(sale({ steps: [step("facturado", "hecho")] })).text).toBe("SII");
    expect(saleSource(sale({ purchase_orders: [{} as never] })).text).toBe("OC del cliente (PDF)");
    expect(saleSource(sale({ won_amount: { quoted_net: 100000, oc_net: 98000, case_version: 1 } })).text).toBe("Anotado a mano");
    expect(saleSource(sale({})).text).toBe("Cotización");  // no OC, no amount typed from one: the quote's total
    expect(costSources(ficha([{ kind: "pedido", neto: 1 }]), sale({ supplier_orders: [{} as never] })).map((s) => s.text)).toEqual(["Pedido al proveedor (PDF)"]);
    expect(costSources(ficha([{ kind: "pedido", neto: 1 }, { kind: "flete", neto: 1 }]), sale({})).map((s) => s.text)).toEqual(["Anotado a mano", "SII"]);
    expect(costSources(ficha([], "estimado"), sale({}))[0].text).toBe("≈ Estimado");
    expect(costSources(ficha([], "sin_costo"), sale({}))[0].text).toBe("Falta");
  });
  it("calls the profit final only with a real cost and a collected sale", () => {
    expect(profitIsFinal(ficha([]), sale({ terminada: true }))).toBe(true);
    expect(profitIsFinal(ficha([]), sale({ terminada: false }))).toBe(false);
    expect(profitIsFinal(ficha([], "estimado"), sale({ terminada: true }))).toBe(false);
    expect(profitIsFinal(ficha([], "real", ["falta el flete y la aduana: la ganancia no los descuenta"]), sale({ terminada: true }))).toBe(false);
  });
});

import { stateWord } from "./ventasView";
describe("steps without data", () => {
  it("says «Sin dato» instead of «Pendiente»", () => {
    expect(stateWord({ ...step("pagado", "pendiente", "sin dato"), sin_dato: true })).toBe("Sin dato");
    expect(stateWord(step("pagado", "pendiente"))).toBe("Pendiente");
  });
});
