/** «Quién hace qué»: the headlines and the destination of each line (the API already sorts and totals them). */
import type { CrmSection } from "../crmRoute";
import { dayLabel } from "./calendarioWeeks";
import type { QuienHaceQueData, QuienItem } from "./financeApi";

/** «Transferir $X a más tardar el 10 dic», or «desde el 1 dic (vencido)» when the earliest day has passed. */
export function transferHeadline(s: QuienHaceQueData["sebastian"], today: string, money: (n: number) => string): string | null {
  if (s.transferir.length === 0 || !s.transferir_desde) return null;
  const when = s.transferir_desde < today ? `desde el ${dayLabel(s.transferir_desde)} (vencido)` : `a más tardar el ${dayLabel(s.transferir_desde)}`;
  return `Transferir ${money(s.transferir_total)} ${when}`;
}

/** «Capital a reponer ~$X, te vuelve hacia el 15 ene», or null when nothing has to be put up. */
export function vuelveHeadline(c: QuienHaceQueData["sebastian"]["capital"], money: (n: number) => string): string | null {
  if (c.amount <= 0) return null;
  return `Capital a reponer ~${money(c.amount)}, ${c.recovers_on ? `te vuelve hacia el ${dayLabel(c.recovers_on)}` : "no te vuelve en 4 meses"}`;
}

/** The page where the line is acted on. */
export function itemTarget(i: QuienItem): { section: CrmSection; id?: string } | null {
  switch (i.kind) {
    case "transferir": return { section: "fin-pagar" };
    case "iva": return { section: "fin-contabilidad" };
    case "cobrar": return { section: "fin-cobrar" };
    default: return i.case_id ? { section: "oportunidades", id: i.case_id } : null;
  }
}
