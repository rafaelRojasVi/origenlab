/** Ventas: one row per won case, from `ocs` (OC, what is missing, total) joined with `ventas` (cobrado, por cobrar) by case id. */
import type { OcCase } from "../financeApi";
import type { FinDocument } from "./plataApi";
import { quoteRef } from "./plataCalc";

export interface VentaRow {
  id: string;
  client: string;
  quote: string;
  /** «29817», «sin número» (a file with no number) or null (no OC at all). */
  oc: string | null;
  total: number | null;
  cobrado: number | null;
  porCobrar: number | null;
  falta: string;
  docs: FinDocument[];
  distributed: boolean;
  costKind: "real" | "estimado" | "mixto" | "sin_costo" | null;
  ganancia: number | null;
}

export interface VentaMoney { case_id: string; cobrado: number; por_cobrar: number | null }

const typeOf = (name: string) => (/\.(png)$/i.test(name) ? "image/png" : /\.(jpe?g)$/i.test(name) ? "image/jpeg" : "application/pdf");

export function ventaRows(ocs: OcCase[], money: VentaMoney[]): VentaRow[] {
  const byCase = new Map(money.map((m) => [m.case_id, m]));
  return ocs.map((c) => {
    const m = byCase.get(c.opportunity_id);
    const po = c.purchase_orders;
    return {
      id: c.opportunity_id,
      client: c.org_name ?? c.title,
      quote: quoteRef(c.title),
      oc: po.length === 0 ? null : po.find((d) => d.document_number)?.document_number ?? "sin número",
      total: c.total_con_iva,
      cobrado: m ? m.cobrado : null,
      porCobrar: m ? m.por_cobrar : null,
      falta: c.falta?.text ?? (c.terminada ? "Nada" : ""),
      docs: po.map((d) => ({ id: d.document_id, kind: "oc", filename: d.original_filename, content_type: typeOf(d.original_filename), byte_size: 0, attached_at: d.attached_at, attached_by: "" })),
      distributed: !!c.distributed_on,
      costKind: c.cost_kind,
      ganancia: c.ganancia_real,
    };
  });
}

export type VentaChip = "todas" | "cobrar" | "repartir" | "repartidas" | "sinoc";
export function filterVentas(rows: VentaRow[], chip: VentaChip, q: string): VentaRow[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((r) =>
    (chip === "todas" ? true : chip === "sinoc" ? r.docs.length === 0 : chip === "cobrar" ? (r.porCobrar ?? 0) > 0 : chip === "repartir" ? !r.distributed && r.porCobrar !== null && r.porCobrar <= 0 : r.distributed) &&
    (!needle || `${r.client} ${r.quote} ${r.oc ?? ""}`.toLowerCase().includes(needle)));
}
