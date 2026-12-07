/** Plain formatting for «Hoy»: Chilean pesos, millions, short Spanish dates and the urgency lines. No React, no clock. */
import { formatMoney } from "../money";

export const clp = (n: number): string => (n < 0 ? `−${clp(-n)}` : (formatMoney(String(Math.round(n)), "CLP") ?? "-"));
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** «−$3,17 M» / «+$3,28 M» (signed = always show the sign). */
export function millions(n: number, signed = false): string {
  const text = (Math.abs(n) / 1_000_000).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? "−" : signed ? "+" : ""}$${text}\u00a0M`;
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return [y, m, d];
}

/** «5 ene» (the year only when it is not `year`). */
export function shortDate(iso: string, year?: number): string {
  const [y, m, d] = parts(iso);
  return `${d} ${MONTHS[m - 1]}${year !== undefined && y !== year ? ` ${y}` : ""}`;
}

/** «domingo 6 de diciembre». */
export function longDate(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} de ${MONTHS_LONG[m - 1]}`;
}

/** «hoy 23:38» for today's read, else «6 dic 23:38» (Santiago time). */
export function readLabel(iso: string | null, today: string): string {
  if (!iso) return "sin lectura";
  const at = new Date(iso);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(at);
  const time = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
  return `${day === today ? "hoy" : shortDate(day)} ${time}`;
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The urgency chip of a dated item: overdue (bad), due today or tomorrow (warn), later (neutral). */
export function dueChip(overdueDays: number, dueOn: string, today: string, noun: "Vencido" | "Vencida" | "Sin pagar"): { tone: "bad" | "warn" | "info"; text: string } {
  if (overdueDays > 0) return { tone: "bad", text: noun === "Sin pagar" ? `Sin pagar hace ${plural(overdueDays, "día", "días")}` : `${noun} hace ${plural(overdueDays, "día", "días")}` };
  const [y, m, d] = parts(today);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  if (dueOn === today) return { tone: "warn", text: "Vence hoy" };
  if (dueOn === tomorrow) return { tone: "warn", text: `Vence mañana, ${shortDate(dueOn)}` };
  return { tone: "info", text: `Vence el ${shortDate(dueOn)}` };
}

/** The Santiago day of a date-time, `YYYY-MM-DD`: the default and the upper bound of a payment date. */
export function santiagoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(now);
}
