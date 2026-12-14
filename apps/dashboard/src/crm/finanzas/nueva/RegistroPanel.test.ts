import { describe, expect, it } from "vitest";
import { cannotUndo, filterRegistro, RESTORABLE, show } from "./RegistroPanel";

describe("Registro wording", () => {
  it("reads raw values in Spanish, in one place", () => {
    expect(show("empresa")).toBe("falta dato");
    expect(show("sebastian")).toBe("Sebastián");
    expect(show(119000)).toBe((119000).toLocaleString("es-CL"));
    expect(show(null)).toBe("—");
    expect(show("Arriendo oficina")).toBe("Arriendo oficina");
  });
  it("says which removals cannot be undone from here", () => {
    expect(cannotUndo("supplier_order_document.unlinked")).toBe(true);
    expect(cannotUndo("expense.removed")).toBe(false);
    expect(RESTORABLE.has("expense.removed") && RESTORABLE.has("finance_document.removed") && RESTORABLE.has("purchase_allocation.removed")).toBe(true);
    expect(RESTORABLE.has("partner_transfer.removed")).toBe(false);
    expect(cannotUndo("partner_transfer.removed")).toBe(false);
    expect(cannotUndo("expense.created")).toBe(false);
  });
  it("filters by who, what and date", () => {
    const it = (who: string, what: string, at: string) => ({ at, who, what, event_type: "x", subject: { kind: "k", id: "i" }, changes: [], reason: null });
    const items = [it("Ana", "Editó un gasto", "2026-12-10T10:00:00Z"), it("Beto", "Quitó un documento", "2026-12-12T10:00:00Z")];
    expect(filterRegistro(items, { who: "Ana", what: "", from: "", to: "" })).toHaveLength(1);
    expect(filterRegistro(items, { who: "", what: "Quitó un documento", from: "", to: "" })[0].who).toBe("Beto");
    expect(filterRegistro(items, { who: "", what: "", from: "2026-12-11", to: "2026-12-12" })).toHaveLength(1);
    expect(filterRegistro(items, { who: "", what: "", from: "", to: "" })).toHaveLength(2);
  });
});

import { stillRemoved } from "./RegistroPanel";
describe("stillRemoved", () => {
  const ev = (event_type: string, id: string, at: string) => ({ at, who: "A", what: "x", event_type, subject: { kind: "expense", id }, changes: [], reason: null }) as never;
  it("lists removals not brought back since, newest first, once per subject", () => {
    const items = [ev("expense.restored", "e1", "3"), ev("expense.removed", "e1", "2"), ev("expense.removed", "e2", "2"), ev("finance_document.removed", "d1", "1"), ev("expense.created", "e2", "0")];
    expect(stillRemoved(items).map((i) => i.subject.id)).toEqual(["e2", "d1"]);
  });
});
