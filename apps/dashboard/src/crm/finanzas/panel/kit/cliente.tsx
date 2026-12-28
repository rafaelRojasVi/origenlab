/**
 * ONE name per client, everywhere: «Nombre corto (factura a nombre de Razón Social)» when the two differ, the short name alone when they do not.
 * `nombreVenta(S, venta)` for a sale, `nombreCliente(corto, razon)` for a row that carries both; `.texto` for a link, a chip, an option or a
 * search haystack (`.buscar` holds both names), `<Cliente n={…} />` where the short name should stand out. The snapshot gives the short name
 * on the sale and the legal name on its invoices and cessions; nothing here is money.
 */
import type { Financiamiento, PanelSnapshot, Venta } from "../snapshot/types";

export interface NombreCliente { corto: string; razon: string | null; texto: string; buscar: string }

const SUFIJOS = /(sociedadanonima|limitada|ltda|spa|sa|eirl|cia)$/;
const clave = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(SUFIJOS, "");

export function nombreCliente(corto: string | null | undefined, razon?: string | null): NombreCliente {
  const c = (corto ?? "").trim(), r = (razon ?? "").trim();
  const nombre = c || r || "sin nombre";
  const distinta = !!r && !!c && clave(r) !== clave(c);
  return { corto: nombre, razon: distinta ? r : null, texto: distinta ? `${c} (factura a nombre de ${r})` : nombre, buscar: distinta ? `${c} ${r}` : nombre };
}

/** The sale a row names: by its id, or — the invoices and purchases of the real read name the sale by its short name — by that name when only one sale has it. */
export function ventaPorCaso(S: PanelSnapshot, caso: string | null | undefined): Venta | null {
  if (!caso) return null;
  const exacta = S.ventas.find((v) => v.id === caso || v.caso_id === caso);
  if (exacta) return exacta;
  const mismas = S.ventas.filter((v) => v.cliente === caso);
  return mismas.length === 1 ? mismas[0] : null;
}

/** The sale of a sales invoice: by its folio (an invoice is on exactly one sale), else by what it names. */
export function ventaDeFactura(S: PanelSnapshot, f: { folio: number | null; caso: string | null }): Venta | null {
  if (f.folio != null) { const v = S.ventas.find((x) => x.facturas.some((g) => g.folio === f.folio)); if (v) return v; }
  return ventaPorCaso(S, f.caso);
}

const mismaCesion = (v: Venta, i: Financiamiento) => v.caso_id === i.caso_id || (String(i.caso_id).length < v.caso_id.length && v.caso_id.startsWith(String(i.caso_id)));
const cache = new WeakMap<PanelSnapshot, Map<string, string | null>>();

/** The name on the sale's invoice (or cession), when there is one. */
export function razonDeVenta(S: PanelSnapshot, v: Venta): string | null {
  let m = cache.get(S);
  if (!m) cache.set(S, (m = new Map()));
  if (m.has(v.caso_id)) return m.get(v.caso_id) ?? null;
  const f = S.facturas.ventas.find((x) => x.cliente && ventaDeFactura(S, x)?.caso_id === v.caso_id);
  const razon = f?.cliente ?? S.financiamientos.items.find((i) => i.cliente && mismaCesion(v, i))?.cliente ?? null;
  m.set(v.caso_id, razon);
  return razon;
}

export const nombreVenta = (S: PanelSnapshot, v: Venta): NombreCliente => nombreCliente(v.cliente, razonDeVenta(S, v));

/** A row that only knows its sale by id or short name (an order, a purchase, a pending item): the sale's own name if it is on the panel. */
export function nombreDeCaso(S: PanelSnapshot, caso: string | null | undefined, alternativa?: string | null): NombreCliente {
  const v = ventaPorCaso(S, caso);
  return v ? nombreVenta(S, v) : nombreCliente(alternativa ?? caso ?? null);
}

/** The short name in bold and the legal name apart, in muted words, so a row reads at a glance. */
export function Cliente({ n, className = "" }: { n: NombreCliente; className?: string }) {
  return (
    <span className={className}>
      <span className="font-semibold text-ink">{n.corto}</span>
      {n.razon ? <span className="font-normal text-ink-muted"> (factura a nombre de {n.razon})</span> : null}
    </span>
  );
}
