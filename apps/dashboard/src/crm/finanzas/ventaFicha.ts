/** «Venta»: small texts of the ficha (the reserve note, the IVA line, the cost kind, the cobro label); no calculation of money here. */
import type { VentaFicha } from "./financeApi";

type Clp = (n: number) => string;

export const costKindLabel = (kind: VentaFicha["cost"]["kind"]): string =>
  kind === "real" ? "costo real" : kind === "estimado" ? "costo estimado" : "sin costo";

/** «0,25 % de la venta sin IVA», or that no PPM rate is registered (the reserve is then 0). */
export const reservaNote = (f: VentaFicha): string =>
  f.renta.rate == null ? "sin tasa PPM registrada" : `${(f.renta.rate * 100).toLocaleString("es-CL", { maximumFractionDigits: 3 })} % de la venta sin IVA`;

/** «IVA a pagar de esta venta»: IVA venta − IVA compra, one sentence. */
export function ivaLine(f: VentaFicha, clp: Clp): string {
  if (!f.sale || f.iva_a_pagar_venta === null || f.cost.iva === null) return "IVA de esta venta: aún no se puede calcular.";
  return `IVA a pagar de esta venta: ${clp(f.sale.iva)} cobrado − ${clp(f.cost.iva)} pagado en compras = ${clp(f.iva_a_pagar_venta)}`;
}

/** «cobrado $X · por cobrar $Y» for a row of the ventas list. */
export function cobroLabel(f: VentaFicha, clp: Clp): string {
  return f.por_cobrar === null ? "—" : f.por_cobrar <= 0 ? `cobrado ${clp(f.cobrado)}` : `cobrado ${clp(f.cobrado)} · por cobrar ${clp(f.por_cobrar)}`;
}
