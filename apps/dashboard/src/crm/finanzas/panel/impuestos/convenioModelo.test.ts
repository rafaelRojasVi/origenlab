import { describe, expect, it } from "vitest";
import { armarCuotas, foliosDe, problemaConvenio } from "./convenioModelo";

describe("armarCuotas", () => {
  it("makes monthly instalments on the same day, and on the month's last day when it is shorter", () => {
    expect(armarCuotas(4, "2026-11-30", 1000).map((q) => [q.numero, q.vence])).toEqual([[1, "2026-11-30"], [2, "2026-12-30"], [3, "2027-01-30"], [4, "2027-02-28"]]);
    expect(armarCuotas(2, "2027-12-15", 5).map((q) => q.vence)).toEqual(["2027-12-15", "2028-01-15"]);
    expect(armarCuotas(3, "2028-01-31", 5).map((q) => q.vence)).toEqual(["2028-01-31", "2028-02-29", "2028-03-31"]);
  });
});

describe("foliosDe", () => {
  it("reads whole folios separated by commas or spaces, once each", () => {
    expect(foliosDe("9001, 9002 9001")).toEqual([9001, 9002]);
    expect(foliosDe("")).toBeNull();
    expect(foliosDe("90a1")).toBeNull();
    expect(foliosDe("0")).toBeNull();
  });
});

describe("problemaConvenio", () => {
  const ok = { resolucion: "R-1", fecha: "2026-12-10", hoy: "2026-12-28", folios: "9001", total: 100, cuotas: [{ numero: 1, vence: "2027-01-31", monto: 100 }] };
  it("says what is missing, in order, and nothing when the form can be sent", () => {
    expect(problemaConvenio(ok)).toBeNull();
    expect(problemaConvenio({ ...ok, resolucion: " " })).toMatch(/resolución/);
    expect(problemaConvenio({ ...ok, fecha: "2027-01-01" })).toMatch(/no puede ser futuro/);
    expect(problemaConvenio({ ...ok, folios: "x" })).toMatch(/folio/);
    expect(problemaConvenio({ ...ok, total: 0 })).toMatch(/total/);
    expect(problemaConvenio({ ...ok, cuotas: [] })).toMatch(/Arma las cuotas/);
    expect(problemaConvenio({ ...ok, cuotas: [{ numero: 1, vence: "", monto: 5 }] })).toMatch(/cada cuota/i);
  });
});
