/** Small pieces shared by the Papeles views: the link to a sale, the «Adjuntar» file button, the short date. */
import { useRef } from "react";
import { crmHash } from "../../../crmRoute";
import { Button, fmtDate } from "../../../ui";
import type { PanelSnapshot, PanelTab } from "../snapshot/types";
import type { FacturaVenta } from "./tipos";
import { ventaAnterior, ventaOf } from "./papelesView";

/** «09 oct», or «09 oct 2025» when it is not this year. */
export function fechaCorta(iso: string, hoy: string): string {
  const full = fmtDate(iso);
  return iso.slice(0, 4) === hoy.slice(0, 4) ? full.replace(/\s\d{4}$/, "") : full;
}

const LINK = "rounded text-accent hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600";

/** «Ver venta»: goes through `ir` to the sale's page and does not open the row it sits in. */
export function LinkVenta({ S, caso, ir, texto = "Ver venta", titulo }: { S: PanelSnapshot; caso: string | null; ir: (tab: PanelTab, id?: string | null) => void; texto?: string; titulo?: string }) {
  const v = ventaOf(S, caso);
  if (!v) return null;
  return <a href={crmHash("fn-ventas", v.caso_id)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); ir("ventas", v.caso_id); }} className={LINK} title={titulo ?? `Ver la venta de ${v.cliente}`}>{texto}</a>;
}

/** The sale a sales invoice belongs to: its page, the Ventas tab for a sale before the accounts, or nothing. */
export function VentaDeFactura({ S, f, ir, texto }: { S: PanelSnapshot; f: FacturaVenta; ir: (tab: PanelTab, id?: string | null) => void; texto?: string }) {
  if (ventaOf(S, f.caso)) return <LinkVenta S={S} caso={f.caso} ir={ir} texto={texto} />;
  if (ventaAnterior(S, f)) return <a href={crmHash("fn-ventas")} onClick={(e) => { e.preventDefault(); e.stopPropagation(); ir("ventas"); }} className={LINK} title={`Venta anterior al ${fmtDate(S.meta.inicio_cuentas)}: se ve en Ventas`}>{texto ?? "Venta anterior"}</a>;
  return <span title="Sin venta ligada">{texto ?? <span className="text-ink-faint">sin venta</span>}</span>;
}

/** «Adjuntar»: a hidden file input behind a button; only the file NAME is kept for now. */
export function Adjuntar({ etiqueta = "Adjuntar", onFile, variant = "quiet" }: { etiqueta?: string; onFile: (nombre: string) => void; variant?: "quiet" | "secondary" }) {
  const pick = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant={variant} onClick={(e) => { e.stopPropagation(); pick.current?.click(); }}>{etiqueta}</Button>
      <input ref={pick} type="file" tabIndex={-1} className="hidden" aria-label={etiqueta} onClick={(e) => e.stopPropagation()}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f.name); }} />
    </>
  );
}
