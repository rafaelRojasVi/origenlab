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
  it("never shows raw JSON for an unknown refusal or a dead network", () => {
    expect(plainError(refusal("something_new", 500))).toBe("No se pudo guardar. No se cambió nada.");
    expect(plainError(new TypeError("Failed to fetch"))).toBe("No se pudo guardar. Revisa la conexión; no se cambió nada.");
  });
});
