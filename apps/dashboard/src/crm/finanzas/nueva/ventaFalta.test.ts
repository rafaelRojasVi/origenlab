import { describe, expect, it } from "vitest";
import { faltasOf } from "./ventaFalta";

describe("faltasOf", () => {
  it("turns the API warnings into a sentence and a place to fix them", () => {
    const f = faltasOf(["falta el costo real de importación: usa el estimado", "faltan facturas: aún no hay factura de esta venta"], "mixto");
    expect(f.map((x) => x.go)).toEqual(["gastos", "facturas"]);
    expect(f[0].text).toMatch(/costo real de la importación/);
  });
  it("a sale with no cost always points to Gastos", () => {
    expect(faltasOf([], "sin_costo")[0].go).toBe("gastos");
    expect(faltasOf([], "real")).toEqual([]);
  });
});
