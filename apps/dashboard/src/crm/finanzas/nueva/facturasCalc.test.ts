import { describe, expect, it } from "vitest";
import { classText, filterCompras, supplierText, typeText, type Compra } from "./facturasCalc";

const c = (over: Partial<Compra> = {}): Compra => ({ id: "1", doc_type: 33, folio: 100, date: "2026-12-01", supplier: "Importadora Demo Limitada", classification: "mercaderia", neto: 100, exento: 0, iva: 19, total: 119, case: null, documents: [], ...over });

describe("facturasCalc", () => {
  it("names the document, its class and its supplier in short Spanish", () => {
    expect(typeText(61)).toBe("Nota de crédito");
    expect(classText("flete")).toBe("Flete");
    expect(supplierText(c())).toBe("Demo");
  });
  it("filters by class, credit notes apart, and by folio or supplier", () => {
    const rows = [c(), c({ id: "2", classification: "flete", folio: 7 }), c({ id: "3", doc_type: 61, total: -5 })];
    expect(filterCompras(rows, "mercaderia", "").map((r) => r.id)).toEqual(["1"]);
    expect(filterCompras(rows, "nc", "").map((r) => r.id)).toEqual(["3"]);
    expect(filterCompras(rows, "todas", "7").map((r) => r.id)).toEqual(["2"]);
    expect(filterCompras(rows, "todas", "demo")).toHaveLength(3);
  });
});
