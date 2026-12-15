/** Impuestos: words for the IVA months and the SII giros. The figures come from `GET /iva`; only dates and labels are made here. */
import type { IvaMonth } from "../financeApi";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** «2026-10» → «octubre 2026». */
export const periodText = (p: string) => `${MONTHS[Number(p.slice(5, 7)) - 1] ?? p.slice(5)} ${p.slice(0, 4)}`;

const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** «hace 116 días» / «en 5 días» / «hoy», for a due date seen from `today`. */
export function dueText(dueOn: string, today: string): string {
  const d = daysBetween(dueOn, today);
  return d === 0 ? "vence hoy" : d > 0 ? `vencido hace ${d} día${d === 1 ? "" : "s"}` : `vence en ${-d} día${d === -1 ? "" : "s"}`;
}

/** The result of a month: what is paid, what is left in favour, or nothing known. */
export function resultOf(m: IvaMonth): { text: string; tone: "warn" | "good" | "none" } {
  if (m.to_pay > 0) return { text: m.status === "pagado" ? "Pagado" : "Pagas", tone: "warn" };
  if (m.leftover_credit > 0) return { text: "A favor", tone: "good" };
  return { text: "Sin saldo", tone: "none" };
}

export const hasMovement = (m: IvaMonth) => m.vat_debit !== 0 || m.vat_credit !== 0 || m.carried_credit !== 0 || m.recorded !== null;
