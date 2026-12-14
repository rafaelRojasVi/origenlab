/**
 * «Falta dato», row by row but fast: the same «Pagó con» / «Pagado el» on many rows, one command per row.
 * A row that fails is listed with the reason and left for another try; the rest are done. The batch can be undone.
 */
import type { PaidBy, PaidSubject } from "./gastosApi";

export interface BulkRow { id: string; kind: PaidSubject; subjectId: string; version: number; paid_by: PaidBy | null; paid_on: string | null }
export interface BulkChange { paid_by?: PaidBy; paid_on?: string }
export interface BulkApi {
  setPaidBy: (kind: PaidSubject, id: string, version: number, p: PaidBy | null) => Promise<unknown>;
  setPaidOn: (kind: PaidSubject, id: string, version: number, day: string | null) => Promise<unknown>;
}
export interface BulkResult {
  /** Rows that changed completely. */
  done: BulkRow[];
  /** What was really saved on each row (a row can be half done), for the undo. */
  applied: Array<{ row: BulkRow; by: boolean; on: boolean }>;
  failed: Array<{ row: BulkRow; reason: string }>;
}

export async function applyBulk(rows: BulkRow[], change: BulkChange, api: BulkApi, reasonOf: (e: unknown) => string, onProgress: (n: number) => void = () => {}): Promise<BulkResult> {
  const out: BulkResult = { done: [], applied: [], failed: [] };
  let n = 0;
  for (const row of rows) {
    let v = row.version, by = false, on = false;
    try {
      if (change.paid_by !== undefined) { await api.setPaidBy(row.kind, row.subjectId, v, change.paid_by); v += 1; by = true; }
      if (change.paid_on !== undefined) { await api.setPaidOn(row.kind, row.subjectId, v, change.paid_on); v += 1; on = true; }
      out.done.push(row); out.applied.push({ row, by, on });
    } catch (e) {
      const partial = by ? " El «pagó con» sí se guardó." : "";
      out.failed.push({ row, reason: reasonOf(e) + partial });
      if (by || on) out.applied.push({ row, by, on });
    }
    onProgress(++n);
  }
  return out;
}

/** Puts back what a batch saved, row by row (the version moved by one per command). */
export async function undoBulk(applied: BulkResult["applied"], api: BulkApi): Promise<number> {
  let failed = 0;
  for (const { row, by, on } of applied) {
    let v = row.version + (by ? 1 : 0) + (on ? 1 : 0); // where the batch left the row
    try {
      if (by) { await api.setPaidBy(row.kind, row.subjectId, v, row.paid_by); v += 1; }
      if (on) await api.setPaidOn(row.kind, row.subjectId, v, row.paid_on);
    } catch { failed += 1; }
  }
  return failed;
}
