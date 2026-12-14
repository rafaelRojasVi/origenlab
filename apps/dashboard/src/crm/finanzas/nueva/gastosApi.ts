/** The «Gastos» read: every outflow once. Mi plata uses it as the list of purchases an entrega can be split into. */
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import type { FinDocument } from "./plataApi";

export interface GastoRow {
  id: string;
  kind: "caso" | "empresa" | "impuesto" | "retiro";
  date: string | null;
  supplier: string | null;
  description: string | null;
  currency: string;
  neto: number | null; exento: number | null; iva: number | null; total: number;
  amount_kind: string;
  case: { id: string; title: string } | null;
  paid_by: PaidBy | null;
  paid_on: string | null;
  version: number;
  source: string;
  refs: { supplier_order_id: string | null; purchase_document_ids: string[]; expense_id: string | null; tax_giro_id: string | null; transfer_id: string | null };
  allocated_clp: number;
  pending_clp: number;
  documents: FinDocument[];
  links?: Array<{ id: string; kind: string; supplier_order_id: string; purchase_document_id: string; version?: number }>;
  match?: "enlace" | "supuesto" | null;
}
export interface GastoReview { order_id: string; purchase_document_id: string; supplier: string; order_total: number; document_total: number; folio: number | string | null }
export interface GastosData { period: string | null; rows: GastoRow[]; reviews?: GastoReview[]; totals: Record<string, Record<string, number>> }

/**
 * «Pagó con» is only Sebastián or Tatiana. The API still answers `empresa` (a database default nobody chose) until it is removed:
 * this is the ONE place it becomes «falta dato» (null). Delete the map when the API sends null.
 */
const chosen = (v: unknown): PaidBy | null => (v === "sebastian" || v === "tatiana" ? v : null);
export const fetchGastos = (period?: string) =>
  fetchJsonGet<GastosData>(operatorApiUrl("/v2/workspace/finance/gastos", period ? { period } : undefined)).then((d) => ({ ...d, rows: d.rows.map((r) => ({ ...r, paid_by: chosen(r.paid_by) })) }));

import { newCaseCommandKey } from "../../caseCommands";
import { post } from "../financeApi";

export type PaidBy = "sebastian" | "tatiana";

/** «Pagó con»: who paid a supplier order or a manual expense. Creates and moves no transfer. */
export const setPaidBy = (kind: "supplier_order" | "expense", id: string, version: number, paidBy: PaidBy, key = newCaseCommandKey()) =>
  post("/v2/commands/set-paid-by", { subject_kind: kind, subject_id: id, expected_version: version, paid_by: paidBy, note: "Cambiado desde Gastos." }, key);

/** «Es la misma compra» (factura) / «Son compras distintas» (distinta): one explicit link decides the sale's cost. */
export const linkOrderDocument = (orderId: string, docId: string, kind: "factura" | "aduana" | "distinta", key = newCaseCommandKey()) =>
  post("/v2/commands/link-order-document", { supplier_order_id: orderId, purchase_document_id: docId, kind, note: kind === "distinta" ? "Son compras distintas." : "Es la misma compra." }, key);
