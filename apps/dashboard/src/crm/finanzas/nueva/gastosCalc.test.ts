import { describe, expect, it } from "vitest";
import type { GastoRow } from "./gastosApi";
import { clientName, docSubject, filterGastos, groupGastos, paidByLine, shortName, sourceText } from "./gastosCalc";

const row = (over: Partial<GastoRow> = {}): GastoRow => ({
  id: "r1", kind: "caso", date: "2026-12-07", supplier: "Importadora Demo Limitada", description: "Pedido 170.041 del 03-12 (OC 0427-26): 100 tubos", currency: "CLP",
  neto: 100000, exento: 0, iva: 19000, total: 119000, amount_kind: "calculado", case: { id: "c1", title: "Cotización 01112-26 — Cliente Demo S.A.", org_name: "Cliente Demo S.A." },
  paid_by: "sebastian", paid_on: null, paid: { sebastian: 119000, tatiana: 0, sin_dato: 0 }, estado: "sin_fecha_de_pago", group: "caso", estimado: false, version: 1, source: "pedido",
  refs: { supplier_order_id: "so1", purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null },
  allocated_clp: 0, pending_clp: 119000, documents: [], ...over,
});

describe("gastosCalc", () => {
  it("gives every expense a short supplier · document name", () => {
    expect(shortName(row({ source: "sii", supplier: "Importadora Demoquim Limitada", description: "mercaderia folio 383292" }))).toBe("Demoquim · factura 383292");
    expect(shortName(row({ supplier: "OHAUS — pedido 002-26", description: "Parte Ejemplo del pedido 002-26: kit" }))).toBe("OHAUS · pedido 002-26");
    expect(shortName(row({ supplier: "Importadora Demoquim Limitada" }))).toBe("Demoquim · pedido 170.041");
    expect(shortName(row({ supplier: "Importadora Demoquim Limitada", description: "Parte Ejemplo del carrito web: puntas" }))).toBe("Demoquim · pedido, parte Ejemplo");
    expect(shortName(row({ source: "sii", supplier: "DHL EXPRESS (CHILE) LIMITADA", description: "flete folio 4812851" }))).toBe("Dhl Express (Chile) · flete 4812851");
    expect(shortName(row({ source: "sii", kind: "empresa", supplier: "INMOBILIARIA SAN MATEO LIMITADA", description: "INMOBILIARIA SAN MATEO LIMITADA · folio 464 · tipo 34" }))).toBe("Inmobiliaria San Mateo · factura exenta 464");
    expect(shortName(row({ supplier: null, source: "manual", description: "servidores" }))).toBe("Servidores");
    expect(shortName(row({ source: "tgr", supplier: "SII / TGR", description: "Giro F29 folio 931" }))).toBe("giro F29");
  });
  it("names the client by its organization, never from the title", () => {
    expect(clientName({ org_name: "Cliente Demo S.A." })).toBe("Cliente Demo S.A.");
    expect(clientName({ org_name: "demo.cl" })).toBe("demo.cl");
    expect(clientName({ org_name: null })).toBe("Cliente sin identificar");
    expect(clientName(null)).toBe("Cliente sin identificar");
  });
  it("keeps rows without a case out of the client purchases", () => {
    const rows = [row(), row({ id: "r2", case: null })];
    expect(filterGastos(rows, "caso", "").map((r) => r.id)).toEqual(["r1"]);
    expect(filterGastos(rows, "sincaso", "").map((r) => r.id)).toEqual(["r2"]);
  });
  it("filters by estado, and groups «Por caso» by the API group, not everything under «Sin caso»", () => {
    const rows = [row(), row({ id: "r2", estado: "estimado", estimado: true, group: "estimado" }), row({ id: "r3", kind: "empresa", case: null, group: "empresa" }), row({ id: "r4", case: null, group: "falta_el_caso" }), row({ id: "r5", total: -500, case: null, group: "falta_el_caso" })];
    expect(filterGastos(rows, "estimado", "").map((r) => r.id)).toEqual(["r2"]);
    expect(filterGastos(rows, "notas", "").map((r) => r.id)).toEqual(["r5"]);
    expect(groupGastos(rows, "tipo").map((g) => [g.title, g.rows.length])).toEqual([["Compras para un cliente", 4], ["Gastos de la empresa", 1]]);
    expect(groupGastos(rows, "caso").map((g) => [g.title, g.rows.length])).toEqual([["Cliente Demo S.A.", 1], ["Estimados (no son un pago)", 1], ["Gastos de la empresa", 1], ["Falta el caso", 2]]);
    expect(groupGastos(rows, "tabla")).toHaveLength(1);
  });
  it("the «quién pagó» line adds up to the headline «Plata que salió»", () => {
    const m = (total: number) => ({ total, count: 1 });
    const t = { dinero_salido: m(16643526), paid_by: { sebastian: m(37834), tatiana: m(1188572), sin_dato: m(15417120) } };
    const l = paidByLine(t);
    expect(l.sum).toBe(t.dinero_salido.total);
    expect(l.agrees).toBe(true);
    expect(paidByLine({ ...t, paid_by: { ...t.paid_by, sin_dato: m(1) } }).agrees).toBe(false);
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
