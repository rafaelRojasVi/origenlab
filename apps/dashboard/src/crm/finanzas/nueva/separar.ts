/** Splitting an entrega into lines («Separar»): which purchase a line points to, the picker's search, a new line's default amount. */
import type { GastoRow } from "./gastosApi";
import type { AllocationLine } from "./plataApi";

export type TargetField = "supplier_order_id" | "expense_id" | "purchase_document_id" | "opportunity_id" | "is_retiro";
export interface Target { field: TargetField; id: string }
export interface DraftLine { key: string; amount_clp: number; label: string; target: Target; note?: string }

export function targetOf(r: GastoRow): Target | null {
  if (r.refs.supplier_order_id) return { field: "supplier_order_id", id: r.refs.supplier_order_id };
  if (r.refs.expense_id) return { field: "expense_id", id: r.refs.expense_id };
  if (r.refs.purchase_document_ids[0]) return { field: "purchase_document_id", id: r.refs.purchase_document_ids[0] };
  return null;
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function searchRows(rows: GastoRow[], query: string): GastoRow[] {
  const q = plain(query.trim());
  if (!q) return rows;
  const digits = q.replace(/\D/g, "");
  return rows.filter((r) => {
    const text = plain([r.supplier, r.description, r.case?.title].filter(Boolean).join(" "));
    return text.includes(q) || (digits.length >= 3 && String(r.total).includes(digits));
  });
}

/** A new line takes what the purchase still needs (or its whole total when nothing is allocated), never more than is left. */
export function defaultAmount(left: number, r: GastoRow): number {
  const need = r.pending_clp > 0 ? r.pending_clp : r.total;
  return Math.max(0, Math.min(left, need));
}

export function toLine(d: DraftLine): AllocationLine {
  const out: AllocationLine = { amount_clp: d.amount_clp };
  if (d.target.field === "is_retiro") out.is_retiro = true;
  else out[d.target.field] = d.target.id;
  if (d.note) out.note = d.note;
  return out;
}
