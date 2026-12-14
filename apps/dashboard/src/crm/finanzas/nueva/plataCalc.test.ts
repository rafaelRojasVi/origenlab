import { describe, expect, it } from "vitest";
import { clp, confirmedPatch, lineSum, queda, removedPatch, transferTitle, type Transfer } from "./plataCalc";

const t = (over: Partial<Transfer> = {}): Transfer => ({
  id: "t1", kind: "entrega", partner: "sebastian", direction: "in", date: "2026-11-10", amount_clp: 100000, paid_to: "empresa",
  notes: null, version: 1, registered_by: { id: "u1", name: "Operadora Uno" }, confirmed: null, status: "por_confirmar",
  removed: null, allocated_clp: 0, por_separar_clp: 100000, allocations: [], documents: [], ...over,
});

describe("plataCalc", () => {
  it("prints whole pesos the Chilean way, negatives with a real minus", () => {
    expect(clp(1250000)).toBe("$ 1.250.000");
    expect(clp(-3500)).toBe("−$ 3.500");
  });
  it("«queda por separar» is the amount minus the lines, and can go negative", () => {
    expect(lineSum([{ amount_clp: 60000 }, { amount_clp: 10000 }])).toBe(70000);
    expect(queda(100000, [{ amount_clp: 60000 }, { amount_clp: 10000 }])).toBe(30000);
    expect(queda(100000, [{ amount_clp: 120000 }])).toBe(-20000);
  });
  it("confirming marks the row confirmed by me, now", () => {
    const row = confirmedPatch(t(), { id: "u2", name: "Operador Dos" }, "2026-12-15T10:00:00Z");
    expect(row.status).toBe("confirmada");
    expect(row.confirmed?.by.name).toBe("Operador Dos");
  });
  it("removing keeps the row, struck, with who and why", () => {
    const row = removedPatch(t(), { id: "u2", name: "Operador Dos" }, "estaba duplicada", "2026-12-15T10:00:00Z");
    expect(row.status).toBe("quitada");
    expect(row.removed?.reason).toBe("estaba duplicada");
  });
  it("names a transfer in plain words", () => {
    expect(transferTitle(t())).toBe("Entrega de Sebastián");
    expect(transferTitle(t({ kind: "te_volvio", direction: "out" }))).toBe("Pago a Sebastián");
    expect(transferTitle(t({ kind: "retiro", partner: "tatiana", direction: "out" }))).toBe("Retiro de Tatiana");
    expect(transferTitle(t({ kind: "aporte", partner: "tatiana" }))).toBe("Aporte de Tatiana");
  });
});

import { allocatedPatch, confirmedEntregado, confirmPage, newTransfer, removePage, restorePage, type MiPlata } from "./plataCalc";

const page = (transfers: Transfer[]): MiPlata => ({
  today: "2026-12-14",
  figures: { entregado: 100000, separado: 70000, por_separar: 30000, te_volvio: 25000 },
  por_confirmar: { entregas: { count: 1, clp: 100000 }, pagos: { count: 0, clp: 0 } },
  falta_entregar: { estimado: true, cobrado_clp: 0, capital: 0, antes_de_gastos_y_ppm: 0, despues_de_gastos: 0, reembolso: 0, te_volvio: 0, falta_antes: 0, falta_despues: 0, gastos_clp: 0, ppm_clp: 0, warnings: [], sin_ficha: [] },
  tatiana: { corresponde: 0, retiros: 0, queda: 0 }, alerts: [], transfers, por_caso: [],
});
const me = { id: "u2", name: "Operador Dos" };

describe("«Entregado» counts confirmed entregas only", () => {
  it("an entrega por confirmar is not in Entregado (nor in Sin asignar); once confirmed it is", () => {
    const waiting = page([t({ allocated_clp: 0, por_separar_clp: 100000 })]);
    expect(confirmedEntregado(waiting)).toEqual({ entregado: 0, porAsignar: 0 });
    const done = confirmPage(waiting, "t1", { id: "u2", name: "Operador Dos" }, "2026-12-15T10:00:00Z");
    expect(confirmedEntregado({ ...done, figures: { ...done.figures, separado: 30000 } })).toEqual({ entregado: 100000, porAsignar: 70000 });
  });
});

describe("the page after a button, before the server answers", () => {
  const e = t({ allocated_clp: 70000, por_separar_clp: 30000 });
  it("confirming drops the «por confirmar» count and keeps the figures", () => {
    const p = confirmPage(page([e]), "t1", me, "2026-12-15T10:00:00Z");
    expect(p.transfers[0].status).toBe("confirmada");
    expect(p.por_confirmar.entregas).toEqual({ count: 0, clp: 0 });
    expect(p.figures.entregado).toBe(100000);
  });
  it("removing takes the entrega, its split and its pending count out of the tiles; restoring puts them back", () => {
    const gone = removePage(page([e]), "t1", me, "duplicada", "2026-12-15T10:00:00Z");
    expect(gone.figures).toEqual({ entregado: 0, separado: 0, por_separar: 0, te_volvio: 25000 });
    expect(gone.por_confirmar.entregas.count).toBe(0);
    const back = restorePage(gone, "t1");
    expect(back.figures).toEqual({ entregado: 100000, separado: 70000, por_separar: 30000, te_volvio: 25000 });
    expect(back.por_confirmar.entregas.count).toBe(1);
  });
  it("a new payment to Sebastián adds to «te volvió» at once", () => {
    const p = newTransfer(page([]), { id: "tmp", partner: "sebastian", direction: "out", date: "2026-12-14", amount_clp: 5000, paid_to: "empresa", notes: null }, me, "2026-12-15T10:00:00Z");
    expect(p.figures.te_volvio).toBe(30000);
    expect(p.transfers[0].kind).toBe("te_volvio");
    expect(p.por_confirmar.pagos).toEqual({ count: 1, clp: 5000 });
  });
  it("splitting moves pesos from «sin asignar» to «ya en gastos»", () => {
    const start = { ...page([t({ allocated_clp: 0, por_separar_clp: 100000 })]), figures: { entregado: 100000, separado: 0, por_separar: 100000, te_volvio: 0 } };
    const p = allocatedPatch(start, "t1", [{ amount_clp: 60000, label: "Proveedor Demo", kind: "supplier_order", id: "so1" }]);
    expect(p.transfers[0].allocated_clp).toBe(60000);
    expect(p.transfers[0].por_separar_clp).toBe(40000);
    expect(p.figures.separado).toBe(60000);
    expect(p.figures.por_separar).toBe(40000);
  });
});

import { purchasesByCase, quoteRef } from "./plataCalc";

describe("«En qué se fue» by case", () => {
  it("takes the quote numbers out of a case title, the client name stays the headline", () => {
    expect(quoteRef("Cotización 01112-26, 01118-26 — Cliente Demo S.A.")).toBe("01112-26, 01118-26");
    expect(quoteRef("demo.cl — cotización 01247-26")).toBe("01247-26");
    expect(quoteRef("Solicitud de cotización — Solicitud de productos")).toBe("");
  });
  it("sums what was bought for each case, con IVA, only client purchases", () => {
    const rows = [
      { kind: "caso", total: 119000, case: { id: "c1", title: "x" } }, { kind: "caso", total: 1000, case: { id: "c1", title: "x" } },
      { kind: "empresa", total: 5000, case: { id: "c1", title: "x" } }, { kind: "caso", total: 7000, case: null },
    ] as Parameters<typeof purchasesByCase>[0];
    expect(purchasesByCase(rows)).toEqual({ c1: 120000 });
  });
});
