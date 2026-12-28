/**
 * The calendar column's logic, kept apart from the markup so it can be tested: the company-cash line,
 * who pays what, where a row goes and which «Registrar» preset it opens. Port of proto/screens/calendario.js.
 * Nothing is stored: everything is derived from the snapshot each time.
 */
import type { CalendarioEvento, MovimientoCaja, PanelSnapshot, RegistrarPreset, Venta } from "../snapshot/types";

/** Fields the real data carries on top of the typed ones (see the report: the snapshot types should name them). */
export type Ev = CalendarioEvento & { monto_nota?: string | null; fecha_supuesta?: boolean | string | null };
type CajaRow = MovimientoCaja & { nuevo?: boolean };

/** The preset shape the registrar reads: the contract's four fields plus the three the prototype's sheet also took. */

const DAY = 86_400_000;
const U = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
export const diffDays = (a: string, b: string) => Math.round((U(b) - U(a)) / DAY);
export const addDays = (iso: string, n: number) => new Date(U(iso) + n * DAY).toISOString().slice(0, 10);
/** Monday = 0. */
export const dow = (iso: string) => (new Date(U(iso)).getUTCDay() + 6) % 7;

export const keyOf = (e: Ev) => e.id || [e.fecha, e.tipo, e.monto, e.texto].join("|");
const TAX = /^(f29|cuota_convenio|giro|iva_importacion)/;
export const isTax = (e: Ev) => TAX.test(e.tipo || "");
export const isMoney = (e: Ev) => e.direccion === "entra" || e.direccion === "sale";

/** Who pays an outflow: the data says it (`paga`); if the field is missing, imports are Sebastián's. */
export function payer(e: Ev): "sebastian" | "empresa" | null {
  if (e.direccion !== "sale") return null;
  if (e.paga === "sebastian" || e.paga === "empresa") return e.paga;
  return /^importacion/.test(e.tipo || "") || e.tipo === "iva_importacion" ? "sebastian" : "empresa";
}
/** Moves the company account (client payments in, F29 / Tesorería out); Sebastián's own money does not. */
export const isCompany = (e: Ev) => isMoney(e) && payer(e) !== "sebastian";

/** Rows of the bank account registered in this session (`nuevo`): what was entered since the bank reading. */
export function sessionNet(S: PanelSnapshot): number {
  return (S.movimientos.caja as CajaRow[]).reduce((s, c) => (c.nuevo ? s + (c.entra || 0) - (c.sale || 0) : s), 0);
}

export interface Bank { clp: number; fecha: string; detalle: string; fuente: string; nota?: string }
export interface SebItem { fecha: string | null; monto: number; texto: string; estimado: boolean }

export interface CalModel {
  today: string;
  last: string;
  n: number;
  bank: Bank | null;
  session: number;
  /** Today's company cash: bank (or the snapshot's opening cash) plus what was registered this session. */
  open: number;
  dated: Ev[];
  undated: Ev[];
  late: Ev[];
  /** Company-account dates with no amount yet: not in the line. */
  noAmount: Ev[];
  /** Company cash at the end of each day 0..n, and whether it already leans on an estimate. */
  bal: number[];
  est: boolean[];
  firstEst: number | undefined;
  after: Map<string, { bal: number; est: boolean }>;
  byDay: Map<string, Ev[]>;
  /** First day below zero / lowest day (index); -1 when it never goes below zero. */
  negI: number;
  lowI: number;
  negKey: string | null;
  seb: { total: number; sinDia: number; items: SebItem[]; nota?: string };
}

export function buildModel(S: PanelSnapshot): CalModel {
  const c = S.calendario;
  const today = c.hoy;
  const last = c.hasta;
  const n = Math.max(diffDays(today, last), 1);
  const rb = S.movimientos.resumen.saldo_banco_real;
  const bank: Bank | null = rb ? { clp: rb.clp, fecha: rb.fecha, detalle: rb.detalle, fuente: rb.fuente } : null;
  const session = sessionNet(S);
  const open = (bank ? bank.clp : c.caja_empresa.inicial) + session;
  const dated = (c.eventos as Ev[])
    .filter((e) => e.fecha && e.fecha >= today && e.fecha <= last)
    .sort((a, b) => (a.fecha! < b.fecha! ? -1 : a.fecha! > b.fecha! ? 1 : (a.direccion === "entra" ? 0 : 1) - (b.direccion === "entra" ? 0 : 1)));
  const moves = dated.filter((e) => isCompany(e) && typeof e.monto === "number");
  const byDay = new Map<string, Ev[]>();
  dated.forEach((e) => byDay.set(e.fecha!, [...(byDay.get(e.fecha!) ?? []), e]));
  const bal: number[] = [];
  const est: boolean[] = [];
  const after = new Map<string, { bal: number; est: boolean }>();
  let k = 0, b = open, flag = false, firstEst: number | undefined, negKey: string | null = null;
  for (let i = 0; i <= n; i++) {
    const day = addDays(today, i);
    while (k < moves.length && moves[k].fecha! <= day) {
      const m = moves[k++], was = b;
      b += m.direccion === "entra" ? (m.monto ?? 0) : -(m.monto ?? 0);
      if (m.estimado) { flag = true; if (firstEst === undefined) firstEst = i; }
      after.set(keyOf(m), { bal: b, est: flag });
      if (negKey === null && was >= 0 && b < 0) negKey = keyOf(m);
    }
    bal.push(b);
    est.push(flag);
  }
  let negI = -1, lowI = 0;
  bal.forEach((v, j) => { if (negI < 0 && v < 0) negI = j; if (v < bal[lowI]) lowI = j; });
  const undated = c.sin_fecha as Ev[];
  const ap = c.aporte_sebastian;
  const items: SebItem[] = (ap?.items ?? [])
    .map((x) => ({ fecha: x.fecha, monto: x.monto, texto: x.texto, estimado: x.estimado }))
    .sort((a, z) => ((a.fecha ?? "9") < (z.fecha ?? "9") ? -1 : 1));
  const dsum = items.filter((x) => x.fecha).reduce((s, x) => s + x.monto, 0);
  const usum = items.filter((x) => !x.fecha).reduce((s, x) => s + x.monto, 0);
  return {
    today, last, n, bank, session, open, dated, undated, bal, est, firstEst, after, byDay, negI, lowI, negKey,
    // a giro already covered by a payment agreement is not late: its instalments sit on their own dates
    late: (c.atrasados as Ev[]).filter((e) => !/^giro_en_convenio/.test(e.tipo || "") && !/cubierto por|ya está incluida/i.test(e.texto || "")),
    noAmount: dated.filter((e) => isCompany(e) && e.monto == null),
    seb: { total: typeof ap?.total_con_fecha === "number" ? ap.total_con_fecha : dsum, sinDia: usum, items, nota: ap?.nota },
  };
}

/** The scale of the line: the whole 90 days, but a very large payment far out is clipped (and marked) so the early days stay readable. */
export function lineScale(m: CalModel): { lo: number; hi: number; clipped: boolean; peak: number; peakI: number } {
  const win = Math.min(m.n, Math.max(m.lowI, 30));
  const hiWin = Math.max(0, ...m.bal.slice(0, win + 1));
  const hiAll = Math.max(0, ...m.bal);
  const clipped = hiAll > hiWin * 1.6;
  return { lo: Math.min(0, ...m.bal), hi: clipped ? hiWin : hiAll, clipped, peak: hiAll, peakI: m.bal.indexOf(hiAll) };
}

// ── rows ────────────────────────────────────────────────────────────────────────

export function saleOf(e: Ev, ventas: Venta[]): Venta | null {
  if (!e.caso) return null;
  return ventas.find((v) => v.id === e.caso || v.caso_id.startsWith(e.caso!)) ?? null;
}

export type Dest = { tab: "ventas"; id: string } | { tab: "impuestos" | "papeles" | "movimientos" } | null;
export function destOf(e: Ev, ventas: Venta[]): Dest {
  const v = saleOf(e, ventas), t = e.tipo || "";
  if (v) return { tab: "ventas", id: v.caso_id };
  if (isTax(e)) return { tab: "impuestos" };
  if (t === "envio_proveedor") return null;
  return { tab: /factura|factoring|importacion/.test(t) ? "papeles" : "movimientos" };
}

/** What «+» opens in the registrar; `null` = nothing for us to register (financing due dates, informative rows). */
export function presetOf(e: Ev, ventas: Venta[], today: string): RegistrarPreset | null {
  const v = saleOf(e, ventas), t = e.tipo || "";
  if (t === "retencion_por_liberar") return null; // the financing company releases it: it is recorded on the invoice («Liberar retención»), not as a client payment
  const base: RegistrarPreset = { fecha: e.fecha ?? today };
  if (e.monto != null) base.monto = e.monto;
  if (e.direccion === "entra") {
    const p: RegistrarPreset = { ...base, tipo: "cobro" };
    if (v) p.ventaId = v.caso_id;
    const f = t === "factura" ? /factura (\d+)/.exec(e.texto || "") : null;
    if (f) p.factura = f[1];
    return p;
  }
  if (payer(e) === "sebastian") return { ...base, tipo: "pago_proveedor", socio: "sebastian", ...(e.pedido?.id ? { pedidoId: e.pedido.id } : {}) };
  // the overdue giro with no payment agreement has no sheet of its own: it is a tax payment too
  if (/^(f29|cuota_convenio_tgr|giro_vencido)$/.test(t)) return { ...base, tipo: "impuesto", eventoId: e.id };
  return null;
}

/** Whose money an incoming payment is: share collected of the sale × (half each; IVA + PPM; the rest is capital back to Sebastián). */
export function splitOf(e: Ev, ventas: Venta[]): { tatiana: number; sebastian: number; capital: number; impuestos: number } | null {
  const v = saleOf(e, ventas);
  if (!v || e.direccion !== "entra" || e.tipo === "retencion_por_liberar" || !e.monto || !v.venta.total_con_iva) return null;
  const share = e.monto / v.venta.total_con_iva;
  if (v.mitad_cada_uno.tatiana === null || v.mitad_cada_uno.sebastian === null) return null; // no profit yet: nothing to split
  const tatiana = v.mitad_cada_uno.tatiana * share, sebastian = v.mitad_cada_uno.sebastian * share;
  const impuestos = (v.venta.iva + v.costo.ppm_neto) * share;
  const capital = e.monto - tatiana - sebastian - impuestos;
  return capital < -1 ? null : { tatiana, sebastian, capital: Math.max(capital, 0), impuestos };
}

/** The date was assumed, not read from a document. */
export const dateAssumed = (e: Ev) => !!e.fecha_supuesta || /fecha supuesta/i.test(e.texto || "");

// ── lists ───────────────────────────────────────────────────────────────────────

export interface Filters { entra: boolean; sale: boolean; imp: boolean }
/** Informative rows always show; money rows follow the chips (taxes have their own chip). */
export function visible(e: Ev, f: Filters): boolean {
  if (!isMoney(e)) return true;
  return isTax(e) ? f.imp : e.direccion === "entra" ? f.entra : f.sale;
}

/** Monday of each week that holds a visible dated row, in order. */
export function weeksOf(rows: Ev[]): Array<{ start: string; rows: Ev[] }> {
  const out: Array<{ start: string; rows: Ev[] }> = [];
  for (const e of rows) {
    const start = addDays(e.fecha!, -dow(e.fecha!));
    const w = out.find((x) => x.start === start);
    if (w) w.rows.push(e); else out.push({ start, rows: [e] });
  }
  return out;
}

/** The weeks (Monday first) of month `ym` as days; `null` pads the first and last week. */
export function monthWeeks(ym: string): Array<Array<string | null>> {
  const first = `${ym}-01`;
  const [y, mo] = ym.split("-").map(Number) as [number, number];
  const len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells: Array<string | null> = Array(dow(first)).fill(null);
  for (let d = 1; d <= len; d++) cells.push(`${ym}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
