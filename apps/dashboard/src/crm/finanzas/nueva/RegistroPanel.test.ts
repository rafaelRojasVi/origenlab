import { describe, expect, it } from "vitest";
import { cannotUndo, show } from "./RegistroPanel";

describe("Registro wording", () => {
  it("reads raw values in Spanish, in one place", () => {
    expect(show("empresa")).toBe("falta dato");
    expect(show("sebastian")).toBe("Sebastián");
    expect(show(119000)).toBe((119000).toLocaleString("es-CL"));
    expect(show(null)).toBe("—");
    expect(show("Arriendo oficina")).toBe("Arriendo oficina");
  });
  it("says which removals cannot be undone from here", () => {
    expect(cannotUndo("expense.removed")).toBe(true);
    expect(cannotUndo("finance_document.removed")).toBe(true);
    expect(cannotUndo("supplier_order_document.unlinked")).toBe(true);
    expect(cannotUndo("partner_transfer.removed")).toBe(false);
    expect(cannotUndo("expense.created")).toBe(false);
  });
});
