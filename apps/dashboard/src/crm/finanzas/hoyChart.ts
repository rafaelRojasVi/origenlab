/** Pure helpers of the «Hoy» charts. */
import { shortDate } from "./hoyFormat";

export interface Pt { day: number; date: string; balance: number; confirmed: number }

export const dayLabel = (iso: string): string => shortDate(iso);

/** Gridlines at a round step (0,5 / 1 / 2 / 5 / 10 M ...) covering [min, max]; always includes 0. */
export function niceTicks(min: number, max: number): { ticks: number[]; lo: number; hi: number } {
  const span = Math.max(max - min, 1_000_000);
  const raw = span / 4;
  const step = [500_000, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8].find((s) => s >= raw) ?? 1e9;
  const lo = Math.floor(min / step) * step;
  const hi = Math.max(Math.ceil(max / step) * step, lo + step);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1; v += step) ticks.push(v);
  return { ticks, lo, hi };
}

/** «$2 M» / «−$0,5 M»: an axis label. */
export const tickLabel = (v: number): string =>
  `${v < 0 ? "\u2212" : ""}$${(Math.abs(v) / 1e6).toLocaleString("es-CL", { maximumFractionDigits: 1 })}\u00a0M`;

type Cell = { days: number; until: string; entra: number; sale: number; saldo: number };
type Low = { amount_clp: number; on: string; day: number; recovers_on: string | null };

/**
 * The headline of the cash panel. The company has no cash of its own: below zero is Sebastián's money put in,
 * so the sentence says how much he has to have put in and by when, and when the balance comes back to zero.
 */
export function cashHeadline(low: Low, end: Cell, today: string, money: (n: number) => string, date: (iso: string) => string): string {
  if (low.amount_clp >= 0) {
    return `Sebastián no tiene que poner plata en los próximos 90 días: el saldo no baja de cero. A los 90 días quedan libres ≈ ${money(end.saldo)}.`;
  }
  const when = low.on === today ? "hoy" : `antes del ${date(low.on)}`;
  const put = `Sebastián tiene que poner ≈ ${money(-low.amount_clp)} ${when}`;
  if (low.recovers_on) return `${put}. Vuelve a cero hacia el ${date(low.recovers_on)}.`;
  return `${put}, y a los 90 días todavía tiene ≈ ${money(-end.saldo)} puestos.`;
}
