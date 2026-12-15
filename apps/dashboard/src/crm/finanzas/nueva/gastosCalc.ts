/** Pure rules of Gastos: the short name of a row, who it is for, the «pagado con» sums, the chips and the search. */
import type { DocSubject } from "./docsApi";
import type { Estado, GastoRow } from "./gastosApi";

/** The categories the API accepts for a manual expense (`upsert-expense`), as the owner reads them. */
export const CATEGORY_LABEL: Record<string, string> = { arriendo: "Arriendo", servidores: "Servidores", contador: "Contador", telefono: "Teléfono", software: "Software", viajes: "Viajes", sueldos: "Sueldos", honorarios: "Honorarios", otros: "Otros" };

const LEGAL = /\s+(Limitada|Ltda\.?|S\.A\.?|SpA|SA)\b\.?/gi;
const CLASS: Record<string, string> = { mercaderia: "factura", nota_credito: "nota de crédito", flete: "flete", importacion: "importación" };

/** «Importadora Demoquim Limitada» → «Demoquim»; «OHAUS — pedido 091-26» → «OHAUS»; ALL CAPS → Title Case. */
export function shortSupplier(name: string): string {
  const base = name.split(" — ")[0].replace(LEGAL, "").replace(/^Importadora\s+/i, "").trim();
  return base === base.toUpperCase() && base.length > 5 ? base.toLowerCase().replace(/(?<![\p{L}\d])\p{L}/gu, (c) => c.toUpperCase()) : base;
}

/** What document the row is: «factura 987655», «pedido 091-26», «flete 12345670». The long note stays in the row detail. */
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

/** The client of a case: its organization name (a domain stays as it is). */
export const clientName = (c: { org_name: string | null } | null): string => c?.org_name || "Cliente sin identificar";

export type Chip = "todos" | "caso" | "sincaso" | "empresa" | "impuesto" | "retiro" | "sinpago" | "sinarchivo" | "notas" | "paga_sebastian" | "paga_tatiana" | "paga_falta" | Estado;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** A purchase for a client has its case; one without it (a shop's credit note) goes to «Sin caso», never inside the client's purchases. */
export function filterGastos(rows: GastoRow[], chip: Chip, q: string): GastoRow[] {
  const byChip = rows.filter((r) => {
    switch (chip) {
      case "todos": return true;
      case "caso": return r.kind === "caso" && r.case !== null;
      case "sincaso": return r.kind === "caso" && r.case === null;
      case "sinpago": return r.paid_on === null;
      case "sinarchivo": return r.documents.length === 0 && docSubject(r) !== null;
      case "notas": return r.total < 0;
      case "paga_sebastian": case "paga_tatiana": case "paga_falta": return (r.estado === "pagado" || r.estado === "sin_fecha_de_pago") && !r.descuento && (r.paid_by === "ambos" ? chip !== "paga_falta" : (r.paid_by ?? null) === (chip === "paga_sebastian" ? "sebastian" : chip === "paga_tatiana" ? "tatiana" : null));
      case "pagado": case "sin_fecha_de_pago": case "por_pagar": case "estimado": case "aduana": return r.estado === chip;
      default: return r.kind === chip;
    }
  });
  const needle = plain(q.trim());
  const digits = needle.replace(/\D/g, "");
  return needle ? byChip.filter((r) => plain([r.supplier, r.description, r.case?.org_name, r.case?.title].filter(Boolean).join(" ")).includes(needle) || (digits.length >= 3 && String(r.total).includes(digits))) : byChip;
}

export type View = "tabla" | "tipo" | "caso";
const GROUP_TITLE: Record<GastoRow["group"], string> = { caso: "", falta_el_caso: "Falta el caso", empresa: "Gastos de la empresa", impuestos: "Impuestos", retiros: "Retiros de Tatiana", estimado: "Estimados (no son un pago)", aduana: "Valor declarado en aduana (no es un pago)" };
const KIND_TITLE: Record<GastoRow["kind"], string> = { caso: "Compras para un cliente", empresa: "Gastos de la empresa", impuesto: "Impuestos", retiro: "Retiros de Tatiana" };
/** The same rows in groups for «Por tipo» / «Por caso» (the API's `group`: a purchase for a client goes under its client); the table view is one group without a title. */
export function groupGastos(rows: GastoRow[], view: View): Array<{ key: string; title: string; rows: GastoRow[] }> {
  if (view === "tabla") return [{ key: "all", title: "", rows }];
  const groups = new Map<string, { key: string; title: string; rows: GastoRow[] }>();
  for (const r of rows) {
    const key = view === "tipo" ? r.kind : r.group === "caso" && r.case ? r.case.id : r.group;
    const title = view === "tipo" ? KIND_TITLE[r.kind] : r.group === "caso" && r.case ? clientName(r.case) : GROUP_TITLE[r.group];
    (groups.get(key) ?? groups.set(key, { key, title, rows: [] }).get(key)!).rows.push(r);
  }
  return [...groups.values()];
}

/** «Quién pagó» over exactly the rows of «Plata que salió»: the three parts and their sum, which must equal the headline. */
export function paidByLine(t: { dinero_salido: { total: number }; paid_by: Record<"sebastian" | "tatiana" | "sin_dato", { total: number }> }) {
  const parts = { sebastian: t.paid_by.sebastian.total, tatiana: t.paid_by.tatiana.total, sin_dato: t.paid_by.sin_dato.total };
  const sum = parts.sebastian + parts.tatiana + parts.sin_dato;
  return { ...parts, sum, agrees: sum === t.dinero_salido.total };
}

export function docSubject(r: GastoRow): { kind: DocSubject; id: string } | null {
  if (r.refs.supplier_order_id) return { kind: "supplier_order", id: r.refs.supplier_order_id };
  if (r.refs.expense_id) return { kind: "expense", id: r.refs.expense_id };
  if (r.refs.purchase_document_ids[0]) return { kind: "purchase_document", id: r.refs.purchase_document_ids[0] };
  if (r.refs.tax_giro_id) return { kind: "tax_giro", id: r.refs.tax_giro_id };
  return null;
}

const SOURCE: Record<string, string> = { pedido: "Pedido al proveedor", "pedido+sii": "Pedido y su factura del SII", sii: "Factura del SII", manual: "Anotado a mano", tgr: "Giro de la Tesorería", transferencia: "Transferencia", factoring: "Descuento de factoring" };
export const sourceText = (s: string): string => SOURCE[s] ?? s;
