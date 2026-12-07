import { describe, expect, it } from "vitest";
import type { QuienHaceQueData, QuienItem } from "./financeApi";
import { itemTarget, transferHeadline, vuelveHeadline } from "./quienHaceQue";

// Every value is invented; the repository is public.
const money = (n: number) => `$${n}`;
const item = (over: Partial<QuienItem>): QuienItem => ({
  kind: "transferir", label: "Proveedor Ficticio", detail: null, amount_clp: 100, date: "2026-12-10",
  overdue: false, estimated: false, case_id: null, ...over,
});
const seb = (over: Partial<QuienHaceQueData["sebastian"]>): QuienHaceQueData["sebastian"] => ({
  transferir: [item({})], transferir_total: 100, transferir_desde: "2026-12-10",
  capital: { amount: 0, needed_by: null, low_on: null, recovers_on: null }, te_vuelve: [], ...over,
});

describe("quién hace qué", () => {
  it("headlines the total and the earliest day, or says it is already overdue", () => {
    expect(transferHeadline(seb({}), "2026-12-06", money)).toBe("Transferir $100 a más tardar el 10 dic");
    expect(transferHeadline(seb({ transferir_desde: "2026-12-01" }), "2026-12-06", money)).toBe("Transferir $100 desde el 1 dic (vencido)");
    expect(transferHeadline(seb({ transferir: [], transferir_desde: null }), "2026-12-06", money)).toBeNull();
  });

  it("headlines the capital to put back, and when", () => {
    const cap = { amount: 500, needed_by: "2026-12-08", low_on: "2026-12-08", recovers_on: "2027-01-15" };
    expect(vuelveHeadline(cap, money)).toBe("Capital a reponer ~$500, te vuelve hacia el 15 ene");
    expect(vuelveHeadline({ ...cap, recovers_on: null }, money)).toBe("Capital a reponer ~$500, no te vuelve en 4 meses");
    expect(vuelveHeadline({ ...cap, amount: 0 }, money)).toBeNull();
  });

  it("links each kind to the page where it is acted on", () => {
    expect(itemTarget(item({ kind: "transferir" }))).toEqual({ section: "fin-pagar" });
    expect(itemTarget(item({ kind: "iva" }))).toEqual({ section: "fin-contabilidad" });
    expect(itemTarget(item({ kind: "cobrar", case_id: "c1" }))).toEqual({ section: "fin-cobrar" });
    expect(itemTarget(item({ kind: "emitir_factura", case_id: "c1" }))).toEqual({ section: "oportunidades", id: "c1" });
    expect(itemTarget(item({ kind: "emitir_factura" }))).toBeNull();
  });
});
