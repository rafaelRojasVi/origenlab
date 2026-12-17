import { describe, expect, it } from "vitest";
import { faltasOf } from "./ventaFalta";

describe("faltasOf", () => {
  it("turns the API warnings into a sentence and a place to fix them", () => {
    const f = faltasOf(["falta el costo real de importación: usa el estimado", "faltan facturas: aún no hay factura de esta venta"], "mixto");
    expect(f.map((x) => x.go)).toEqual(["gastos", "facturas"]);
    expect(f[0].text).toMatch(/costo real de la importación/);
  });
  it("tells a sale with no invoice from one invoiced in part, and names a missing freight and customs", () => {
    const [none, part, flete] = faltasOf(["faltan facturas: aún no hay factura de esta venta", "faltan facturas: lo facturado es menos que el total de la venta",
      "falta el flete y la aduana: la cotización no los estima y aún no hay documento; la ganancia no los descuenta"], "real");
    expect(none.text).toBe("Todavía no hay factura de esta venta.");
    expect(part.text).toBe("Falta facturar el resto de la venta.");
    expect(part.go).toBe("facturas");
    expect(flete.text).toBe("Falta el flete y la aduana: la ganancia todavía no los descuenta.");
    expect(flete.go).toBe("gastos");
  });
  it("says how much is invoiced when it knows the amounts", () => {
    const [part] = faltasOf(["faltan facturas: lo facturado es menos que el total de la venta"], "real", { facturado: 400000, total: 1190000 });
    expect(part.text).toBe("Facturado $\u00a0400.000 de $\u00a01.190.000 con IVA: falta facturar $\u00a0790.000.");
  });
  it("a sale with no cost always points to Gastos", () => {
    expect(faltasOf([], "sin_costo")[0].go).toBe("gastos");
    expect(faltasOf([], "real")).toEqual([]);
  });
});
