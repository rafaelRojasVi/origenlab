/** «Calendario»: group the API's dated movements by week (Monday to Sunday), with a running balance. */
import type { CalendarMovement } from "./financeApi";

export interface CalendarWeek {
  /** Monday of the week, YYYY-MM-DD. */
  start: string;
  entra: number;
  sale: number;
  /** Running balance at the end of the week, starting from what is overdue. */
  saldo: number;
  items: CalendarMovement[];
}

export interface CalendarGroups {
  overdue: CalendarMovement[];
  overdueNet: number;
  weeks: CalendarWeek[];
}

const DAY_MS = 86_400_000;
const net = (m: CalendarMovement) => (m.direction === "entra" ? m.amount_clp : -m.amount_clp);

/** Monday on or before `iso`, computed in UTC so the local timezone never moves the day. */
export function weekStart(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return new Date(t - dow * DAY_MS).toISOString().slice(0, 10);
}

/** Weeks that hold a movement, in order; the overdue ones apart and counted into the opening balance. */
export function groupByWeek(movements: CalendarMovement[]): CalendarGroups {
  const overdue = movements.filter((m) => m.overdue);
  const overdueNet = overdue.reduce((a, m) => a + net(m), 0);
  const byWeek = new Map<string, CalendarMovement[]>();
  for (const m of [...movements].filter((x) => !x.overdue).sort((a, b) => a.date.localeCompare(b.date))) {
    const key = weekStart(m.date);
    byWeek.set(key, [...(byWeek.get(key) ?? []), m]);
  }
  let saldo = overdueNet;
  const weeks = [...byWeek.entries()].map(([start, items]) => {
    const entra = items.filter((m) => m.direction === "entra").reduce((a, m) => a + m.amount_clp, 0);
    const sale = items.filter((m) => m.direction === "sale").reduce((a, m) => a + m.amount_clp, 0);
    saldo += entra - sale;
    return { start, entra, sale, saldo, items };
  });
  return { overdue, overdueNet, weeks };
}

/** «Esta semana», «Próxima semana», else «Semana del 14 dic». */
export function weekLabel(start: string, today: string): string {
  const diff = Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${weekStart(today)}T00:00:00Z`)) / DAY_MS);
  if (diff === 0) return "Esta semana";
  if (diff === 7) return "Próxima semana";
  return `Semana del ${dayLabel(start)}`;
}

/** «14 dic». */
export function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("es-CL", { day: "numeric", month: "short", timeZone: "UTC" }).replace(".", "");
}

/** «Sebastián necesita poner ~$X antes del 10 dic; le vuelve hacia el 15 ene.» `money` formats CLP. */
export function capitalHeadline(
  c: { amount: number; needed_by: string | null; recovers_on: string | null },
  money: (n: number) => string,
): string {
  if (c.amount <= 0 || !c.needed_by) return "Sebastián no necesita poner capital en estos meses: lo que entra cubre lo que sale.";
  const back = c.recovers_on ? `le vuelve hacia el ${dayLabel(c.recovers_on)}` : "no le vuelve en estos 4 meses";
  return `Sebastián necesita poner ~${money(c.amount)} antes del ${dayLabel(c.needed_by)}; ${back}.`;
}

/** «diciembre 2026». */
export function monthLabel(ym: string): string {
  return new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
}
