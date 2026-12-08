import { describe, expect, it } from "vitest";
import type { VentaFicha } from "./financeApi";
import { cobroLabel, ivaLine, reservaNote } from "./ventaFicha";

// Invented figures; the repository is public.
const clp = (n: number) => `$${n.toLocaleString("es-CL")}`;
const FICHA: VentaFicha = {
  case_id: "c1", title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-11-20",
  sale: { neto: 1_000_000, iva: 190_000, total: 1_190_000 },
  cost: { kind: "real", neto: 600_000, iva: 95_000, total: 695_000, lines: [] },
  iva_a_pagar_venta: 95_000, renta: { rate: 0.0025, reserva: 2_500 }, ganancia_real: 397_500, split_pct: 0.5,
  sebastian: { capital: 695_000, capital_puesto: 695_000, mitad: 198_750, total: 893_750 }, tatiana: { mitad: 198_750 },
  cobrado: 100_000, por_cobrar: 1_090_000, timeline: [], warnings: [], won_amount: { quoted_net: null, oc_net: null, case_version: null },
};

describe("ficha de la venta", () => {
  it("says the reserve rate, or that there is none", () => {
    expect(reservaNote(FICHA)).toBe("0,25 % de la venta sin IVA");
    expect(reservaNote({ ...FICHA, renta: { rate: null, reserva: 0 } })).toBe("sin tasa PPM registrada");
  });

  it("shows the IVA of the sale and what is owed to be collected", () => {
    expect(ivaLine(FICHA, clp)).toBe("IVA a pagar de esta venta: $190.000 cobrado − $95.000 pagado en compras = $95.000");
    expect(cobroLabel(FICHA, clp)).toBe("cobrado $100.000 · por cobrar $1.090.000");
    expect(cobroLabel({ ...FICHA, por_cobrar: 0, cobrado: 1_190_000 }, clp)).toBe("cobrado $1.190.000");
  });
});
