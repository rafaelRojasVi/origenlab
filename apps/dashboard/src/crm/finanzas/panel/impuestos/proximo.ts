/**
 * «What do we pay the tax office next, and when»: the one answer Resumen and Impuestos can share.
 * Returns the dated obligations from today to the end of the calendar, earliest first: the Tesorería
 * instalments (this month's plus the late ones, then the next month's) and the F29 of each month
 * (amount `null` while the month is unknown, with its range). An overdue debt with no new date (a giro with
 * no agreement) is not here: Impuestos shows it apart. Today is `S.calendario.hoy`; nothing reads the clock.
 */
import type { Clp, Iso, PanelSnapshot } from "../snapshot/types";
import { mesLabel } from "../papeles/papelesView";

export interface Obligacion {
  fecha: Iso;
  texto: string;
  monto: Clp | null;
  estimado: boolean;
  tipo: "cuotas" | "f29";
  /** «2026-12»: the month of the F29, or of the instalment. */
  periodo: string;
  rango: { min: Clp; max: Clp } | null;
}

/** Last day of the month `add` months after `iso`'s month. */
function finDeMes(iso: Iso, add: number): Iso {
  const d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + add + 1, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function proximoImpuesto(S: PanelSnapshot): Obligacion[] {
  const I = S.impuestos, out: Obligacion[] = [], hoy = S.calendario.hoy, hasta = S.calendario.hasta, d = I.deuda_tgr;
  const primera = I.convenios.map((c) => c.proxima).sort()[0];
  if (primera && d) {
    out.push({ fecha: primera, texto: "Tesorería: cuotas de los convenios de pago (la del mes y las atrasadas)", monto: d.cuotas_a_pagar_31_dic, estimado: false, tipo: "cuotas", periodo: primera.slice(0, 7), rango: null });
    const sig = finDeMes(primera, 1);
    out.push({ fecha: sig, texto: "Tesorería: cuotas mensuales de los convenios", monto: d.cuota_mensual, estimado: false, tipo: "cuotas", periodo: sig.slice(0, 7), rango: null });
  }
  const f = I.proximo_f29, s = I.siguiente_f29;
  if (f) out.push({ fecha: f.vence, texto: `F29 de ${mesLabel(f.periodo)} (IVA y PPM)`, monto: f.a_pagar, estimado: !!f.estimado, tipo: "f29", periodo: f.periodo, rango: null });
  if (s) out.push({ fecha: s.vence, texto: `F29 de ${mesLabel(s.periodo)} (IVA y PPM)`, monto: s.a_pagar ?? null, estimado: true, tipo: "f29", periodo: s.periodo, rango: s.rango ? { min: s.rango.min, max: s.rango.max } : null });
  return out.filter((x) => x.fecha >= hoy && (!hasta || x.fecha <= hasta)).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}
