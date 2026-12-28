import { describe, expect, it } from "vitest";
import { conImpuestos } from "./datosPrueba";
import { proximoImpuesto } from "./proximo";

describe("proximoImpuesto", () => {
  it("lists the dated obligations earliest first, with the F29 range while its month is unknown", () => {
    const L = proximoImpuesto(conImpuestos());
    expect(L.map((x) => [x.fecha, x.tipo, x.monto])).toEqual([
      ["2026-11-30", "cuotas", 20000], // the late one comes first
      ["2026-12-31", "cuotas", 20000],
      ["2026-12-31", "cuotas", 10000],
      ["2027-01-12", "f29", 423000],
      ["2027-01-31", "cuotas", 20000],
      ["2027-01-31", "cuotas", 10000],
      ["2027-02-22", "f29", null],
    ]);
    expect(L[0]).toMatchObject({ atrasada: true, cuotaId: "conv-1-q2" });
    expect(L[6].rango).toEqual({ min: 180000, max: 620000 });
    expect(L[3].estimado).toBe(true);
  });

  it("drops what is already past or beyond the calendar, and works with no debt", () => {
    const S = conImpuestos();
    S.calendario.hoy = "2027-01-01";
    S.calendario.hasta = "2027-02-01";
    expect(proximoImpuesto(S).map((x) => x.fecha)).toEqual(["2026-11-30", "2027-01-12", "2027-01-31", "2027-01-31"]); // a late instalment stays; a past one that is not late does not
    S.impuestos.convenios = [];
    S.impuestos.siguiente_f29 = null;
    expect(proximoImpuesto(S).map((x) => x.fecha)).toEqual(["2027-01-12"]);
    S.impuestos.proximo_f29 = null;
    expect(proximoImpuesto(S)).toEqual([]);
  });
});
