import { describe, expect, it } from "vitest";
import type { GastoRow } from "./gastosApi";
import { defaultAmount, searchRows, targetOf, toLine, type DraftLine } from "./separar";

const row = (over: Partial<GastoRow> = {}): GastoRow => ({
  id: "r1", kind: "caso", date: "2026-12-01", supplier: "Proveedor Demo", description: "Pedido de balanzas", currency: "CLP",
  neto: 100000, exento: 0, iva: 19000, total: 119000, amount_kind: "calculado", case: { id: "c1", title: "Balanza Ficticia" },
  paid_by: "sebastian", paid_on: null, version: 1, source: "pedido",
  refs: { supplier_order_id: "so1", purchase_document_ids: ["pd1"], expense_id: null, tax_giro_id: null, transfer_id: null },
  allocated_clp: 0, pending_clp: 119000, documents: [], ...over,
});

describe("separar", () => {
  it("points a line at the order first, then the expense, then the invoice; a giro has no target", () => {
    expect(targetOf(row())).toEqual({ field: "supplier_order_id", id: "so1" });
    expect(targetOf(row({ refs: { ...row().refs, supplier_order_id: null, expense_id: "e1" } }))).toEqual({ field: "expense_id", id: "e1" });
    expect(targetOf(row({ refs: { ...row().refs, supplier_order_id: null } }))).toEqual({ field: "purchase_document_id", id: "pd1" });
    expect(targetOf(row({ kind: "impuesto", refs: { ...row().refs, supplier_order_id: null, purchase_document_ids: [] } }))).toBeNull();
  });
  it("searches supplier, description, case and amount without caring for accents or case", () => {
    const rows = [row(), row({ id: "r2", supplier: "Otra Ltda", description: "Ácido", case: null, total: 5000 })];
    expect(searchRows(rows, "balanza").map((r) => r.id)).toEqual(["r1"]);
    expect(searchRows(rows, "acido").map((r) => r.id)).toEqual(["r2"]);
    expect(searchRows(rows, "119.000").map((r) => r.id)).toEqual(["r1"]);
    expect(searchRows(rows, "").length).toBe(2);
  });
  it("a new line takes only what the purchase still needs and what is left to split", () => {
    expect(defaultAmount(500000, row())).toBe(119000);
    expect(defaultAmount(30000, row())).toBe(30000);
    expect(defaultAmount(30000, row({ pending_clp: 0, total: 8000 }))).toBe(8000);
    expect(defaultAmount(0, row())).toBe(0);
  });
  it("sends one target per line, or the retiro flag", () => {
    const d: DraftLine = { key: "k", amount_clp: 5000, label: "x", target: { field: "expense_id", id: "e1" } };
    expect(toLine(d)).toEqual({ amount_clp: 5000, expense_id: "e1" });
    expect(toLine({ key: "k", amount_clp: 3000, label: "Retiro", target: { field: "is_retiro", id: "" } })).toEqual({ amount_clp: 3000, is_retiro: true });
  });
});
