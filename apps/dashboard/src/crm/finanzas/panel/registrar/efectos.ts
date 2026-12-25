/**
 * What one registration changes in the snapshot, as DATA (an «efecto») that can be applied (+1) or reversed (−1).
 * Pure helpers over a snapshot the caller already cloned: `modelo.ts` clones, mutates the clone with these and
 * returns it, so the store's `apply` keeps «Deshacer» exact. Rules (prototype `registrar.js`, owner 12-24):
 * a client payment of share p gives each partner p × profit ÷ 2 (the cost share goes back to Sebastián as capital);
 * a company expense lowers the profit to split, half each; an adelanto lowers what Tatiana has left; a devolución
 * lowers what is owed to Sebastián; a transfer between partners counts at once, marked «por confirmar».
 */
import type { CalendarioEvento, Clp, DineroConfirmable, Iso, MovimientoCaja, MovimientoSocio, Movimientos, PanelSnapshot, Socio, Venta, Financiamiento, VentaPago } from "../snapshot/types";

export const NOMBRE: Record<Socio, string> = { tatiana: "Tatiana", sebastian: "Sebastián" };
export const otro = (w: Socio): Socio => (w === "tatiana" ? "sebastian" : "tatiana");

/** What the registrar keeps on the rows it creates besides the snapshot's own optional fields (`nuevo`, `kind`, `archivo` …). */
export interface Marca {
  nid?: string;
  registra?: Socio;
  /** The case UUID (`Venta.caso_id`). */
  ventaId?: string | null;
  who?: Socio | null;
  conFactura?: boolean;
}
export type CajaFila = MovimientoCaja & Marca;
export type SocioFila = MovimientoSocio & Marca;
export type VentaPagoX = VentaPago & { nid?: string };
export type FinanciamientoX = Financiamiento & { nid?: string; nuevo?: boolean };

export interface Tr { who: Socio; k: "capital_puesto" | "devuelto" | "adelanto_tomado"; monto: Clp; por: boolean; sin: boolean }
export interface EfV {
  caso: string;
  cob: Clp;
  desc: Clp;
  g: [number, number];
  s: [number, number];
  t: [number, number];
  dGan: number;
  Mc: Clp;
  pago?: VentaPagoX;
  fac?: { folio: number; pag: number; ds: number; ceder: boolean };
  linea?: { concepto: "factoring"; proveedor: string; neto: Clp; iva: Clp; con_iva: Clp; pagado_el: Iso; estimado: false; fuente: string; nid?: string };
}
export interface EfCal { removed: CalendarioEvento[]; added: CalendarioEvento[]; reduced: Array<{ id: string; by: Clp }>; at?: Record<string, number>; en?: Record<string, number> }
export interface Efecto { caja: Clp; gasto: { t: Clp; s: Clp; base: Clp } | null; tr: Tr | null; v: EfV | null; fin: FinanciamientoX | null; cal: EfCal }

/** The session bookkeeping on `movimientos`: what each registration changed (`efectos`) and a counter for new ids. */
export type MovX = Movimientos & { efectos?: Record<string, Pick<Efecto, "v" | "cal" | "fin" | "gasto"> & { f: unknown }>; _n?: number };
export const mv = (S: PanelSnapshot): MovX => S.movimientos as MovX;
export const ventaDe = (S: PanelSnapshot, casoId: string | null | undefined): Venta | null => (casoId ? S.ventas.find((v) => v.caso_id === casoId) ?? null : null);


/** The partner headlines that depend on the cash movements; recomputed after every effect. */
export function derivar(S: PanelSnapshot): void {
  const T = S.socios.tatiana;
  const B = S.socios.sebastian;
  T.queda_hoy.clp = T.mitad_cobrada.clp - T.adelanto_tomado.clp;
  T.queda_con_el_saldo.clp = T.mitad_cobrada.clp + T.mitad_por_cobrar.clp - T.adelanto_tomado.clp;
  B.le_debemos_hoy.clp = B.capital_puesto.clp + B.mitad_cobrada.clp - B.devuelto.clp;
  B.le_debemos_con_el_saldo.clp = B.le_debemos_hoy.clp + B.mitad_por_cobrar.clp;
  B.puso_menos_le_volvio.clp = B.capital_puesto.clp - B.devuelto.clp;
}

function aplicarTr(S: PanelSnapshot, t: Tr | null, sg: 1 | -1): void {
  if (!t) return;
  const R = S.movimientos.resumen;
  const o = (S.socios[t.who] as unknown as Record<string, DineroConfirmable>)[t.k];
  const a = sg * t.monto;
  o.clp += a;
  o.n += sg;
  if (t.por) o.por_confirmar += a; else o.confirmado += a;
  if (t.sin) o.n_sin_comprobante += sg;
  R.n_traspasos += sg;
  if (t.por) R.n_por_confirmar += sg; else R.n_confirmados += sg;
  if (t.sin) R.n_sin_comprobante += sg;
}

/** The calendar keeps events in three lists: dated, overdue and undated. An event leaves from, and returns to, the list it lives in. */
export const listasCalendario = (S: PanelSnapshot): CalendarioEvento[][] => [S.calendario.eventos, S.calendario.atrasados, S.calendario.sin_fecha];
export const todosLosEventos = (S: PanelSnapshot): CalendarioEvento[] => listasCalendario(S).flat();

function aplicarCal(S: PanelSnapshot, c: EfCal, sg: 1 | -1): void {
  const L = listasCalendario(S);
  c.at = c.at ?? {};
  c.en = c.en ?? {};
  for (const e of sg > 0 ? c.removed : c.added) {
    const li = L.findIndex((l) => l.some((x) => x.id === e.id));
    if (li < 0) continue;
    const i = L[li].findIndex((x) => x.id === e.id);
    if (sg > 0) { c.at[e.id] = i; c.en[e.id] = li; }
    L[li].splice(i, 1);
  }
  for (const e of sg > 0 ? c.added : c.removed) {
    if (todosLosEventos(S).some((x) => x.id === e.id)) continue;
    // back where it was; a new one goes into the dated list, in date order
    if (sg < 0) { const l = L[c.en[e.id] ?? 0]; l.splice(Math.min(c.at[e.id] ?? l.length, l.length), 0, structuredClone(e)); continue; }
    const E = L[0];
    let j = E.findIndex((x) => (x.fecha ?? "9999") > (e.fecha ?? "9999"));
    if (j < 0) j = E.length;
    E.splice(j, 0, structuredClone(e));
  }
  for (const r of c.reduced) {
    const e = todosLosEventos(S).find((x) => x.id === r.id);
    if (e && e.monto != null) e.monto -= sg * r.by;
  }
}

function aplicarV(S: PanelSnapshot, e: EfV, sg: 1 | -1): void {
  const v = ventaDe(S, e.caso);
  if (!v) return;
  v.cobrado_en_dic_con_iva += sg * e.cob;
  v.cobrado_total_con_iva += sg * e.cob;
  v.descuento_factoring += sg * e.desc;
  const den = v.venta.total_con_iva - v.descuento_factoring;
  v.por_cobrar_con_iva = Math.max(0, den - v.cobrado_total_con_iva);
  const ratio = den > 0 ? v.cobrado_en_dic_con_iva / den : 0;
  v.pct_cobrado = Math.round(ratio * 1000) / 10;
  (["tatiana", "sebastian"] as const).forEach((k, i) => {
    const p = v.por_socio[k];
    const s = S.socios[k];
    p.ganado += sg * e.g[i];
    p.con_el_saldo += sg * e.s[i];
    p.total += sg * e.t[i];
    s.mitad_cobrada.clp += sg * e.g[i];
    s.mitad_por_cobrar.clp += sg * e.s[i];
    v.mitad_cada_uno[k] += sg * e.t[i];
  });
  v.ganancia.neto += sg * e.dGan;
  const pago = e.pago;
  if (pago) {
    if (sg > 0) v.pagos.push({ ...pago });
    else {
      let i = v.pagos.length - 1;
      while (i >= 0 && !(pago.nid ? (v.pagos[i] as VentaPagoX).nid === pago.nid : v.pagos[i].fecha === pago.fecha && v.pagos[i].monto_con_iva === pago.monto_con_iva)) i--;
      if (i >= 0) v.pagos.splice(i, 1);
    }
  }
  const fac = e.fac;
  if (fac) {
    for (const f of [...v.facturas.filter((x) => x.folio === fac.folio), ...S.facturas.ventas.filter((x) => x.folio === fac.folio)]) {
      f.pagado += sg * fac.pag;
      f.saldo += sg * fac.ds;
      if (fac.ceder) f.cedida = sg > 0;
    }
  }
  const ln = e.linea;
  if (ln) {
    const C = v.costo;
    if (sg > 0) { C.lineas.push({ ...ln }); C.neto += ln.neto; }
    else { C.lineas = C.lineas.filter((l) => (l as { nid?: string }).nid !== ln.nid); C.neto -= ln.neto; }
  }
}

function aplicarFin(S: PanelSnapshot, it: FinanciamientoX, sg: 1 | -1): void {
  const F = S.financiamientos;
  if (sg > 0) F.items.push(structuredClone(it));
  else F.items = F.items.filter((x) => (x as FinanciamientoX).nid !== it.nid);
  F.totales.cedido += sg * it.monto_cedido_con_iva;
  F.totales.depositado += sg * it.depositado;
  F.totales.descuento_perdido += sg * it.descuento_perdido;
}

/** Applies (+1) or reverses (−1) one effect on `S`, which the caller owns (a clone). */
export function aplicarEfecto(S: PanelSnapshot, ef: Partial<Efecto>, sg: 1 | -1): void {
  S.movimientos.resumen.saldo_caja_en_la_base += sg * (ef.caja ?? 0);
  if (ef.gasto) {
    S.socios.tatiana.mitad_cobrada.clp -= sg * ef.gasto.t;
    S.socios.sebastian.mitad_cobrada.clp -= sg * ef.gasto.s;
  }
  aplicarTr(S, ef.tr ?? null, sg);
  if (ef.v) aplicarV(S, ef.v, sg);
  if (ef.fin) aplicarFin(S, ef.fin, sg);
  if (ef.cal) aplicarCal(S, ef.cal, sg);
  derivar(S);
}

/** Running balance of the bank column, in order. */
export function recalcularSaldo(S: PanelSnapshot): void {
  let s = 0;
  for (const c of S.movimientos.caja) { s += c.entra - c.sale; c.saldo_corrido = s; }
}
export function insertarCaja(S: PanelSnapshot, row: CajaFila): void {
  const A = S.movimientos.caja;
  let i = A.length;
  while (i > 0 && A[i - 1].fecha > row.fecha) i--;
  A.splice(i, 0, row);
}

export function anotar(S: PanelSnapshot, texto: string, hora = ""): void {
  const m = mv(S);
  m.historial = [{ hora, texto }, ...(m.historial ?? [])];
}
