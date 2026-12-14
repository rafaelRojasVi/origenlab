import { describe, expect, it } from "vitest";
import type { GastoRow } from "./gastosApi";
import { caseLabel, docSubject, filterGastos, paidBySums, shortName, sourceText } from "./gastosCalc";

const row = (over: Partial<GastoRow> = {}): GastoRow => ({
  id: "r1", kind: "caso", date: "2026-12-07", supplier: "Importadora Demo Limitada", description: "Pedido 170.041 del 03-12 (OC 0427-26): 100 tubos", currency: "CLP",
  neto: 100000, exento: 0, iva: 19000, total: 119000, amount_kind: "calculado", case: { id: "c1", title: "Cotización 01112-26 — Cliente Demo S.A." },
  paid_by: "sebastian", paid_on: null, version: 1, source: "pedido",
  refs: { supplier_order_id: "so1", purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null },
  allocated_clp: 0, pending_clp: 119000, documents: [], ...over,
});

describe("gastosCalc", () => {
  it("gives every expense a short supplier · document name", () => {
    expect(shortName(row({ source: "sii", supplier: "Importadora Demoquim Limitada", description: "mercaderia folio 383292" }))).toBe("Demoquim · factura 383292");
    expect(shortName(row({ supplier: "OHAUS — pedido 002-26", description: "Parte Certlab del pedido 002-26: kit" }))).toBe("OHAUS · pedido 002-26");
    expect(shortName(row({ supplier: "Importadora Demoquim Limitada" }))).toBe("Demoquim · pedido 170.041");
    expect(shortName(row({ supplier: "Importadora Demoquim Limitada", description: "Parte Ejemplo del carrito web: puntas" }))).toBe("Demoquim · pedido, parte Ejemplo");
    expect(shortName(row({ source: "sii", supplier: "DHL EXPRESS (CHILE) LIMITADA", description: "flete folio 4812851" }))).toBe("Dhl Express (Chile) · flete 4812851");
    expect(shortName(row({ source: "sii", kind: "empresa", supplier: "INMOBILIARIA SAN MATEO LIMITADA", description: "INMOBILIARIA SAN MATEO LIMITADA · folio 464 · tipo 34" }))).toBe("Inmobiliaria San Mateo · factura exenta 464");
    expect(shortName(row({ supplier: null, source: "manual", description: "servidores" }))).toBe("Servidores");
    expect(shortName(row({ source: "tgr", supplier: "SII / TGR", description: "Giro F29 folio 931" }))).toBe("giro F29");
  });
  it("says who an expense is for: organization first, then the client in the title, never the bare title", () => {
    expect(caseLabel("x — cotización", "Cliente Demo S.A.")).toBe("Cliente Demo S.A.");
    expect(caseLabel("Cotización 01112-26 — Cliente Demo S.A.")).toBe("Cliente Demo S.A.");
    expect(caseLabel("Cliente Prueba Ltda — cotización")).toBe("Cliente Prueba Ltda");
    expect(caseLabel("demo.cl — cotización")).toBe("demo.cl");
    expect(caseLabel("Solicitud de cotización — asunto largo")).toBeNull();
    expect(caseLabel("Solo un título")).toBeNull();
  });
  it("sums by who paid, with «falta dato» for those nobody set", () => {
    const rows = [row({ total: 100 }), row({ id: "r2", total: 50, paid_by: "sebastian" }), row({ id: "r3", total: 7, paid_by: null }), row({ id: "r4", total: -3, paid_by: "tatiana" })];
    expect(paidBySums(rows)).toEqual({ sebastian: 150, tatiana: -3, falta: 7, total: 154 });
  });
  it("filters by chip and by search", () => {
    const rows = [row(), row({ id: "r2", kind: "empresa", case: null, paid_by: null, description: "Arriendo" }), row({ id: "r3", kind: "impuesto", case: null })];
    expect(filterGastos(rows, "caso", "").map((r) => r.id)).toEqual(["r1"]);
    expect(filterGastos(rows, "todos", "arriendo").map((r) => r.id)).toEqual(["r2"]);
    expect(filterGastos(rows, "sinpago", "").length).toBe(3);
    expect(filterGastos(rows, "sinarchivo", "").map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
  });
  it("attaches a file to the most specific thing the row is", () => {
    expect(docSubject(row())).toEqual({ kind: "supplier_order", id: "so1" });
    expect(docSubject(row({ refs: { ...row().refs, supplier_order_id: null, expense_id: "e1" } }))).toEqual({ kind: "expense", id: "e1" });
    expect(docSubject(row({ refs: { ...row().refs, supplier_order_id: null, purchase_document_ids: ["pd1"] } }))).toEqual({ kind: "purchase_document", id: "pd1" });
    expect(docSubject(row({ refs: { ...row().refs, supplier_order_id: null, tax_giro_id: "g1" } }))).toEqual({ kind: "tax_giro", id: "g1" });
    expect(docSubject(row({ refs: { ...row().refs, supplier_order_id: null } }))).toBeNull();
  });
  it("names where the row came from in plain words", () => {
    expect(sourceText("pedido+sii")).toBe("Pedido y su factura del SII");
    expect(sourceText("manual")).toBe("Anotado a mano");
  });
});
