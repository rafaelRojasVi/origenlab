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
  paid_by: "empresa" | "sebastian" | "tatiana" | null;
  version: number;
  source: string;
  refs: { supplier_order_id: string | null; purchase_document_ids: string[]; expense_id: string | null; tax_giro_id: string | null; transfer_id: string | null };
  allocated_clp: number;
  pending_clp: number;
  documents: FinDocument[];
}
export interface GastosData { period: string | null; rows: GastoRow[]; totals: Record<string, Record<string, number>> }

export const fetchGastos = (period?: string) => fetchJsonGet<GastosData>(operatorApiUrl("/v2/workspace/finance/gastos", period ? { period } : undefined));
