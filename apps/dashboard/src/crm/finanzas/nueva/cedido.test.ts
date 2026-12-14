import { describe, expect, it } from "vitest";
import { cedidoByCase, cedidoLine } from "./cedidoCalc";
import type { VentaInvoice } from "./FacturasVenta";

const inv = (id: string, total: number, open: boolean, caseId: string | null): VentaInvoice => ({ id, total, folio: 1, anulada_por: null, case: caseId ? { id: caseId, title: "t", org_name: null } : null, cesion: { falta_liquidacion: open } } as unknown as VentaInvoice);

describe("ceded, waiting for the settlement", () => {
  const rows = [inv("a", 273700, true, "c1"), inv("b", 156783, true, "c2"), inv("c", 500000, false, "c3")];
  it("adds up what is neither collected nor por cobrar", () => expect(cedidoLine(rows)).toEqual({ n: 2, total: 430483 }));
  it("prefers the API's own total", () => expect(cedidoLine(rows, { count: 3, total: 1 })).toEqual({ n: 3, total: 1 }));
  it("groups by sale, ignoring settled ones", () => expect([...cedidoByCase(rows).keys()]).toEqual(["c1", "c2"]));
});
