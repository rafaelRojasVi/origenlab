/**
 * Pure rules of the «Ventas» tab: one view model per sale, filter, sort, group, totals, the split of
 * a payment, the CSV, and the three mutations (each returns a changed copy of the snapshot, so the
 * store's `apply` can undo it). No React, no clock: «today» is always a parameter. Every partner figure is
 * read from the snapshot; nothing here recomputes a partner's half.
 */
import { pctCobrado } from "../snapshot/pct";
import type { EnvioAlSocio, Financiamiento, Iso, PanelSnapshot, ParteSocio, Venta } from "../snapshot/types";

/** A cost line: `neto` is `null` while the price is missing, `falta` says why. */
export type Linea = Venta["costo"]["lineas"][number];
export type FaltaItem = { tipo: Venta["falta"][number]["tipo"]; texto: string; fuente: string; fin?: number };
export type Grupo = "abierta" | "cobrada_en_diciembre" | "anterior";

export const TERMS: Record<string, string> = {
  factura_30: "100 % a 30 días de la factura",
  anticipo_50_entrega: "50 % de anticipo, 50 % contra entrega",
  anticipo_50_factura_30: "50 % de anticipo, 50 % a 30 días de la factura",
};
export const TERMS_CORTO: Record<string, string> = { factura_30: "100 % a 30 días", anticipo_50_entrega: "50 % + 50 % al entregar", anticipo_50_factura_30: "50 % + 50 % a 30 días" };
export const GRUPO_TEXTO: Record<Grupo, string> = { abierta: "Abiertas", cobrada_en_diciembre: "Cerradas (cobradas en diciembre)", anterior: "Anteriores al 1 de diciembre" };
const TIPO_N: Record<string, [string, string]> = { plata: ["plata", "plata"], papel: ["papel", "papeles"], envio: ["envío", "envíos"], costo: ["costo", "costos"], dato: ["dato", "datos"] };

/** Whole days from `iso` to `hoy` (positive = `iso` is in the past). */
export function diasDesde(iso: Iso, hoy: Iso): number {
  const a = iso.slice(0, 10).split("-").map(Number);
  const b = hoy.slice(0, 10).split("-").map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5);
}
export const diasTexto = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

/** What is said about when the client must pay the financing company (the sale stays open until then). */
export function vencimiento(i: Financiamiento, hoy: Iso): { tarde: boolean; corto: string; largo: string } {
  if (!i.vence_cliente_a_factora) return { tarde: false, corto: "sin fecha de vencimiento", largo: "no sabemos cuándo vence" };
  const d = diasDesde(i.vence_cliente_a_factora, hoy);
  return d > 0
    ? { tarde: true, corto: `vencida hace ${diasTexto(d)}, no sabemos si pagó`, largo: `venció el ${i.vence_cliente_a_factora} (hace ${diasTexto(d)}), no sabemos si el cliente pagó` }
    : { tarde: false, corto: "el cliente paga a la financiera pronto", largo: "el cliente le paga a la financiera en la fecha de vencimiento" };
}

/** Where a deposit went (the real data gives a list or `null`). */
export const envios = (i: Financiamiento): EnvioAlSocio[] => i.enviado_al_socio ?? [];

/** The cession names its sale by the case id or, in the real snapshot, by its first 8 characters. */
export const mismaVenta = (v: Venta, i: Financiamiento) => v.caso_id === i.caso_id || (String(i.caso_id).length < v.caso_id.length && v.caso_id.startsWith(String(i.caso_id)));
export const financiamientosDe = (S: PanelSnapshot, v: Venta) => S.financiamientos.items.filter((i) => mismaVenta(v, i)) ;


export interface VentaVM {
  v: Venta;
  /** A cost line has no price yet (or the sale says «falta el costo»): every figure of the sale is provisional («≈»). */
  inc: boolean;
  /** The cost of the equipment alone, as the snapshot gives it. */
  eq: number;
  fin: Financiamiento[];
  items: FaltaItem[];
  n: number;
  grp: Grupo;
  why: string;
  /** Short reason, for the table row. */
  porque: string;
  est: boolean;
  T: ParteSocio;
  Sb: ParteSocio;
}

export function vistaDe(S: PanelSnapshot, v0: Venta): VentaVM {
  const v = v0;
  const hoy = S.calendario.hoy;
  const sinPrecio = v.costo.lineas.filter((l) => l.neto === null);
  const fin = financiamientosDe(S, v).filter((i) => i.cliente_pago_a_la_factora == null).sort((a, b) => String(a.vence_cliente_a_factora).localeCompare(String(b.vence_cliente_a_factora)));
  const items: FaltaItem[] = [
    ...v.falta,
    ...fin.map((i): FaltaItem => ({ tipo: "plata", fin: i.factura, texto: `Factura ${i.factura} financiada: ${vencimiento(i, hoy).largo}`, fuente: "Cesión de la factura en el SII" })),
  ];
  const faltaCosto = sinPrecio.length > 0 || v.estado === "falta_costo";
  const lista = sinPrecio.length ? sinPrecio.map((l) => `${l.proveedor} (${l.falta ?? "sin precio"})`).join("; ") : v.falta.filter((f) => f.tipo === "costo").map((f) => f.texto).join("; ");
  return {
    v, inc: faltaCosto, eq: v.costo.neto, fin, items, n: items.length,
    grp: v.grupo === "abierta" || fin.length ? "abierta" : v.grupo,
    why: faltaCosto ? `Falta un costo: ${lista || "sin precio"}. Las cifras son provisorias (≈) hasta que llegue.` : "",
    porque: lista,
    est: v.costo.importacion_estimada_neto != null || v.costo.lineas.some((l) => l.estimado),
    T: v.por_socio.tatiana, Sb: v.por_socio.sebastian,
  };
}

export const vistasDe = (S: PanelSnapshot) => S.ventas.map((v) => vistaDe(S, v));

export function porTipo(items: FaltaItem[]): string {
  const c: Record<string, number> = {};
  for (const f of items) c[f.tipo] = (c[f.tipo] ?? 0) + 1;
  return Object.keys(c).map((k) => `${c[k]} ${(TIPO_N[k] ?? [k, k])[c[k] === 1 ? 0 : 1]}`).join(", ");
}

export type Orden = "" | "venta" | "neta" | "ganancia" | "ganado" | "total" | "cobrado" | "falta";
export const ORDEN_TEXTO: Array<{ value: Orden; label: string }> = [
  { value: "", label: "Orden de la lista" }, { value: "venta", label: "Venta (cliente)" }, { value: "neta", label: "Venta neta" }, { value: "ganancia", label: "Ganancia neta" },
  { value: "ganado", label: "Ya ganado" }, { value: "total", label: "Total de cada uno" }, { value: "cobrado", label: "Cobrado" }, { value: "falta", label: "Qué falta" },
];
const VALOR: Record<Exclude<Orden, "">, (m: VentaVM) => number | string> = {
  venta: (m) => m.v.cliente.toLowerCase(), neta: (m) => m.v.venta.neto, ganancia: (m) => m.v.ganancia.neto, ganado: (m) => m.T.ganado,
  total: (m) => m.T.total, cobrado: (m) => pctCobrado(m.v), falta: (m) => m.n,
};

/** `dir` 1 = ascending, -1 = descending. Equal values keep the list's order. */
export function ordenar(ms: VentaVM[], orden: Orden, dir: 1 | -1): VentaVM[] {
  if (!orden) return ms;
  const f = VALOR[orden];
  return ms.slice().sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
}

export function filtrar(ms: VentaVM[], q: string): VentaVM[] {
  const t = q.trim().toLowerCase();
  if (!t) return ms;
  return ms.filter((m) => `${m.v.cliente} ${m.v.cotizacion ?? ""} ${TERMS[m.v.condiciones_pago ?? ""] ?? ""} ${m.v.estado_texto}`.toLowerCase().includes(t));
}

/** Open first, then finished, then the rest; empty groups are left out. */
export function agrupar(ms: VentaVM[]): Array<{ grupo: Grupo; ms: VentaVM[] }> {
  return (["abierta", "cobrada_en_diciembre", "anterior"] as Grupo[]).map((g) => ({ grupo: g, ms: ms.filter((m) => m.grp === g) })).filter((g) => g.ms.length > 0);
}

export interface Totales { neta: number; ganancia: number; ganado: number; saldo: number; total: number; pct: number; falta: number; provisorias: number; estimado: boolean }
export function totales(ms: VentaVM[]): Totales {
  const sum = (f: (m: VentaVM) => number) => ms.reduce((a, m) => a + (f(m) || 0), 0);
  const cobrado = sum((m) => m.v.cobrado_en_dic_con_iva);
  const base = sum((m) => m.v.venta.total_con_iva - (m.v.descuento_factoring || 0));
  const provisorias = ms.filter((m) => m.inc).length;
  return {
    neta: sum((m) => m.v.venta.neto), ganancia: sum((m) => m.v.ganancia.neto), ganado: sum((m) => m.T.ganado), saldo: sum((m) => m.T.con_el_saldo), total: sum((m) => m.T.total),
    pct: base ? Math.round((100 * cobrado) / base) : 0, falta: sum((m) => m.n), provisorias, estimado: provisorias > 0 || ms.some((m) => m.T.estimado),
  };
}

export const delReparto = (ms: VentaVM[]) => ms.filter((m) => m.v.entre_las_8_abiertas);

/** Who owns what of a payment (a bar of Tatiana / Sebastián / capital / taxes). All with IVA, one base. */
export interface ParteDelCobro { base: number; tatiana: number; sebastian: number; impuestos: number; capital: number; cabe: boolean; completa: boolean; proximo: boolean }
/**
 * `monto` = the next payment when it is known and smaller than the balance; otherwise the whole balance
 * (or the whole sale when nothing is owed). A partner's part scales with the share collected; taxes are
 * the sale's IVA and PPM at the same share; capital is the rest (what goes back to Sebastián).
 */
export function partesDelCobro(v: Venta, monto?: number | null): ParteDelCobro {
  const { tatiana: T, sebastian: Sb } = v.por_socio;
  const resto = v.por_cobrar_con_iva > 0;
  const total = v.venta.total_con_iva;
  let base: number, tatiana: number, sebastian: number, k = 1;
  const proximo = resto && monto != null && monto > 0 && monto < v.por_cobrar_con_iva;
  if (resto) {
    base = proximo ? (monto as number) : v.por_cobrar_con_iva;
    k = base / v.por_cobrar_con_iva;
    tatiana = proximo ? Math.round(T.con_el_saldo * k) : T.con_el_saldo;
    sebastian = proximo ? Math.round(Sb.con_el_saldo * k) : Sb.con_el_saldo;
  } else {
    base = total; tatiana = T.total; sebastian = Sb.total;
  }
  const f = total ? base / total : 0;
  const impuestos = Math.round(v.venta.iva * f) + Math.round(v.costo.ppm_neto * f);
  const capital = base - tatiana - sebastian - impuestos;
  return { base, tatiana, sebastian, impuestos, capital, cabe: capital >= 0, completa: !resto, proximo };
}

/** The next dated payment a client owes on this sale (the calendar's entries name the sale by its short id). */
export function proximoCobro(S: PanelSnapshot, v: Venta) {
  return S.calendario.eventos.filter((e) => e.caso === v.id && e.direccion === "entra" && e.fecha).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))[0] ?? null;
}

/* ---------- download (CSV that Excel opens: «;» and a BOM) ---------- */
export function csvDe(ms: Array<{ grupo: Grupo; ms: VentaVM[] }>): string {
  const L: Array<Array<string | number>> = [["Venta", "Cotización", "Grupo", "Venta neta", "Ganancia neta", "Ya ganado de cada uno", "Con el saldo de cada uno", "Total de cada uno", "Cobrado % (con IVA)", "Qué falta", "Provisoria (falta un costo)", "Estado"]];
  for (const g of ms) for (const m of g.ms) L.push([m.v.cliente, m.v.cotizacion ?? "", GRUPO_TEXTO[g.grupo], m.v.venta.neto, m.v.ganancia.neto ?? "", m.T.ganado, m.T.con_el_saldo, m.T.total, pctCobrado(m.v), m.n, m.inc ? "sí" : "no", m.v.estado_texto]);
  const celda = (x: string | number) => { const s = String(x); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "\ufeff" + L.map((r) => r.map(celda).join(";")).join("\r\n");
}

/* ---------- changes: each returns a changed copy (the store keeps the old one for «Deshacer») ---------- */
const conVenta = (S: PanelSnapshot, casoId: string, f: (v: Venta) => Venta): PanelSnapshot => ({ ...S, ventas: S.ventas.map((v) => (v.caso_id === casoId ? f(v) : v)) });

/** `dia` = the day the profit was shared out; `null` takes it back. */
export const marcarRepartida = (S: PanelSnapshot, casoId: string, dia: Iso | null) => conVenta(S, casoId, (v) => ({ ...v, repartida_el: dia }));
/** The net amount the client's purchase order says; `null` takes it back. The sale's own figures are not recalculated. */
export const anotarOc = (S: PanelSnapshot, casoId: string, neto: number | null, motivo: string) =>
  conVenta(S, casoId, (v) => ({ ...v, monto_oc: neto === null ? null : { neto, motivo, antes: v.monto_oc?.antes ?? v.venta.neto } }));
/** The client paid the financing company (`pago`), or «no sabemos» again (`null`). Moves the sale between groups by itself. */
export const clienteYaPago = (S: PanelSnapshot, factura: number, pago: { fecha: Iso; monto: number } | null): PanelSnapshot => ({
  ...S, financiamientos: { ...S.financiamientos, items: S.financiamientos.items.map((i) => (i.factura === factura ? { ...i, cliente_pago_a_la_factora: pago } : i)) },
});

/** Cessions of sales before 1 Dec: they have no row in the table, only this block. */
export function financiadasAnteriores(S: PanelSnapshot): Financiamiento[] {
  return S.financiamientos.items.filter((i) => i.venta_anterior === true || (i.venta_anterior == null && !S.ventas.some((v) => mismaVenta(v, i)))) ;
}
