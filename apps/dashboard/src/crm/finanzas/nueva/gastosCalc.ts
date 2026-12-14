/** Pure rules of Gastos: the short name of a row, who it is for, the «pagado con» sums, the chips and the search. */
import type { DocSubject } from "./docsApi";
import type { GastoRow } from "./gastosApi";
import { searchRows } from "./separar";

/** The categories the API accepts for a manual expense (`upsert-expense`), as the owner reads them. */
export const CATEGORY_LABEL: Record<string, string> = { arriendo: "Arriendo", servidores: "Servidores", contador: "Contador", telefono: "Teléfono", software: "Software", viajes: "Viajes", sueldos: "Sueldos", honorarios: "Honorarios", otros: "Otros" };

const LEGAL = /\s+(Limitada|Ltda\.?|S\.A\.?|SpA|SA)\b\.?/gi;
const CLASS: Record<string, string> = { mercaderia: "factura", nota_credito: "nota de crédito", flete: "flete", importacion: "importación" };

/** «Importadora Demoquim Limitada» → «Demoquim»; «OHAUS — pedido 002-26» → «OHAUS»; ALL CAPS → Title Case. */
export function shortSupplier(name: string): string {
  const base = name.split(" — ")[0].replace(LEGAL, "").replace(/^Importadora\s+/i, "").trim();
  return base === base.toUpperCase() && base.length > 5 ? base.toLowerCase().replace(/(?<![\p{L}\d])\p{L}/gu, (c) => c.toUpperCase()) : base;
}

/** What document the row is: «factura 383292», «pedido 002-26», «flete 13538668». The long note stays in the row detail. */
function docName(r: GastoRow): string {
  const d = r.description ?? "";
  const sii = d.match(/^(\w+) folio (\d+)$/);
  if (sii) return `${CLASS[sii[1]] ?? sii[1]} ${sii[2]}`;
  const giro = d.match(/^Giro (F\d+)/);
  if (giro) return `giro ${giro[1]}`;
  const emp = d.match(/folio (\d+)(?: · tipo (\d+))?$/);
  if (emp) return `${emp[2] === "34" ? "factura exenta" : "factura"} ${emp[1]}`;
  const ped = (r.supplier ?? "").match(/ — (pedido [\w.-]+)$/i)?.[1] ?? d.match(/^(Pedido [\d.-]+)/)?.[1];
  if (ped) return ped.toLowerCase();
  const parte = d.match(/^Parte (\S+)/);
  if (r.source.startsWith("pedido")) return parte ? `pedido, parte ${parte[1]}` : "pedido";
  const raw = r.source === "manual" ? CATEGORY_LABEL[d] ?? d : d;
  return raw.length > 40 ? `${raw.slice(0, 39)}…` : raw;
}

export function shortName(r: GastoRow): string {
  const what = docName(r);
  if (!r.supplier || r.source === "tgr") return what || "Gasto";
  return `${shortSupplier(r.supplier)} · ${what}`;
}

/**
 * The client of a case. The API gives only the case title («Cliente — cotización», «Cotización 01112-26 — Cliente»,
 * «Solicitud de cotización — asunto»); the organization name wins when the caller knows it. null = no client in the title.
 */
export function caseLabel(title: string, orgName?: string | null): string | null {
  if (orgName) return orgName;
  const parts = title.split(" — ");
  if (parts.length < 2) return null;
  const [a, b] = [parts[0], parts.slice(1).join(" — ")];
  if (/^(cotizaci[oó]n|solicitud de cotizaci[oó]n)/i.test(a)) return /^solicitud/i.test(a) ? null : b;
  return /^cotizaci[oó]n$/i.test(b.trim()) ? a : null;
}

export interface PaidBySums { sebastian: number; tatiana: number; falta: number; total: number }
export function paidBySums(rows: GastoRow[]): PaidBySums {
  const s: PaidBySums = { sebastian: 0, tatiana: 0, falta: 0, total: 0 };
  for (const r of rows) {
    s.total += r.total;
    if (r.paid_by) s[r.paid_by] += r.total; else s.falta += r.total;
  }
  return s;
}

export type Chip = "todos" | "caso" | "empresa" | "impuesto" | "retiro" | "sinpago" | "sinarchivo";
export function filterGastos(rows: GastoRow[], chip: Chip, q: string): GastoRow[] {
  const byChip = rows.filter((r) => (chip === "todos" ? true : chip === "sinpago" ? r.paid_on === null : chip === "sinarchivo" ? r.documents.length === 0 && docSubject(r) !== null : r.kind === chip));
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
