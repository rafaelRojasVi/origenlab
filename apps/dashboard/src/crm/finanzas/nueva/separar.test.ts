import { describe, expect, it } from "vitest";
import { defaultAmount, searchRows, targetOf, toLine, type Candidate, type DraftLine } from "./separar";

const row = (over: Partial<Candidate> = {}): Candidate => ({ target_kind: "supplier_order", target_id: "so1", label: "Proveedor Demo · Pedido de balanzas", date: "2026-12-01", total: 119000, pending_clp: 119000, case: { id: "c1", title: "Balanza Ficticia", org_name: "Cliente Ficticio" }, ...over });

describe("separar", () => {
  it("points a line at the order, the expense or the invoice", () => {
    expect(targetOf(row())).toEqual({ field: "supplier_order_id", id: "so1" });
    expect(targetOf(row({ target_kind: "expense", target_id: "e1" }))).toEqual({ field: "expense_id", id: "e1" });
    expect(targetOf(row({ target_kind: "purchase_document", target_id: "pd1" }))).toEqual({ field: "purchase_document_id", id: "pd1" });
  });
  it("searches label, client and pending amount without caring for accents or case", () => {
    const rows = [row(), row({ target_id: "so2", label: "Otra Ltda · Ácido", case: null, pending_clp: 5000 })];
    expect(searchRows(rows, "cliente fic").map((r) => r.target_id)).toEqual(["so1"]);
    expect(searchRows(rows, "acido").map((r) => r.target_id)).toEqual(["so2"]);
    expect(searchRows(rows, "119.000").map((r) => r.target_id)).toEqual(["so1"]);
    expect(searchRows(rows, "").length).toBe(2);
  });
  it("a new line takes only what the purchase still needs and what is left to split", () => {
    expect(defaultAmount(500000, row())).toBe(119000);
    expect(defaultAmount(30000, row())).toBe(30000);
    expect(defaultAmount(0, row())).toBe(0);
  });
  it("sends one target per line, or the retiro flag", () => {
    const d: DraftLine = { key: "k", amount_clp: 5000, label: "x", target: { field: "expense_id", id: "e1" } };
    expect(toLine(d)).toEqual({ amount_clp: 5000, expense_id: "e1" });
    expect(toLine({ key: "k", amount_clp: 3000, label: "Retiro", target: { field: "is_retiro", id: "" } })).toEqual({ amount_clp: 3000, is_retiro: true });
  });
});
