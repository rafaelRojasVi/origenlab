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

/** The headline of the cash panel, from the 30/60/90 cells: when the money is short, when it turns, else how much is left. */
export function cashHeadline(cells: Cell[], money: (n: number) => string): string {
  const [c30, c60, c90] = cells;
  if (c30.saldo < 0) {
    const turn = [c60, c90].find((c) => c.saldo >= 0);
    return `En 30 días faltan ≈ ${money(c30.saldo).replace("−", "")}.${turn ? ` A los ${turn.days} días se da vuelta a ${money(turn.saldo)}.` : " Y sigue faltando a los 90 días."}`;
  }
  const worse = [c60, c90].find((c) => c.saldo < 0);
  return worse
    ? `En 30 días sobran ≈ ${money(c30.saldo)}. A los ${worse.days} días faltan ≈ ${money(worse.saldo).replace("−", "")}.`
    : `En 30 días sobran ≈ ${money(c30.saldo)}. A los 90 días, ≈ ${money(c90.saldo)}.`;
}
