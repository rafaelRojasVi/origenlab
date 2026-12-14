/** Pure rules of Mi plata: money text, «queda por separar», the instant (optimistic) shape of a row after a button. */
import type { Person, Transfer } from "./plataApi";
export type { Transfer } from "./plataApi";

export function clp(n: number): string {
  const body = Math.abs(Math.round(n)).toLocaleString("es-CL");
  return `${n < 0 ? "−" : ""}$\u00a0${body}`;
}

export const lineSum = (lines: Array<{ amount_clp: number }>): number => lines.reduce((s, l) => s + l.amount_clp, 0);
/** What of a transfer is still not split into lines; negative means the lines pass the amount. */
export const queda = (amount: number, lines: Array<{ amount_clp: number }>): number => amount - lineSum(lines);

export const confirmedPatch = (t: Transfer, by: Person, at: string): Transfer => ({ ...t, status: "confirmada", confirmed: { at, by }, version: t.version + 1 });
export const removedPatch = (t: Transfer, by: Person, reason: string, at: string): Transfer => ({ ...t, status: "quitada", removed: { at, by, reason }, version: t.version + 1 });
export const restoredPatch = (t: Transfer): Transfer => ({ ...t, status: t.confirmed ? "confirmada" : "por_confirmar", removed: null, version: t.version + 1 });

const WHO = { sebastian: "Sebastián", tatiana: "Tatiana", empresa: "la empresa" } as const;
export const partnerName = (p: keyof typeof WHO): string => WHO[p];

export function transferTitle(t: Pick<Transfer, "kind" | "partner">): string {
  switch (t.kind) {
    case "entrega": return `Entrega de ${WHO[t.partner]}`;
    case "te_volvio": return `Pago a ${WHO[t.partner]}`;
    case "retiro": return `Retiro de ${WHO[t.partner]}`;
    default: return `Aporte de ${WHO[t.partner]}`;
  }
}

export const STATUS_TEXT = { por_confirmar: "Por confirmar", confirmada: "Confirmada", quitada: "Quitada" } as const;

// ── the page after a button, before the server answers (the next read replaces it) ──
import type { MiPlata, Partner } from "./plataApi";
export type { MiPlata } from "./plataApi";

const inTiles = (t: Transfer) => t.status !== "quitada";
/** What a transfer adds to (sign 1) or takes from (sign -1) the tiles and the «por confirmar» counts. */
function shift(p: MiPlata, t: Transfer, sign: 1 | -1, withFigures = true): MiPlata {
  const f = { ...p.figures };
  const pc = { entregas: { ...p.por_confirmar.entregas }, pagos: { ...p.por_confirmar.pagos } };
  if (!withFigures) { /* only the «por confirmar» counts move */ } else if (t.kind === "entrega") {
    f.entregado += sign * t.amount_clp;
    f.separado += sign * (t.amount_clp - t.por_separar_clp);
    f.por_separar += sign * t.por_separar_clp;
  } else if (t.kind === "te_volvio") f.te_volvio += sign * t.amount_clp;
  if (t.status === "por_confirmar" && (t.kind === "entrega" || t.kind === "te_volvio")) {
    const side = t.kind === "entrega" ? pc.entregas : pc.pagos;
    side.count += sign;
    side.clp += sign * t.amount_clp;
  }
  return { ...p, figures: f, por_confirmar: pc };
}
const swap = (p: MiPlata, id: string, next: (t: Transfer) => Transfer): MiPlata => ({ ...p, transfers: p.transfers.map((t) => (t.id === id ? next(t) : t)) });
const find = (p: MiPlata, id: string) => p.transfers.find((t) => t.id === id);

export function confirmPage(p: MiPlata, id: string, by: Person, at: string): MiPlata {
  const t = find(p, id);
  if (!t) return p;
  return swap(shift(p, t, -1, false), id, (x) => confirmedPatch(x, by, at));
}
export function removePage(p: MiPlata, id: string, by: Person, reason: string, at: string): MiPlata {
  const t = find(p, id);
  if (!t || !inTiles(t)) return p;
  return swap(shift(p, t, -1), id, (x) => removedPatch(x, by, reason, at));
}
export function restorePage(p: MiPlata, id: string): MiPlata {
  const t = find(p, id);
  if (!t || inTiles(t)) return p;
  const back = restoredPatch(t);
  return swap(shift(p, back, 1), id, () => back);
}

const KIND = (partner: Partner, direction: "in" | "out"): Transfer["kind"] =>
  partner === "tatiana" ? (direction === "in" ? "aporte" : "retiro") : direction === "in" ? "entrega" : "te_volvio";

export function newTransfer(p: MiPlata, a: { id: string; partner: Partner; direction: "in" | "out"; date: string; amount_clp: number; paid_to: "empresa" | "proveedor"; notes: string | null }, by: Person, _at: string): MiPlata {
  const kind = KIND(a.partner, a.direction);
  const direct = kind === "entrega" && a.paid_to === "proveedor";
  const t: Transfer = {
    id: a.id, kind, partner: a.partner, direction: a.direction, date: a.date, amount_clp: a.amount_clp, paid_to: a.paid_to, notes: a.notes,
    version: 1, registered_by: by, confirmed: null, status: "por_confirmar", removed: null, allocated_clp: 0,
    por_separar_clp: direct ? 0 : a.amount_clp, allocations: [], documents: [],
  };
  return { ...shift(p, t, 1), transfers: [t, ...p.transfers] };
}

export interface DraftAllocation { amount_clp: number; label: string; kind: string; id: string }
/** A new split replaces the old one: the difference moves between «sin asignar» and «ya en gastos». */
export function allocatedPatch(p: MiPlata, id: string, lines: DraftAllocation[]): MiPlata {
  const t = find(p, id);
  if (!t) return p;
  const total = lineSum(lines);
  const delta = total - t.allocated_clp;
  return {
    ...swap(p, id, (x) => ({
      ...x, allocated_clp: total, por_separar_clp: x.por_separar_clp - delta, version: x.version + 1,
      allocations: lines.map((l, i) => ({ id: `${id}-${i}`, amount_clp: l.amount_clp, note: null, target: { kind: l.kind, id: l.id, label: l.label } })),
    })),
    figures: { ...p.figures, separado: p.figures.separado + delta, por_separar: p.figures.por_separar - delta },
  };
}

import type { GastoRow } from "./gastosApi";
/** The quote numbers of a case title («Cotización 01112-26, 01118-26 — …», «… — cotización 01247-26»); empty when it has none. */
export function quoteRef(title: string): string {
  const m = /\d{4,6}[A-Z]?-\d{2}(?:,\s*\d{4,6}[A-Z]?-\d{2})*/.exec(title);
  return m ? m[0] : "";
}

/** What was bought for each case (total con IVA), from the Gastos rows of kind «caso». */
export function purchasesByCase(rows: GastoRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) if (r.kind === "caso" && r.case) out[r.case.id] = (out[r.case.id] ?? 0) + r.total;
  return out;
}

/**
 * «Entregado» is what Sebastián put in AND somebody confirmed. The API's `figures.entregado` still counts the entregas «por confirmar»
 * (they show once, under the figure), so the screen reads the confirmed rows. Delete this when the API sends confirmed only.
 */
export function confirmedEntregado(p: MiPlata): { entregado: number; porAsignar: number } {
  const entregado = p.transfers.filter((t) => t.direction === "in" && t.status === "confirmada").reduce((a, t) => a + t.amount_clp, 0);
  return { entregado, porAsignar: Math.max(0, entregado - p.figures.separado) };
}
