/** «Reparto del mes»: the answer-first line, shared by Contabilidad and the Resumen card. */
import type { RepartoData } from "./financeApi";
import { monthName } from "./ivaHeadline";

export function repartoHeadline(r: RepartoData, clp: (n: number) => string): string {
  const mes = monthName(r.month);
  if (r.entro === 0) return `En ${mes} no entró ningún pago.`;
  const reemb = r.sebastian.reembolso ? ` + reembolso ${clp(r.sebastian.reembolso)}` : "";
  const seba = `A Sebastián ${clp(r.sebastian.total)} (capital ${clp(r.sebastian.capital)} + mitad ${clp(r.sebastian.mitad)}${reemb})`;
  return `En ${mes} entraron ${clp(r.entro)}. ${seba} · a Tatiana ${clp(r.tatiana.total)}`;
}
