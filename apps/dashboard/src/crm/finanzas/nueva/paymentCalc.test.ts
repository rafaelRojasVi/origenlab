import { describe, expect, it } from "vitest";
import type { GastoRow } from "./gastosApi";
import { checkPayment, paidByDerived, partlyPaidText, payable, remaining } from "./paymentCalc";

const row = (over: Partial<GastoRow> = {}): GastoRow => ({
  id: "r1", kind: "caso", date: "2026-12-01", supplier: "Proveedor Demo", description: "Pedido", currency: "CLP", neto: null, exento: null, iva: null, total: 400000, amount_kind: "documento",
  case: null, paid_by: null, paid_on: null, paid: null, estado: "sin_fecha_de_pago", group: "caso", estimado: false, version: 1, source: "pedido",
  refs: { supplier_order_id: "so1", purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null }, allocated_clp: 0, pending_clp: 400000, documents: [], ...over,
});

describe("paymentCalc", () => {
  it("what is left to pay on a row, and which rows can take a payment", () => {
    expect(remaining(row())).toBe(400000);
    expect(remaining(row({ pagado_clp: 150000 }))).toBe(250000);
    expect(remaining(row({ pagado_clp: 400000 }))).toBe(0);
    expect(payable(row())).toBe(true);
    expect(payable(row({ estado: "aduana" }))).toBe(false);
    expect(payable(row({ nota_credito: true }))).toBe(false);
    expect(payable(row({ refs: { ...row().refs, supplier_order_id: null, tax_giro_id: "g1" } }))).toBe(false);
  });
  it("one transfer over several rows: the lines must add up to it, each within what its row still needs", () => {
    const a = row({ id: "a", total: 400000 });
    const b = row({ id: "b", total: 300000, pagado_clp: 100000 });
    expect(checkPayment(616420, [{ row: a, amount: 416420 }, { row: b, amount: 200000 }])).toMatchObject({ left: 0 });
    expect(checkPayment(616420, [{ row: a, amount: 416420 }, { row: b, amount: 200000 }]).error).toMatch(/Una fila pasa de lo que falta.*400\.000/);
    expect(checkPayment(600000, [{ row: a, amount: 400000 }, { row: b, amount: 200000 }])).toMatchObject({ left: 0, error: null });
    expect(checkPayment(600000, [{ row: a, amount: 300000 }, { row: b, amount: 200000 }])).toMatchObject({ left: 100000 });
    expect(checkPayment(600000, [{ row: a, amount: 300000 }, { row: b, amount: 200000 }]).error).toMatch(/Faltan.*100\.000 por repartir/);
    expect(checkPayment(500000, [{ row: a, amount: 400000 }, { row: b, amount: 200000 }]).error).toMatch(/Te pasaste por/);
  });
});

describe("a row paid in part", () => {
  const partly = { total: 100000, pagado_clp: 40000, pagado_en_parte: true, payments: [{ amount_clp: 60000, paid_by: "tatiana" }, { amount_clp: 40000, paid_by: "sebastian" }] } as never;
  it("says paid, of how much, and what is left", () => expect(partlyPaidText(partly)?.replace(/\s/g, " ")).toBe("pagado $ 40.000 de $ 100.000 · falta $ 60.000"));
  it("reads who paid from the payments, biggest first", () => expect(paidByDerived(partly)).toBe("Tatiana y Sebastián"));
});
