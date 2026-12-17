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

/** One row per supplier order placed on one day: the API sends a row per sale the order covers (five rows for one payment). */
export function mergeOrders(movements: CalendarMovement[]): CalendarMovement[] {
  const out: CalendarMovement[] = [];
  const orders = new Map<string, CalendarMovement>();
  for (const m of movements) {
    const key = `${m.date}|${m.label}`;
    const first = m.kind === "pedido_proveedor" ? orders.get(key) : undefined;
    if (!first) {
      const row = { ...m };
      if (m.kind === "pedido_proveedor") orders.set(key, row);
      out.push(row);
      continue;
    }
    first.amount_clp += m.amount_clp;
    first.case_id = null; // several sales: no single case to open
    first.estimated ||= m.estimated;
    first.estimado ||= m.estimado;
    first.original = first.original && m.original && first.original.currency === m.original.currency
      ? { amount: first.original.amount + m.original.amount, currency: m.original.currency } : undefined;
  }
  return out;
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
  today?: string,
): string {
  if (c.amount <= 0 || !c.needed_by) return "Sebastián no necesita poner capital en estos meses: lo que entra cubre lo que sale.";
  const back = c.recovers_on ? `le vuelve hacia el ${dayLabel(c.recovers_on)}` : "no le vuelve en estos 4 meses";
  const when = today && c.needed_by <= today ? "ya, desde el" : "antes del";
  return `Sebastián necesita poner ~${money(c.amount)} ${when} ${dayLabel(c.needed_by)}, si todo lo sin dato fuera suyo; ${back}.`;
}

/** «diciembre 2026». */
export function monthLabel(ym: string): string {
  return new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
}

// ── month view ────────────────────────────────────────────────────────────────

export interface GridDay {
  date: string;
  inMonth: boolean;
  today: boolean;
  items: CalendarMovement[];
  /** What comes in and what goes out that day (IVA counts as going out). */
  entra: number;
  sale: number;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Weeks (Monday first) that cover the month `ym` («2026-12»), each day with its movements and totals. */
export function monthGrid(movements: CalendarMovement[], ym: string, today: string): GridDay[][] {
  const byDay = new Map<string, CalendarMovement[]>();
  for (const m of movements) byDay.set(m.date, [...(byDay.get(m.date) ?? []), m]);
  const first = Date.parse(`${weekStart(`${ym}-01`)}T00:00:00Z`);
  const [y, mo] = ym.split("-").map(Number) as [number, number];
  const end = Date.UTC(y, mo, 0); // last day of the month
  const weeks: GridDay[][] = [];
  for (let start = first; start <= end; start += 7 * DAY_MS) {
    weeks.push(Array.from({ length: 7 }, (_, i) => {
      const date = iso(start + i * DAY_MS);
      const items = byDay.get(date) ?? [];
      const sum = (dir: CalendarMovement["direction"]) => items.filter((m) => m.direction === dir).reduce((a, m) => a + m.amount_clp, 0);
      return { date, inMonth: date.startsWith(ym), today: date === today, items, entra: sum("entra"), sale: sum("sale") };
    }));
  }
  return weeks;
}

/** The month's strip: what comes in, what goes out to suppliers, the IVA, and the balance of the three. */
export function monthSummary(movements: CalendarMovement[], ym: string): { entra: number; sale: number; iva: number; saldo: number } {
  let entra = 0, sale = 0, iva = 0;
  for (const m of movements) {
    if (!m.date.startsWith(ym)) continue;
    if (m.direction === "entra") entra += m.amount_clp;
    else if (m.kind === "iva") iva += m.amount_clp;
    else sale += m.amount_clp;
  }
  return { entra, sale, iva, saldo: entra - sale - iva };
}

/**
 * The header of month `ym`. The current month is the server's «Pronóstico» row, where what is overdue counts on today, so
 * header and forecast show the same figures (`includesOverdue` says so); any other month is summed from its own movements.
 */
export function headerFor(
  movements: CalendarMovement[], ym: string, today: string, months: { month: string; entra: number; sale_proveedores: number; iva: number; saldo: number }[] | undefined,
): { entra: number; sale: number; iva: number; saldo: number; includesOverdue: boolean } {
  const row = ym === today.slice(0, 7) ? months?.find((m) => m.month === ym) : undefined;
  if (!row) return { ...monthSummary(movements, ym), includesOverdue: false };
  return { entra: row.entra, sale: row.sale_proveedores, iva: row.iva, saldo: row.saldo, includesOverdue: movements.some((m) => m.overdue) };
}

/** «2026-12» moved by `delta` months. */
export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

export type ChipTone = "entra" | "sale" | "iva";
export const chipTone = (m: CalendarMovement): ChipTone => (m.kind === "iva" ? "iva" : m.direction === "entra" ? "entra" : "sale");

/** Who acts on a movement: the client pays, Seba transfers, Tati pays the IVA (or issues the factura first). */
export function chipActor(m: CalendarMovement): string {
  if (m.kind === "iva") return "Tati paga IVA";
  if (m.kind === "en_cuenta") return "Ya cobrado (está en la cuenta)";
  if (m.direction === "sale") return "Seba transfiere";
  if (m.estimated && (m.kind === "factura" || m.kind === "saldo")) return "Tati emite, cliente paga";
  return m.kind === "anticipo" ? "Cliente paga anticipo" : m.kind === "saldo" ? "Cliente paga saldo" : "Cliente paga";
}

/** «$1,2 M», «$350 mil», «$900». */
export function clpShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `$${(a / 1_000_000).toFixed(1).replace(".", ",")} M`;
  if (a >= 1000) return `$${Math.round(a / 1000)} mil`;
  return `$${a}`;
}
