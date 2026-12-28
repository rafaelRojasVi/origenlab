/** Small pieces shared by the Papeles views: the link to a sale and the short date. */
import { crmHash } from "../../../crmRoute";
import { fmtDate } from "../../../ui";
import type { PanelSnapshot, PanelTab } from "../snapshot/types";
import type { FacturaVenta } from "./tipos";
import { nombreVenta, ventaDeFactura } from "../kit/cliente";
import { ventaAnterior, ventaOf } from "./papelesView";

/** «09 oct», or «09 oct 2025» when it is not this year. */
export function fechaCorta(iso: string, hoy: string): string {
  const full = fmtDate(iso);
  return iso.slice(0, 4) === hoy.slice(0, 4) ? full.replace(/\s\d{4}$/, "") : full;
}

const LINK = "rounded text-accent max-sm:inline-flex max-sm:min-h-11 max-sm:items-center hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600";

/** «Ver la venta»: goes through `ir` to the sale's page and does not open the row it sits in. */
export function LinkVenta({ S, caso, ir, texto = "Ver la venta", titulo }: { S: PanelSnapshot; caso: string | null; ir: (tab: PanelTab, id?: string | null) => void; texto?: string; titulo?: string }) {
  const v = ventaOf(S, caso);
  if (!v) return null;
  return <a href={crmHash("fn-ventas", v.caso_id)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); ir("ventas", v.caso_id); }} className={LINK} title={titulo ?? `Ver la venta de ${nombreVenta(S, v).texto}`}>{texto}</a>;
}

/** The sale a sales invoice belongs to: its page, the Ventas tab for a sale before the accounts, or nothing. */
export function VentaDeFactura({ S, f, ir, texto }: { S: PanelSnapshot; f: FacturaVenta; ir: (tab: PanelTab, id?: string | null) => void; texto?: string }) {
  const v = ventaDeFactura(S, f);
  if (v) return <LinkVenta S={S} caso={v.caso_id} ir={ir} texto={texto} />;
  if (ventaAnterior(S, f)) return <a href={crmHash("fn-ventas")} onClick={(e) => { e.preventDefault(); e.stopPropagation(); ir("ventas"); }} className={LINK} title={`Venta anterior al ${fmtDate(S.meta.inicio_cuentas)}: se ve en Ventas`}>{texto ?? "Venta anterior"}</a>;
  return <span title="Sin venta ligada">{texto ?? <span className="text-ink-faint">sin venta</span>}</span>;
}
