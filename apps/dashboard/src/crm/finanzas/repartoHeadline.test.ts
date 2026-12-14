import { describe, expect, it } from "vitest";
import { partNote } from "./HoyColumns";
import { repartoHeadline } from "./repartoHeadline";
import { paidByDerived } from "./nueva/paymentCalc";
import { filterGastos } from "./nueva/gastosCalc";
import type { RepartoData } from "./financeApi";
import type { GastoRow } from "./nueva/gastosApi";

const c = (n: number) => `$${n}`;
const base = { month: "2026-11", entro: 1000, sebastian: { capital: 900, mitad: 50, reembolso: 0, total: 950 }, tatiana: { mitad: 50, reembolso: 0, total: 50 } } as unknown as RepartoData;

describe("reparto headline", () => {
  it("leads with the proven figure and does not present the all-cost one as the answer", () => {
    const t = repartoHeadline({ ...base, probado: { capital: 0, sebastian_total: 50 } }, c);
    expect(t).toContain("Con lo probado, a Sebastián $50 (capital probado $0");
    expect(t).not.toContain("$950");
  });
  it("names the all-cost figure for what it is when the API has no proven block", () => expect(repartoHeadline(base, c)).toContain("si todo lo sin dato fuera suyo"));
});

describe("part payments and «ambos»", () => {
  it("a Hoy part with payments says paid of total", () => expect(partNote({ total_clp: 1000, paid_clp: 400 })).toMatch(/pagado \$\s?400 de \$\s?1\.000/));
  it("a row paid by both reads «Tatiana y Sebastián» and matches both payer chips, not «falta dato»", () => {
    const r = { id: "r", kind: "caso", estado: "pagado", paid_by: "ambos", payments: [{ id: "p", paid_by: "tatiana", amount_clp: 5 }, { id: "q", paid_by: "sebastian", amount_clp: 4 }], documents: [], total: 9, refs: { purchase_document_ids: [] }, case: null, supplier: "X", description: null } as unknown as GastoRow;
    expect(paidByDerived(r)).toBe("Tatiana y Sebastián");
    expect(filterGastos([r], "paga_tatiana", "")).toHaveLength(1);
    expect(filterGastos([r], "paga_sebastian", "")).toHaveLength(1);
    expect(filterGastos([r], "paga_falta", "")).toHaveLength(0);
  });
});
