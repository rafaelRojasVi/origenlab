/** «Meses anteriores»: one row per month from the first F29 on, newest first; a month with no row is «falta registrar». */
import type { PanelSnapshot } from "../snapshot/types";
import type { Giro, PeriodoF29 } from "./tipos";

export interface FilaMes { periodo: string; p: PeriodoF29 | null; giro: Giro | null; falta: boolean }

/** Months apart, `b` − `a`, both «YYYY-MM». */
export const mdiff = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
const clave = (primero: string, k: number) => {
  const d = new Date(Number(primero.slice(0, 4)), Number(primero.slice(5, 7)) - 1 + k, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
/** shortcut: reads the data's own words («falta registrar», «no está registrado»…); give the data a flag when it has one. */
const DICE_QUE_FALTA = /(no est[aá] (en|registrad)|falta registrar|sin registrar|todav[ií]a no)/i;

export function mesesAnteriores(S: PanelSnapshot): FilaMes[] {
  const ps = S.impuestos.periodos_f29;
  if (!ps.length) return [];
  const por = new Map(ps.map((p) => [p.periodo, p]));
  const primero = ps[0].periodo, ultimo = ps[ps.length - 1].periodo, giros = S.impuestos.giros as Giro[];
  const out: FilaMes[] = [];
  for (let k = 0; k <= mdiff(primero, ultimo); k++) {
    const periodo = clave(primero, k), p = por.get(periodo) ?? null;
    out.push({ periodo, p, giro: giros.find((g) => g.periodo === periodo) ?? null, falta: !p || DICE_QUE_FALTA.test(`${p.fuente} ${p.nota ?? ""}`) });
  }
  return out.reverse();
}
