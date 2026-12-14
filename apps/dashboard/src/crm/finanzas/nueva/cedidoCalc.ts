/** Invoices ceded to a factoring company whose settlement is not recorded yet: money that is neither collected nor «por cobrar». */
import type { VentaInvoice } from "./FacturasVenta";

export const sinLiquidar = (rows: VentaInvoice[]): VentaInvoice[] => rows.filter((r) => r.cesion?.falta_liquidacion && !r.anulada_por);

/** The line under Facturas / Ventas totals; the API's own total wins when it is there. */
export function cedidoLine(rows: VentaInvoice[], api?: { count: number; total: number }): { n: number; total: number } {
  const open = sinLiquidar(rows);
  return api ? { n: api.count, total: api.total } : { n: open.length, total: open.reduce((a, r) => a + r.total, 0) };
}

/** Case id → the ceded invoices still waiting for their settlement. */
export function cedidoByCase(rows: VentaInvoice[]): Map<string, VentaInvoice[]> {
  const m = new Map<string, VentaInvoice[]>();
  for (const r of sinLiquidar(rows)) if (r.case) m.set(r.case.id, [...(m.get(r.case.id) ?? []), r]);
  return m;
}
