/** The two Facturas reads, kept out of the page components so other tabs can warm them without loading the pages. */
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import type { Cesion } from "./factoringCalc";
import type { ComprasData } from "./facturasCalc";
import type { FinDocument } from "./plataApi";

export interface VentaInvoice {
  id: string; doc_type: number; folio: number; date: string | null; client: string;
  case: { id: string; title: string; org_name: string | null } | null;
  version: number;
  neto: number | null; exento: number | null; iva: number | null; total: number; cobrado: number; por_cobrar: number;
  pagada_sin_comprobante?: boolean; anulada_por?: { id: string; folio: number } | null; anula?: { id: string; folio: number } | null; alertas?: string[];
  payments: Array<{ id: string; paid_on: string; amount_clp: number; posible_liquidacion?: boolean }>;
  cedido_sin_liquidar?: number;
  cesion?: Cesion | null;
  documents: FinDocument[];
  attach_to: { subject_kind: "invoice"; subject_id: string };
}
export interface VentaInvoices { period: string | null; rows: VentaInvoice[]; totals: Record<string, number> & { cedido_sin_liquidar?: { count: number; total: number } } }
export const fetchVentaInvoices = () => fetchJsonGet<VentaInvoices>(operatorApiUrl("/v2/workspace/finance/facturas-venta"));
export const fetchCompras = () => fetchJsonGet<ComprasData>(operatorApiUrl("/v2/workspace/finance/compras"));
