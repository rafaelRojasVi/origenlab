/** Facturas de compra: one row per SII document (`GET /compras`). Names, chips and search; the figures come from the API. */
import type { FinDocument } from "./plataApi";
import { shortSupplier } from "./gastosCalc";

export interface Compra {
  id: string;
  doc_type: number;
  folio: number;
  date: string | null;
  supplier: string | null;
  classification: string | null;
  neto: number | null;
  exento: number | null;
  iva: number | null;
  total: number;
  case: { id: string; title: string; org_name: string | null } | null;
  documents: FinDocument[];
}
export interface ComprasData { period: string | null; rows: Compra[]; totals: { neto: number; exento: number; iva: number; total: number; count: number } }

const TYPE: Record<number, string> = { 33: "Factura", 34: "Factura exenta", 46: "Factura de compra", 56: "Nota de débito", 61: "Nota de crédito" };
export const typeText = (t: number) => TYPE[t] ?? `Documento ${t}`;
const CLASS: Record<string, string> = { mercaderia: "Mercadería", flete: "Flete", gasto: "Gasto", importacion: "Importación", personal: "Personal (no es de la empresa)" };
export const classText = (c: string | null) => (c ? CLASS[c] ?? c : "—");

export type FacturaChip = "todas" | "mercaderia" | "flete" | "gasto" | "nc" | "sinarchivo";
export function filterCompras(rows: Compra[], chip: FacturaChip, q: string): Compra[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((r) =>
    (chip === "todas" ? true : chip === "sinarchivo" ? r.documents.length === 0 : chip === "nc" ? r.doc_type === 61 : r.classification === chip && r.doc_type !== 61) &&
    (!needle || `${r.folio} ${r.supplier ?? ""} ${r.case?.title ?? ""}`.toLowerCase().includes(needle)));
}
export const supplierText = (r: Compra) => (r.supplier ? shortSupplier(r.supplier) : "—");
