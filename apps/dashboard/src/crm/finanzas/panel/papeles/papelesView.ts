/**
 * Pure rules of the Papeles tab: which invoice is in which state, the rows of each view, what is missing
 * per sale, the CSV of each view, and the four mutations (every one returns a changed copy, for `apply`).
 * Nothing here reads the clock: «today» is `S.calendario.hoy`.
 */
import { csvPedidos } from "./pedidosModelo";
import type { Financiamiento, OrdenCompra, PanelSnapshot, Venta } from "../snapshot/types";
import { fmtDate, type Tone } from "../../../ui";
import { nombreCliente, nombreDeCaso as nombreCorto, nombreVenta, ventaDeFactura, ventaPorCaso } from "../kit/cliente";
import { moneyText } from "../kit/Monto";
import { facturasCompra, facturasVenta, type Compra, type FacturaVenta, type Modo, type PendienteAdjunto, type VentaFalta } from "./tipos";

const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «dic 2026» from «2026-12». */
export const mesLabel = (p: string | null): string | null => (p ? `${MES[Number(p.slice(5, 7)) - 1]}\u00a0${p.slice(0, 4)}` : null);

export const isNC = (f: FacturaVenta) => f.tipo === 61 || /nota de cr/i.test(f.tipo_texto || "");
export const facturaKey = (f: FacturaVenta) => (f.folio ? `v${f.folio}` : `n${f.caso}`);
export const compraKey = (c: Compra) => `c${c.folio}-${c.proveedor}`;

/** The sale a row names (by id, or by its short name when only one sale has it). */
export const ventaOf = (S: PanelSnapshot, caso: string | null): Venta | null => ventaPorCaso(S, caso);
const finOf = (S: PanelSnapshot, folio: number | null): Financiamiento | undefined => S.financiamientos.items.find((x) => x.factura === folio);
export const ncsOf = (S: PanelSnapshot, f: FacturaVenta) => facturasVenta(S).filter((n) => isNC(n) && f.folio !== null && n.refiere_a === f.folio);
/** An advance the data has not tied to any invoice of the sale. */
const anticipoSinLigar = (S: PanelSnapshot, f: FacturaVenta) => (ventaDeFactura(S, f)?.pagos ?? []).filter((p) => p.tipo === "anticipo" && !p.factura);
/** What is really still owed on an invoice (con IVA): the data's saldo minus an advance not tied to any invoice. */
export const porCobrar = (S: PanelSnapshot, f: FacturaVenta): number =>
  f.cedida || isNC(f) ? 0 : Math.max(0, (f.saldo || 0) - anticipoSinLigar(S, f).reduce((a, p) => a + p.monto_con_iva, 0));
/** The one name of the client of an invoice: the sale's short name and, when it differs, the name on the invoice. */
export function nombreDeFactura(S: PanelSnapshot, f: FacturaVenta) {
  const v = ventaDeFactura(S, f);
  if (v) return nombreVenta(S, v);
  return f.caso && !/^[0-9a-f]{8}-/i.test(f.caso) ? nombreCliente(f.caso, f.cliente) : nombreCliente(f.cliente);
}
/** An invoice ceded from a sale before the accounts started (the sale is not in Ventas). */
export const ventaAnterior = (S: PanelSnapshot, f: FacturaVenta): boolean => !!(f.venta_anterior || (f.cedida && finOf(S, f.folio)?.venta_anterior));

export interface Estado { tone: Tone; label: string; nota: string | null }
/** The state of a sales invoice in one word, plus the sentence that explains it. */
export function estadoFactura(S: PanelSnapshot, f: FacturaVenta): Estado {
  const hoy = S.calendario.hoy, fi = f.cedida ? finOf(S, f.folio) : undefined, nc = ncsOf(S, f);
  if (isNC(f)) return { tone: "neutral", label: "Nota de crédito", nota: `Resta de la factura ${f.refiere_a}.` };
  if (nc.length && nc.reduce((a, n) => a + Math.abs(n.total_con_iva), 0) >= f.total_con_iva) return { tone: "neutral", label: "Anulada", nota: `Anulada por la nota de crédito N.º ${nc.map((n) => n.folio).join(", ")}.` };
  if (f.cedida) {
    const tarde = fi?.vence_cliente_a_factora && fi.vence_cliente_a_factora < hoy;
    const nota = fi ? `Financiada por ${fi.factora}; el descuento fue ${moneyText(fi.descuento_perdido, { base: "con_iva" })} (es un costo de la venta; los socios aún no confirman cómo se reparte).` : "Sin detalle del financiamiento.";
    return { tone: tarde ? "warn" : "neutral", label: "Financiada", nota: tarde && fi?.vence_cliente_a_factora ? `${nota} El cliente debía pagarle a la financiera el ${fmtDate(fi.vence_cliente_a_factora)}${fi.cliente_pago_a_la_factora ? "." : ": no sabemos si ya lo hizo, porque nadie lo ha anotado."}` : nota };
  }
  if (f.saldo > 0) {
    const ev = (S.calendario.eventos ?? []).find((e) => e.tipo === "factura" && (e.caso === f.caso || e.caso === ventaDeFactura(S, f)?.id));
    const ant = anticipoSinLigar(S, f)[0];
    const nota = `${ev?.fecha ? `Vence el ${fmtDate(ev.fecha)}.` : "Por cobrar."}${ant ? ` Ya llegó un anticipo de ${moneyText(ant.monto_con_iva, { base: "con_iva" })} que no está ligado a esta factura.` : ""}`;
    return ev?.fecha && ev.fecha < hoy ? { tone: "bad", label: "Vencida", nota } : { tone: "warn", label: "Por cobrar", nota };
  }
  if (!f.pagado) return { tone: "warn", label: "Revisar", nota: "Sin cobro ni saldo." };
  return { tone: "good", label: "Pagada", nota: null };
}

export type FilaVenta =
  | { kind: "factura"; f: FacturaVenta; neto: number; iva: number; total: number; ncs: number }
  | { kind: "nc"; n: FacturaVenta; de: number | null };

/** Newest first; each credit note right under its invoice, and the invoice's amounts net of it. */
export function filasVenta(S: PanelSnapshot): FilaVenta[] {
  const out: FilaVenta[] = [];
  facturasVenta(S).filter((f) => !isNC(f))
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : (b.folio ?? 1e9) - (a.folio ?? 1e9)))
    .forEach((f) => {
      const mine = ncsOf(S, f);
      out.push({ kind: "factura", f, neto: f.neto - mine.reduce((a, n) => a + Math.abs(n.neto), 0), iva: f.iva - mine.reduce((a, n) => a + Math.abs(n.iva), 0), total: f.total_con_iva - mine.reduce((a, n) => a + Math.abs(n.total_con_iva), 0), ncs: mine.length });
      mine.forEach((n) => out.push({ kind: "nc", n, de: f.folio }));
    });
  return out;
}

/** «Pagó»: the data says partner_a (Tatiana) / partner_b (Sebastián). */
export function quienPago(p: string | null): "Tatiana" | "Sebastián" | null {
  return p === "partner_a" || p === "tatiana" ? "Tatiana" : p === "partner_b" || p === "sebastian" ? "Sebastián" : null;
}
export const TIPO_COMPRA: Record<Compra["clasificacion"], string> = { mercaderia: "Mercadería", flete: "Flete", gasto: "Gasto", importacion: "Importación", personal: "Personal" };
/** A personal purchase that carries IVA: the only one that can be passed to «No incluir». */
export const conIva = (c: Compra) => c.clasificacion === "personal" && c.iva_recuperable > 0;
export const comprasOrdenadas = (S: PanelSnapshot): Compra[] => [...facturasCompra(S)].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.folio - a.folio));
/** IVA recuperable of the next F29's month, and how much of it is a personal purchase still to pass to «No incluir». */
export function ivaDelMes(S: PanelSnapshot, periodo: string | null) {
  const del = facturasCompra(S).filter((c) => periodo !== null && c.periodo_sii === periodo);
  return { credito: del.reduce((a, c) => a + c.iva_recuperable, 0), personal: del.filter((c) => conIva(c) && !c.no_incluir).reduce((a, c) => a + c.iva_recuperable, 0) };
}

/* ---- the four papers of a sale: ONE statement for each (está / falta / no aplica), read from the files themselves ---- */
export type EstadoPapel = "esta" | "falta" | "no_aplica";
export interface PapelDeVenta { id: "oc" | "pedido" | "factura_venta" | "factura_compra"; nombre: string; estado: EstadoPapel; nota: string; archivos: number }
const unoOVarios = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function papelesDeVenta(S: PanelSnapshot, v: Venta): PapelDeVenta[] {
  const ocs = (S.facturas.ocs ?? []).filter((o) => o.tipo === "cliente" && (o.caso === v.caso_id || o.caso === v.id));
  const pedidos = (S.facturas.pedidos ?? []).filter((p) => p.caso === v.caso_id);
  const compras = S.facturas.compras.filter((c) => ventaPorCaso(S, c.caso)?.caso_id === v.caso_id);
  const lineas = v.costo.lineas, tiene = (c: string) => lineas.some((l) => l.concepto === c);
  const archivosPedido = pedidos.reduce((a, p) => a + p.documents.length, 0);
  const importacion = tiene("din") || tiene("flete") || tiene("est_import") || tiene("importacion_estimada") || v.costo.importacion_estimada_neto != null || !!v.costo.envio || pedidos.some((p) => p.moneda !== "CLP");
  const facturasVentaV = v.facturas.length;
  const cedulaOc = ocs.length ? ocs.map((o) => (o.numero ? `N.º ${o.numero}` : null)).filter(Boolean).join(", ") : "";
  return [
    ocs.length ? { id: "oc", nombre: "OC del cliente", estado: "esta", nota: `${unoOVarios(ocs.length, "archivo guardado", "archivos guardados")}${cedulaOc ? ` (${cedulaOc})` : ""}`, archivos: ocs.length }
      : { id: "oc", nombre: "OC del cliente", estado: "falta", nota: "no hay una OC del cliente guardada en esta venta", archivos: 0 },
    pedidos.length || tiene("pedido") ? { id: "pedido", nombre: "Pedido a proveedor", estado: "esta", nota: pedidos.length ? `${unoOVarios(pedidos.length, "pedido", "pedidos")} con ${unoOVarios(archivosPedido, "archivo", "archivos")}` : `anotado en los costos (${lineas.find((l) => l.concepto === "pedido")?.proveedor ?? "proveedor"}), sin archivos`, archivos: archivosPedido }
      : tiene("compra") ? { id: "pedido", nombre: "Pedido a proveedor", estado: "no_aplica", nota: "se compró directo: el papel es la factura de compra", archivos: 0 }
      : { id: "pedido", nombre: "Pedido a proveedor", estado: "falta", nota: "no hay un pedido a proveedor anotado para esta venta", archivos: 0 },
    facturasVentaV ? { id: "factura_venta", nombre: "Factura de venta", estado: "esta", nota: v.facturas.map((f) => (f.folio == null ? "factura nueva" : `N.º ${f.folio}`)).join(", "), archivos: v.facturas.reduce((a, f) => a + f.documents.length, 0) }
      : { id: "factura_venta", nombre: "Factura de venta", estado: "falta", nota: "todavía no se emite la factura", archivos: 0 },
    compras.length || tiene("compra") ? { id: "factura_compra", nombre: "Factura de compra", estado: "esta", nota: compras.length ? compras.map((c) => `N.º ${c.folio}`).join(", ") : "anotada en los costos", archivos: compras.reduce((a, c) => a + c.documents.length, 0) }
      : importacion ? { id: "factura_compra", nombre: "Factura de compra", estado: "no_aplica", nota: "es una importación: sus papeles son la DIN y la factura del proveedor, en «Otros papeles»", archivos: 0 }
      : { id: "factura_compra", nombre: "Factura de compra", estado: "falta", nota: "no hay una factura de compra del SII ligada a esta venta", archivos: 0 },
  ];
}

/* ---- «Faltan» ---- */
export type FaltaTipo = "papel" | "costo" | "dato";
export interface FaltaItem {
  key: string;
  tipo: FaltaTipo;
  texto: string;
  fuente: string;
  bloquea: boolean;
  adjunto?: string;
  origen: { venta: string; i: number } | { pend: string };
}
export interface FaltaGrupo { key: string; titulo: string; venta: Venta | null; items: FaltaItem[] }
export const FALTA_TAG: Record<FaltaTipo, string> = { papel: "Papel", costo: "Costo real", dato: "Dato" };
const KINDS = /^(papel|costo|dato)$/;
const FALTA_PAPEL = {
  oc: { texto: "Falta la OC del cliente: no hay ninguna guardada en esta venta.", ya: /OC del cliente/i },
  factura_compra: { texto: "Falta la factura de compra del SII de esta venta.", ya: /factura de compra/i },
} as const;
/** shortcut: one pending item repeats the per-sale items and is skipped by id; give the data a flag when it has one. */
const REPITE_LAS_FICHAS = new Set(["p37"]);

/** What the sale's own list leaves out: a client OC or a purchase invoice that is not there (the same statement the sale's drawer makes). `ya` = the texts already listed. */
export function faltasDePapeles(S: PanelSnapshot, v: Venta, ya: string[]): Array<{ tipo: "papel"; texto: string; fuente: string }> {
  return papelesDeVenta(S, v).filter((p) => p.estado === "falta" && p.id in FALTA_PAPEL)
    .map((p) => FALTA_PAPEL[p.id as keyof typeof FALTA_PAPEL]).filter((f) => !ya.some((t) => f.ya.test(t)))
    .map((f) => ({ tipo: "papel" as const, texto: f.texto, fuente: "Papeles de esta venta" }));
}

export function faltanGrupos(S: PanelSnapshot): FaltaGrupo[] {
  const grupos: FaltaGrupo[] = [], extra = new Map<string, FaltaGrupo>(), general: FaltaGrupo = { key: "general", titulo: "Sin una venta en particular", venta: null, items: [] };
  S.ventas.forEach((v) => {
    const items: FaltaItem[] = [];
    v.falta.forEach((x: VentaFalta, i) => { if (KINDS.test(x.tipo)) items.push({ key: `f${v.caso_id}-${i}`, tipo: x.tipo as FaltaTipo, texto: x.texto, fuente: x.fuente, bloquea: false, adjunto: x.adjunto, origen: { venta: v.caso_id, i } }); });
    faltasDePapeles(S, v, v.falta.map((x) => x.texto)).forEach((x, k) => items.push({ key: `p${v.caso_id}-${k}`, tipo: "papel", texto: x.texto, fuente: x.fuente, bloquea: false, origen: { venta: v.caso_id, i: -1 } }));
    if (items.length) grupos.push({ key: v.caso_id, titulo: nombreVenta(S, v).texto, venta: v, items });
  });
  S.pendientes.forEach((p: PendienteAdjunto) => {
    if (!KINDS.test(p.tipo) || REPITE_LAS_FICHAS.has(p.id) || ventaOf(S, p.caso)) return;
    const it: FaltaItem = { key: `p${p.id}`, tipo: p.tipo as FaltaTipo, texto: p.texto, fuente: p.fuente, bloquea: p.bloquea_cifras, adjunto: p.adjunto, origen: { pend: p.id } };
    if (!p.caso) return void general.items.push(it);
    let g = extra.get(p.caso);
    if (!g) extra.set(p.caso, (g = { key: p.caso, titulo: nombreDeCaso(S, p.caso), venta: null, items: [] }));
    g.items.push(it);
  });
  grupos.push(...extra.values());
  if (general.items.length) grupos.push(general);
  return grupos;
}
function nombreDeCaso(S: PanelSnapshot, caso: string): string {
  const f = facturasVenta(S).find((x) => x.caso === caso);
  return f ? `${nombreCliente(f.caso, f.cliente).texto} (venta anterior a las cuentas)` : `Venta ${caso}`;
}
export const enviosEsperados = (v: Venta) => v.falta.filter((i) => i.tipo === "envio").length;
export function quéBloquea(g: FaltaGrupo): string {
  if (g.venta) return g.venta.ganancia.estimado ? "Sin estos papeles y datos, la ganancia de esta venta sigue siendo estimada." : "La ganancia ya es real; esto solo completa el respaldo.";
  return g.key === "general" ? "No cambia una venta; completa el respaldo de las cuentas." : "Sin esto esa venta queda incompleta.";
}
export const faltanCount = (S: PanelSnapshot) => faltanGrupos(S).reduce((a, g) => a + g.items.length, 0);
/** One row per attached order, newest first, then one «falta» row per sale of the panel with no client OC attached. */
export type FilaOc = { oc: OrdenCompra; falta?: undefined } | { oc?: undefined; falta: Venta };
export function filasOc(S: PanelSnapshot): FilaOc[] {
  const ocs = [...(S.facturas.ocs ?? [])].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
  const sinOc = S.ventas.filter((v) => !ocs.some((o) => o.tipo === "cliente" && (o.caso === v.caso_id || o.caso === v.id)));
  return [...ocs.map((oc) => ({ oc })), ...sinOc.map((falta) => ({ falta }))];
}
export const contar = (S: PanelSnapshot): Record<Modo, number> => ({ oc: (S.facturas.ocs ?? []).length, pedidos: S.pedidos.items.length, otros: (S.facturas.pedidos ?? []).length, venta: S.facturas.ventas.length, compra: S.facturas.compras.length, emitir: S.facturas.por_emitir.length, faltan: faltanCount(S), importaciones: 0 });

/* ---- CSV (one file per view; «;» separated, UTF-8 with BOM, opens in Excel) ---- */
export function csvFilas(S: PanelSnapshot, modo: Modo): Array<Array<string | number>> {
  if (modo === "venta") return [["Factura", "Fecha", "Cliente", "Razón social de la factura", "Neto", "IVA", "Total con IVA", "Cobrado", "Saldo", "Estado", "Fuente"], ...facturasVenta(S).map((f) => [f.folio ?? "nueva", f.fecha, nombreDeFactura(S, f).corto, f.cliente, f.neto, f.iva, f.total_con_iva, f.pagado, f.saldo, estadoFactura(S, f).label, f.fuente])];
  if (modo === "compra") return [["Proveedor", "Factura", "Fecha", "Neto", "IVA recuperable", "Total con IVA", "Tipo", "Pagó", "Mes del SII", "Fuente"], ...facturasCompra(S).map((c) => [c.proveedor, c.folio, c.fecha, c.neto, c.iva_recuperable, c.total_con_iva, TIPO_COMPRA[c.clasificacion] ?? c.clasificacion, quienPago(c.pagado_por) ?? "", c.periodo_sii ?? "", c.fuente])];
  if (modo === "emitir") return [["Venta", "Razón social", "Cotización", "Venta con IVA", "Ya facturado con IVA", "Falta facturar con IVA", "Fuente"], ...S.facturas.por_emitir.map((x) => [nombreCorto(S, x.caso, x.cliente).corto, x.cliente, x.cotizacion ?? "", x.venta_con_iva, x.ya_facturado_con_iva, x.falta_facturar_con_iva, x.fuente])];
  if (modo === "pedidos") return csvPedidos(S.pedidos.items);
  if (modo === "otros") return [["Pedido a proveedor", "Cliente de la venta", "Fecha", "Moneda", "Monto", "Pagado el", "Archivos"], ...(S.facturas.pedidos ?? []).map((p) => [p.proveedor, p.cliente ?? "", p.fecha ?? "", p.moneda, p.monto_original, p.pagado_el ?? "", p.documents.map((d) => d.filename ?? "").join(" | ")])];
  if (modo === "oc") return [["Tipo", "Cliente de la venta", "Número", "Archivo", "Adjuntada el", "Fuente"], ...filasOc(S).map((r) => (r.oc ? [r.oc.tipo === "cliente" ? "OC del cliente" : "Pedido a proveedor", r.oc.cliente, r.oc.numero ?? "", r.oc.archivo, r.oc.fecha, r.oc.fuente] : ["OC del cliente", r.falta.cliente, "FALTA", "", "", "ninguna OC adjunta a la venta"]))];
  return [["Venta o grupo", "Qué es", "Qué falta", "Fuente"], ...faltanGrupos(S).flatMap((g) => g.items.map((it) => [g.titulo, FALTA_TAG[it.tipo], it.texto, it.fuente]))];
}
export const csvTexto = (rows: Array<Array<string | number>>): string => "\ufeff" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
