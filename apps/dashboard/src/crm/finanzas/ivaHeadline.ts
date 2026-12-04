/** «IVA del mes»: the answer-first line for the current month, and what is still owed from earlier ones. */
import type { IvaMonth } from "./financeApi";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export const monthName = (period: string) => MONTHS[Number(period.slice(5, 7)) - 1] ?? period;

/** «20 de enero» for a YYYY-MM-DD day. */
export function dueLabel(due: string): string {
  return `${Number(due.slice(8, 10))} de ${MONTHS[Number(due.slice(5, 7)) - 1]}`;
}

export interface IvaHeadline {
  /** «Este mes: pagar $X al SII antes del 20 de enero» or «Quedan $Y de IVA a favor». */
  current: string;
  /** Earlier months still unpaid with something to pay, oldest first. */
  pending: Array<{ period: string; text: string; overdue: boolean }>;
}

export function ivaHeadline(months: IvaMonth[], today: string, clp: (n: number) => string): IvaHeadline {
  const now = months.find((m) => m.period === today.slice(0, 7)) ?? months[months.length - 1];
  const current = !now
    ? "Aún no hay IVA este año."
    : now.to_pay > 0
      ? `Este mes: pagar ${clp(now.to_pay)} al SII antes del ${dueLabel(now.due_on)}.`
      : `Quedan ${clp(now.leftover_credit)} de IVA a favor.`;
  const pending = months
    .filter((m) => m !== now && m.to_pay > 0 && (m.status === "por_pagar" || m.status === "vencido"))
    .map((m) => ({
      period: m.period,
      overdue: m.status === "vencido",
      text: `IVA de ${monthName(m.period)}: ${clp(m.to_pay)}, ${m.status === "vencido" ? "venció" : "vence"} el ${dueLabel(m.due_on)}.`,
    }));
  return { current, pending };
}
