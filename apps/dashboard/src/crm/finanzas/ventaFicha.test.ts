import { describe, expect, it } from "vitest";
import type { VentaFicha } from "./financeApi";
import { cobroLabel, ivaLine, ventaHeadline, ventaMath } from "./ventaFicha";

// Invented figures; the repository is public.
const clp = (n: number) => `$${n.toLocaleString("es-CL")}`;
const FICHA: VentaFicha = {
  case_id: "c1", title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-11-20",
  sale: { neto: 1_000_000, iva: 190_000, total: 1_190_000 },
  cost: { kind: "real", neto: 600_000, iva: 95_000, total: 695_000, lines: [] },
  iva_a_pagar_venta: 95_000, renta: { rate: 0.0025, reserva: 2_500 }, ganancia_real: 397_500, split_pct: 0.5,
  sebastian: { capital: 695_000, capital_puesto: 695_000, mitad: 198_750, total: 893_750 }, tatiana: { mitad: 198_750 },
  cobrado: 100_000, por_cobrar: 1_090_000, timeline: [], warnings: [],
};

describe("ficha de la venta", () => {
  it("answers first: profit, Sebastián (capital + half) and Tatiana", () => {
    expect(ventaHeadline(FICHA, clp)).toBe("Ganancia real $397.500 · a Sebastián $893.750 (capital $695.000 + mitad $198.750) · a Tatiana $198.750");
  });

  it("says when the profit cannot be computed", () => {
    expect(ventaHeadline({ ...FICHA, ganancia_real: null, sebastian: null, tatiana: null }, clp)).toBe("Ganancia real: aún no se puede calcular.");
  });

  it("writes the math as four lines and marks an estimate", () => {
    expect(ventaMath(FICHA, clp).map((l) => [l.label, l.value])).toEqual([
      ["Venta neta", "$1.000.000"],
      ["− Costo neto (costo real)", "$600.000"],
      ["− Reserva de renta (0,25 % de la venta neta)", "$2.500"],
      ["= Ganancia real", "$397.500"],
    ]);
    const est = ventaMath({ ...FICHA, cost: { ...FICHA.cost, kind: "estimado" }, renta: { rate: null, reserva: 0 } }, clp);
    expect(est[1].label).toBe("− Costo neto (costo estimado)");
    expect(est[2].label).toBe("− Reserva de renta (sin tasa PPM registrada)");
  });

  it("shows the IVA of the sale and what is owed to be collected", () => {
    expect(ivaLine(FICHA, clp)).toBe("IVA a pagar de esta venta: $190.000 cobrado − $95.000 pagado en compras = $95.000");
    expect(cobroLabel(FICHA, clp)).toBe("cobrado $100.000 · por cobrar $1.090.000");
    expect(cobroLabel({ ...FICHA, por_cobrar: 0, cobrado: 1_190_000 }, clp)).toBe("cobrado $1.190.000");
  });
});
