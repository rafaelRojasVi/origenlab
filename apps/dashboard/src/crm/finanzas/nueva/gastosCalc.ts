/** Pure rules of Gastos: the short name of a row, who it is for, the «pagado con» sums, the chips and the search. */
import type { DocSubject } from "./docsApi";
import type { GastoRow } from "./gastosApi";
import { searchRows } from "./separar";

/** The categories the API accepts for a manual expense (`upsert-expense`), as the owner reads them. */
export const CATEGORY_LABEL: Record<string, string> = { arriendo: "Arriendo", servidores: "Servidores", contador: "Contador", telefono: "Teléfono", software: "Software", viajes: "Viajes", sueldos: "Sueldos", honorarios: "Honorarios", otros: "Otros" };

const LEGAL = /\s+(Limitada|Ltda\.?|S\.A\.?|SpA|SA)\b\.?/gi;

export function shortName(r: GastoRow): string {
  const raw = r.description ?? "";
  const desc = (r.source === "manual" ? CATEGORY_LABEL[raw] ?? raw : raw).split(/[:(.]\s|:|\s\(/)[0].trim();
  const what = desc.length > 44 ? `${desc.slice(0, 43)}…` : desc;
  if (!r.supplier) return what || "Gasto";
  // A pedido or an expense gets the supplier without its legal tail; an SII document keeps the name as printed.
  const supplier = r.source === "sii" ? r.supplier : r.supplier.replace(LEGAL, "").trim();
  return what ? `${supplier} · ${what}` : supplier;
}

/** The client of a case title («Cotización 01112-26 — Cliente», «cliente.cl — cotización 01247-26»). */
export function caseLabel(title: string): string {
  const parts = title.split(" — ");
  if (parts.length < 2) return title;
  return /^cotizaci[oó]n/i.test(parts[0]) ? parts.slice(1).join(" — ") : parts[0];
}

export interface PaidBySums { sebastian: number; empresa: number; tatiana: number; falta: number; total: number }
export function paidBySums(rows: GastoRow[]): PaidBySums {
  const s: PaidBySums = { sebastian: 0, empresa: 0, tatiana: 0, falta: 0, total: 0 };
  for (const r of rows) {
    s.total += r.total;
    if (r.paid_by) s[r.paid_by] += r.total; else s.falta += r.total;
  }
  return s;
}

export type Chip = "todos" | "caso" | "empresa" | "impuesto" | "retiro" | "sinpago";
export function filterGastos(rows: GastoRow[], chip: Chip, q: string): GastoRow[] {
  const byChip = rows.filter((r) => (chip === "todos" ? true : chip === "sinpago" ? r.paid_on === null : r.kind === chip));
  return searchRows(byChip, q);
}

export function docSubject(r: GastoRow): { kind: DocSubject; id: string } | null {
  if (r.refs.supplier_order_id) return { kind: "supplier_order", id: r.refs.supplier_order_id };
  if (r.refs.expense_id) return { kind: "expense", id: r.refs.expense_id };
  if (r.refs.purchase_document_ids[0]) return { kind: "purchase_document", id: r.refs.purchase_document_ids[0] };
  if (r.refs.tax_giro_id) return { kind: "tax_giro", id: r.refs.tax_giro_id };
  return null;
}

const SOURCE: Record<string, string> = { pedido: "Pedido al proveedor", "pedido+sii": "Pedido y su factura del SII", sii: "Factura del SII", manual: "Anotado a mano", tgr: "Giro de la Tesorería", transferencia: "Transferencia" };
export const sourceText = (s: string): string => SOURCE[s] ?? s;
