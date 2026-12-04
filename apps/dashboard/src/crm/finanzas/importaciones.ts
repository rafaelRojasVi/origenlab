/** «Importaciones»: the texts and the share split of the drawer, as plain functions (no money is computed here beyond a split). */
import type { Envio } from "./financeApi";

type Clp = (n: number) => string;

/** Percentages that add up to exactly 100, proportional to each case's sale neto; equal when any neto is unknown. */
export function defaultShares(nets: Array<number | null>): number[] {
  const n = nets.length;
  if (n === 0) return [];
  const known = nets.every((x) => x != null && x > 0);
  const total = known ? (nets as number[]).reduce((a, b) => a + b, 0) : n;
  const out = nets.map((x) => Math.round((((known ? (x as number) : 1) / total) * 100) * 10) / 10);
  out[n - 1] = Math.round((100 - out.slice(0, -1).reduce((a, b) => a + b, 0)) * 10) / 10;
  return out;
}

/** «costó traerla $R (X % de la mercadería)». */
export function costLine(e: Envio, clp: Clp): string {
  if (e.kind === "mercaderia") return `Compra local de ${clp(e.goods ?? 0)} neto.`;
  const pct = e.landing_pct == null ? "" : ` (${e.landing_pct.toLocaleString("es-CL", { maximumFractionDigits: 1 })} % de la mercadería)`;
  return `Costó traerla ${clp(e.landing)}${pct}.`;
}

/** «Las cotizaciones estimaban $E» and the gap, or why there is no comparison. */
export function estimateLine(e: Envio, clp: Clp): string | null {
  const c = e.comparison;
  if (!c) return null;
  if (c.estimated == null) return e.estimate_missing > 0 ? "Alguna cotización no tiene costo de importación estimado." : null;
  const d = c.difference ?? 0;
  const pct = c.difference_pct == null ? "" : ` (${d < 0 ? "−" : "+"}${Math.abs(c.difference_pct).toLocaleString("es-CL", { maximumFractionDigits: 1 })} %)`;
  return `Las cotizaciones estimaban ${clp(c.estimated)} · real ${clp(c.real)} · diferencia ${d < 0 ? "−" : "+"}${clp(Math.abs(d))}${pct}`;
}
