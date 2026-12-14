/** Partial payments: what a row still needs and the check that a transfer split over rows adds up. */
import { PAID_WORDS, type GastoRow } from "./gastosApi";
import { docSubject, shortName } from "./gastosCalc";
import { clp } from "./plataCalc";

export const hasPayments = (r: GastoRow): boolean => (r.payments ?? []).length > 0;

const WHO: Record<string, string> = PAID_WORDS;
/** «Tatiana y Sebastián»: who paid, read from the row's payments (biggest first). The payments list is where it is edited. */
export function paidByDerived(r: GastoRow): string {
  if (r.paid_by === "ambos") return PAID_WORDS.ambos;
  const by = new Map<string, number>();
  for (const p of r.payments ?? []) by.set(p.paid_by ?? "falta dato", (by.get(p.paid_by ?? "falta dato") ?? 0) + p.amount_clp);
  const names = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => WHO[k] ?? k);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names[0] ?? "falta dato";
}

export const remaining = (r: GastoRow): number => Math.max(0, r.total - (r.pagado_clp ?? 0));

/** A payment goes to an order, a manual expense or an SII purchase document with a total: never a credit note, a giro or a customs value. */
export function payable(r: GastoRow): boolean {
  const s = docSubject(r);
  return !!s && s.kind !== "tax_giro" && s.kind !== "invoice" && r.estado !== "aduana" && !r.nota_credito && r.total > 0;
}

export function checkPayment(amount: number, lines: Array<{ row: GastoRow; amount: number }>): { sum: number; left: number; error: string | null } {
  const sum = lines.reduce((a, l) => a + l.amount, 0);
  const left = amount - sum;
  const over = lines.find((l) => l.amount > remaining(l.row));
  if (over) return { sum, left, error: `Una fila pasa de lo que falta: ${shortName(over.row)} (${clp(remaining(over.row))}).` };
  if (left > 0) return { sum, left, error: `Faltan ${clp(left)} por repartir entre las filas.` };
  if (left < 0) return { sum, left, error: `Te pasaste por ${clp(-left)}: las filas suman más que el pago.` };
  return { sum, left, error: null };
}

/** «pagado $X de $Y · falta $Z» for a row paid in part; null otherwise. */
export const partlyPaidText = (r: GastoRow): string | null => (r.pagado_en_parte ? `pagado ${clp(r.pagado_clp ?? 0)} de ${clp(r.total)} · falta ${clp(remaining(r))}` : null);
