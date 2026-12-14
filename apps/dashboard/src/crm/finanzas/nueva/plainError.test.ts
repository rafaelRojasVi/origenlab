import { describe, expect, it } from "vitest";
import { OperatorApiError } from "../../../api/operatorClient";
import { plainError } from "./plainError";

const refusal = (code: string, status: number) => new OperatorApiError(JSON.stringify({ error: { code: "conflict", message: "x", details: { code, message: "x" } } }), status);

describe("plainError", () => {
  it("says in plain Chilean Spanish why a button was refused", () => {
    expect(plainError(refusal("unsupported_media_type", 415))).toMatch(/aviso del banco como texto/);
    expect(plainError(refusal("confirmation_by_registrant", 409))).toMatch(/otra persona/);
    expect(plainError(refusal("partner_transfer_has_allocations", 409))).toMatch(/separad/);
    expect(plainError(refusal("stale_version", 409))).toMatch(/Otra persona cambió.*sigue aquí/);
    expect(plainError(refusal("date_in_future", 422))).toMatch(/futura/);
  });
  it("says in words why a payment or a supplier order was refused", () => {
    const withDetails = new OperatorApiError(JSON.stringify({ error: { code: "conflict", message: "x", details: { code: "payment_exceeds_row", message: "x", total_clp: 616420, paid_clp: 100000 } } }), 409);
    expect(plainError(withDetails)).toMatch(/616\.420.*100\.000/);
    expect(plainError(refusal("supplier_order_has_links", 409))).toMatch(/enlazado/);
    expect(plainError(refusal("supplier_order_has_payments", 409))).toMatch(/pagos/);
    expect(plainError(refusal("supplier_order_holds_allocation", 409))).toMatch(/separada/);
    expect(plainError(refusal("expense_removed", 409))).toMatch(/quitada/);
  });
  it("never shows raw JSON for an unknown refusal or a dead network", () => {
    expect(plainError(refusal("something_new", 500))).toBe("No se pudo guardar. No se cambió nada.");
    expect(plainError(new TypeError("Failed to fetch"))).toBe("No se pudo guardar. Revisa la conexión; no se cambió nada.");
  });
  it("explains the new refusals with what to do", () => {
    expect(plainError(refusal("row_has_payments", 409))).toMatch(/edita o quita un pago/);
    expect(plainError(refusal("row_paid_by_hand", 409))).toMatch(/Quita esa fecha/);
    expect(plainError(refusal("allocation_not_sebastian", 409))).toMatch(/pagó él/);
    expect(plainError(refusal("duplicate_payment_line", 422))).toMatch(/dos veces/);
    expect(plainError(refusal("fx_rate_missing", 422))).toMatch(/Escribe lo que costó en pesos/);
  });
  it("shows the API's own Spanish for an entrega the registrant cannot confirm", () => {
    const e = new OperatorApiError(JSON.stringify({ error: { code: "conflict", message: "x", details: { code: "confirmation_by_registrant", message: "La registró Rafael: la confirma Tatiana." } } }), 409);
    expect(plainError(e)).toBe("La registró Rafael: la confirma Tatiana.");
  });
});
