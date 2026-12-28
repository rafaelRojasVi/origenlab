/**
 * «What do we pay the tax office next, and when»: the one answer Resumen and Impuestos can share.
 * Returns the dated obligations from today to the end of the calendar, earliest first: every unpaid Tesorería
 * instalment of the agreements a person typed (the late ones too) and the F29 of each month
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
  /** The instalment this row is (`tipo: "cuotas"`): «Ya lo pagamos» marks exactly it. */
  cuotaId?: string;
  atrasada?: boolean;
  /** «2026-12»: the month of the F29, or of the instalment. */
  periodo: string;
  rango: { min: Clp; max: Clp } | null;
}

export function proximoImpuesto(S: PanelSnapshot): Obligacion[] {
  const I = S.impuestos, out: Obligacion[] = [], hoy = S.calendario.hoy, hasta = S.calendario.hasta;
  for (const c of I.convenios) for (const q of c.cuotas) {
    if (q.estado === "pagada") continue;
    out.push({ fecha: q.vence, texto: `Tesorería: cuota ${q.numero} de ${c.cuotas.length} del convenio ${c.resolucion}${q.estado === "atrasada" ? " (atrasada)" : ""}`, monto: q.monto, estimado: false, tipo: "cuotas", periodo: q.vence.slice(0, 7), rango: null, cuotaId: q.id, atrasada: q.estado === "atrasada" });
  }
  const f = I.proximo_f29, s = I.siguiente_f29;
  if (f) out.push({ fecha: f.vence, texto: `F29 de ${mesLabel(f.periodo)} (IVA y PPM)`, monto: f.a_pagar, estimado: !!f.estimado, tipo: "f29", periodo: f.periodo, rango: null });
  if (s) out.push({ fecha: s.vence, texto: `F29 de ${mesLabel(s.periodo)} (${s.solo_iva ? "solo el IVA proyectado; falta el PPM" : "IVA y PPM"})`, monto: s.a_pagar ?? null, estimado: true, tipo: "f29", periodo: s.periodo, rango: s.rango ? { min: s.rango.min, max: s.rango.max } : null });
  return out.filter((x) => (x.fecha >= hoy || x.atrasada) && (!hasta || x.fecha <= hasta)).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}
