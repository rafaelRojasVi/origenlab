/** «Qué falta» of a sale: each API warning in plain words with where to fix it. */
import { clp } from "./plataCalc";

export interface Falta { text: string; fix: string; go: "gastos" | "facturas" | null }

export function faltasOf(warnings: string[], costKind: string, venta?: { facturado?: number; total?: number }): Falta[] {
  const parte = venta?.facturado != null && venta.total != null
    ? `Facturado ${clp(venta.facturado)} de ${clp(venta.total)} con IVA: falta facturar ${clp(venta.total - venta.facturado)}.` : "Falta facturar el resto de la venta.";
  const out: Falta[] = [];
  for (const w of warnings) {
    const t = w.toLowerCase();
    if (t.includes("costo real de importación")) out.push({ text: "Falta el costo real de la importación (flete, aduana).", fix: "Anota o adjunta esos gastos en Gastos y asígnalos a esta venta: hasta entonces la ganancia usa el estimado de la cotización.", go: "gastos" });
    else if (t.startsWith("falta el flete y la aduana")) out.push({ text: "Falta el flete y la aduana: la ganancia todavía no los descuenta.", fix: "Cuando llegue la factura del flete o la declaración de aduana, anótala en Gastos y asígnala a esta venta. Hasta entonces la ganancia es mayor que la real.", go: "gastos" });
    else if (t.includes("costo estimado")) out.push({ text: "El costo es el estimado de la cotización, no el real.", fix: "Registra el pedido al proveedor en Gastos para que la ganancia use el costo real.", go: "gastos" });
    else if (t.includes("lo facturado es menos")) out.push({ text: parte, fix: "Ya hay factura por una parte (por ejemplo, el anticipo). La del saldo aparece en Facturas › De venta cuando la emitas.", go: "facturas" });
    else if (t.includes("faltan facturas")) out.push({ text: "Todavía no hay factura de esta venta.", fix: "Cuando emitas la factura aparece en Facturas › De venta, enlazada a esta venta.", go: "facturas" });
    else out.push({ text: w.charAt(0).toUpperCase() + w.slice(1) + ".", fix: "", go: null });
  }
  if (costKind === "sin_costo" && !out.some((x) => x.go === "gastos")) out.push({ text: "Esta venta no tiene costo registrado.", fix: "Registra el pedido al proveedor en Gastos.", go: "gastos" });
  return out;
}
