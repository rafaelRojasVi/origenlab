/** «Reparto del mes»: the answer-first line, shared by Contabilidad and the Resumen card. */
import type { RepartoData } from "./financeApi";
import { monthName } from "./ivaHeadline";

export function repartoHeadline(r: RepartoData, clp: (n: number) => string): string {
  const mes = monthName(r.month);
  if (r.entro === 0) return `En ${mes} no entró ningún pago.`;
  const reemb = r.sebastian.reembolso ? ` + reembolso ${clp(r.sebastian.reembolso)}` : "";
  // The headline is the proven figure; without it (older API) the all-cost one is named as such.
  const seba = r.probado
    ? `Con lo probado, a Sebastián ${clp(r.probado.sebastian_total)} (capital probado ${clp(r.probado.capital)} + mitad ${clp(r.sebastian.mitad)}${reemb})`
    : `A Sebastián ${clp(r.sebastian.total)} si todo lo sin dato fuera suyo (capital ${clp(r.sebastian.capital)} + mitad ${clp(r.sebastian.mitad)}${reemb})`;
  return `En ${mes} entraron ${clp(r.entro)}. ${seba} · a Tatiana ${clp(r.tatiana.total)}`;
}
