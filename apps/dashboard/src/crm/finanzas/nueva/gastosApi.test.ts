import { describe, expect, it, vi } from "vitest";

const { post } = vi.hoisted(() => ({ post: vi.fn(async () => ({})) }));
vi.mock("../financeApi", async (orig) => ({ ...(await orig<object>()), post }));
import { linkOrderDocument, setPaidBy, unlinkOrderDocument } from "./gastosApi";

describe("gastosApi commands", () => {
  it("undoing a decision takes the very link back, at the version it was created", async () => {
    await linkOrderDocument("o1", "d1", "factura");
    expect(post).toHaveBeenLastCalledWith("/v2/commands/link-order-document", expect.objectContaining({ supplier_order_id: "o1", purchase_document_id: "d1", kind: "factura" }), expect.any(String));
    await unlinkOrderDocument("l1", 1);
    expect(post).toHaveBeenLastCalledWith("/v2/commands/unlink-order-document", expect.objectContaining({ link_id: "l1", expected_version: 1 }), expect.any(String));
  });
  it("«Pagó con» can go back to nobody", async () => {
    await setPaidBy("expense", "e1", 3, null);
    expect(post).toHaveBeenLastCalledWith("/v2/commands/set-paid-by", expect.objectContaining({ paid_by: null, expected_version: 3 }), expect.any(String));
  });
});

import { docProblem, isTextFile } from "./docsApi";
describe("attach a bank notice", () => {
  it("accepts a small .txt or .eml (sent as a comprobante), refuses a big one and any other type", () => {
    expect(isTextFile({ type: "", name: "aviso.eml" })).toBe(true);
    expect(docProblem({ type: "text/plain", name: "aviso.txt", size: 2000 })).toBeNull();
    expect(docProblem({ type: "text/plain", name: "aviso.txt", size: 300 * 1024 })).toMatch(/256 KB/);
    expect(docProblem({ type: "text/html", name: "a.pdf.html", size: 10 })).toMatch(/Solo se aceptan/);
    expect(docProblem({ type: "application/pdf", name: "a.pdf", size: 10 })).toBeNull();
  });
});

import { addRowPayment, removeRowPayment, removeSupplierOrder, setPaidOn } from "./gastosApi";
describe("payments and orders", () => {
  it("Pagado el and Pagó con also reach an SII purchase document", async () => {
    await setPaidOn("purchase_document", "d1", 4, "2026-12-10");
    expect(post).toHaveBeenLastCalledWith("/v2/commands/set-paid-on", expect.objectContaining({ subject_kind: "purchase_document", subject_id: "d1", expected_version: 4, paid_on: "2026-12-10" }), expect.any(String));
  });
  it("sends one payment over several rows, removes it by group, and quits an order with its reason", async () => {
    await addRowPayment({ paid_on: "2026-12-10", paid_by: "sebastian", lines: [{ subject_kind: "supplier_order", subject_id: "a", amount_clp: 1 }, { subject_kind: "supplier_order", subject_id: "b", amount_clp: 2 }] });
    expect(post).toHaveBeenLastCalledWith("/v2/commands/add-row-payment", expect.objectContaining({ paid_by: "sebastian", lines: expect.any(Array) }), expect.any(String));
    await removeRowPayment("g1");
    expect(post).toHaveBeenLastCalledWith("/v2/commands/remove-row-payment", expect.objectContaining({ payment_group: "g1" }), expect.any(String));
    await removeSupplierOrder("o1", 2, "se canceló");
    expect(post).toHaveBeenLastCalledWith("/v2/commands/remove-supplier-order", expect.objectContaining({ order_id: "o1", expected_version: 2, note: "se canceló" }), expect.any(String));
  });
});
