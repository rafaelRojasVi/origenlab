/** What «Anotar un convenio» needs besides the form: monthly instalment rows and the checks the API will repeat. */
import type { CuotaNueva } from "../shell/acciones";
import type { Clp, Iso } from "../snapshot/types";

/** `n` monthly instalments from `primera` (same day of the month, or the month's last day when it is shorter), each of `monto`. */
export function armarCuotas(n: number, primera: Iso, monto: Clp): CuotaNueva[] {
  const [y, m, d] = primera.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const fin = new Date(Date.UTC(y, m - 1 + i + 1, 0)).getUTCDate();
    const t = new Date(Date.UTC(y, m - 1 + i, Math.min(d, fin)));
    return { numero: i + 1, vence: t.toISOString().slice(0, 10), monto };
  });
}

/** «9001, 9002» → [9001, 9002]; null when a piece is not a whole folio. */
export function foliosDe(texto: string): number[] | null {
  const partes = texto.split(/[\s,;]+/).filter(Boolean);
  if (!partes.length || partes.length > 20) return null;
  const n = partes.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  return n.every((x) => x > 0) ? [...new Set(n)] : null;
}

/** What is wrong with the form, in plain words; `null` when it can be sent. */
export function problemaConvenio(f: { resolucion: string; fecha: Iso; hoy: Iso; folios: string; total: Clp; cuotas: CuotaNueva[] }): string | null {
  if (!f.resolucion.trim()) return "Escribe el número de la resolución del convenio.";
  if (!f.fecha || f.fecha > f.hoy) return "Escribe el día en que se acordó; no puede ser futuro.";
  if (!foliosDe(f.folios)) return "Escribe el número de folio del giro (varios, separados por coma).";
  if (!(f.total > 0)) return "Escribe el total del convenio en pesos.";
  if (!f.cuotas.length) return "Arma las cuotas: cuántas son, cuándo vence la primera y de cuánto cada una.";
  if (f.cuotas.some((q) => !q.vence || !(q.monto > 0))) return "Cada cuota necesita un día y un monto.";
  return null;
}
