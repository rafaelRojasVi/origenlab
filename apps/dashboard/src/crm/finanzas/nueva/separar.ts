/** Splitting an entrega into lines («Separar»): which purchase a line points to, the picker's search, a new line's default amount. */
import type { AllocationLine } from "./plataApi";

export type TargetField = "supplier_order_id" | "expense_id" | "purchase_document_id" | "opportunity_id" | "is_retiro";
export interface Target { field: TargetField; id: string }
export interface DraftLine { key: string; amount_clp: number; label: string; target: Target; note?: string }

/** One purchase an entrega can be split into, from `GET finance/separar-candidatos` (an order and its invoice are one entry). */
export interface Candidate {
  target_kind: "supplier_order" | "expense" | "purchase_document";
  target_id: string;
  label: string;
  date: string | null;
  total: number;
  pending_clp: number;
  case: { id: string; title: string; org_name: string | null } | null;
  estado?: string;
}
const FIELD = { supplier_order: "supplier_order_id", expense: "expense_id", purchase_document: "purchase_document_id" } as const;
export const targetOf = (c: Candidate): Target => ({ field: FIELD[c.target_kind], id: c.target_id });

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function searchRows(rows: Candidate[], query: string): Candidate[] {
  const q = plain(query.trim());
  if (!q) return rows;
  const digits = q.replace(/\D/g, "");
  return rows.filter((r) => plain([r.label, r.case?.org_name, r.case?.title].filter(Boolean).join(" ")).includes(q) || (digits.length >= 3 && String(r.pending_clp).includes(digits)));
}

/** A new line takes what the purchase still needs, never more than is left. */
export const defaultAmount = (left: number, c: Candidate): number => Math.max(0, Math.min(left, c.pending_clp));

export function toLine(d: DraftLine): AllocationLine {
  const out: AllocationLine = { amount_clp: d.amount_clp };
  if (d.target.field === "is_retiro") out.is_retiro = true;
  else out[d.target.field] = d.target.id;
  if (d.note) out.note = d.note;
  return out;
}
