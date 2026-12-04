/** «Ficha de la venta»: the answer-first line, the math and the ventas-list figures, as text (no calculation of money here). */
import type { VentaFicha } from "./financeApi";

type Clp = (n: number) => string;

/** «Ganancia real $X · a Sebastián $Y (capital $C + mitad $H) · a Tatiana $Z», or why it cannot be said. */
export function ventaHeadline(f: VentaFicha, clp: Clp): string {
  if (f.ganancia_real === null || !f.sebastian || !f.tatiana) return "Ganancia real: aún no se puede calcular.";
  return `Ganancia real ${clp(f.ganancia_real)} · a Sebastián ${clp(f.sebastian.total)} (capital ${clp(f.sebastian.capital)}${f.sebastian.capital_puesto < f.sebastian.capital ? `, ya puesto ${clp(f.sebastian.capital_puesto)}` : ""} + mitad ${clp(f.sebastian.mitad)}) · a Tatiana ${clp(f.tatiana.mitad)}`;
}

export const costKindLabel = (kind: VentaFicha["cost"]["kind"]): string =>
  kind === "real" ? "costo real" : kind === "estimado" ? "costo estimado" : "sin costo";

/** Venta neta − Costo neto − Reserva renta = Ganancia, one line each; a missing figure shows «—». */
export function ventaMath(f: VentaFicha, clp: Clp): Array<{ label: string; value: string; strong?: boolean }> {
  const v = (n: number | null | undefined) => (n == null ? "—" : clp(n));
  const rate = f.renta.rate == null ? "sin tasa PPM registrada" : `${(f.renta.rate * 100).toLocaleString("es-CL", { maximumFractionDigits: 3 })} % de la venta neta`;
  return [
    { label: "Venta neta", value: v(f.sale?.neto) },
    { label: `− Costo neto (${costKindLabel(f.cost.kind)})`, value: v(f.cost.neto) },
    { label: `− Reserva de renta (${rate})`, value: v(f.renta.reserva) },
    { label: "= Ganancia real", value: v(f.ganancia_real), strong: true },
  ];
}

/** «IVA a pagar de esta venta»: IVA venta − IVA compra, one sentence. */
export function ivaLine(f: VentaFicha, clp: Clp): string {
  if (!f.sale || f.iva_a_pagar_venta === null || f.cost.iva === null) return "IVA de esta venta: aún no se puede calcular.";
  return `IVA a pagar de esta venta: ${clp(f.sale.iva)} cobrado − ${clp(f.cost.iva)} pagado en compras = ${clp(f.iva_a_pagar_venta)}`;
}

/** «cobrado $X · por cobrar $Y» for a row of the ventas list. */
export function cobroLabel(f: VentaFicha, clp: Clp): string {
  return f.por_cobrar === null ? "—" : f.por_cobrar <= 0 ? `cobrado ${clp(f.cobrado)}` : `cobrado ${clp(f.cobrado)} · por cobrar ${clp(f.por_cobrar)}`;
}
