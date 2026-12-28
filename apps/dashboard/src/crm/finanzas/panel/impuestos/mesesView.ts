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

/** The month of a day, and the month before it: «2026-12-25» -> «2026-12» / «2026-11». */
const mesDeDia = (dia: string) => dia.slice(0, 7);
const mesAntes = (m: string) => clave(m, -1);
const maxMes = (a: string, b: string) => (a >= b ? a : b);

/** Every month from the first F29 on to `hasta` (default: the last one already due, i.e. the month before today; a month nobody typed is «falta anotar»), newest first. */
export function mesesAnteriores(S: PanelSnapshot, hasta?: string): FilaMes[] {
  const ps = S.impuestos.periodos_f29;
  if (!ps.length) return [];
  const por = new Map(ps.map((p) => [p.periodo, p]));
  const primero = ps[0].periodo, ultimo = maxMes(ps[ps.length - 1].periodo, hasta ?? mesAntes(mesDeDia(S.meta.fecha_datos))), giros = S.impuestos.giros as Giro[];
  const out: FilaMes[] = [];
  for (let k = 0; k <= mdiff(primero, ultimo); k++) {
    const periodo = clave(primero, k), p = por.get(periodo) ?? null;
    out.push({ periodo, p, giro: giros.find((g) => g.periodo === periodo) ?? null, falta: !p || p.anotado === false || DICE_QUE_FALTA.test(`${p.fuente} ${p.nota ?? ""}`) });
  }
  return out.reverse();
}

/** The months the «Anotar el F29 de un mes» picker offers: from the first F29 to the CURRENT month, newest first. */
export const mesesAnotables = (S: PanelSnapshot): FilaMes[] => mesesAnteriores(S, maxMes(mesDeDia(S.meta.fecha_datos), S.impuestos.proximo_f29?.periodo ?? ""));
