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
