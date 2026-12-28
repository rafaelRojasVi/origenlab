/**
 * The Movimientos model: every movement as ONE row (a cash row and a partner row that say the same thing are
 * joined), the filters, the search, the month totals of the rows shown and the CSV. It only READS the snapshot: what a
 * button saves is an `Accion` (`shell/acciones.ts`). Only a row that is a partner transfer has an id the API can change.
 */
import { nombreVenta } from "../kit/cliente";
import { plano } from "../kit/plano";
import { NOMBRE } from "../shell/acciones";
import { puedeConfirmar as puedeConfirmarFila, type Yo } from "../shell/yo";
import type { Doc, Iso, MovimientoCaja, MovimientoSocio, PanelSnapshot, RegistrarTipo, Socio, Sujeto } from "../snapshot/types";
import { ROTULO, ventaDe } from "../registrar/formulario";

export interface Unidad {
  /** Stable key (survives edits of other rows). */
  key: string;
  kind: RegistrarTipo;
  label: string;
  fecha: Iso;
  texto: string;
  full: string;
  long: boolean;
  /** The bank's own reference of the transfer (an id): shown only inside the folded detail, as «Referencia del banco». */
  referencia: string | null;
  antes: boolean;
  who: string | null;
  monto: number;
  cajaRow: MovimientoCaja | null;
  socioRow: MovimientoSocio | null;
  entra: number;
  sale: number;
  saldo: number | null;
  /** A partner paid a supplier directly: it never passes through the company account. */
  fuera: boolean;
  /** The case UUID of the sale, when the text of the movement names one of its invoices. */
  ventaId: string | null;
  ord: number;
  estado: "por_confirmar" | "confirmada" | "registrado";
  confirma: Socio | null;
  comprobante: boolean | null;
  archivo: string | null;
  /** The files of the row (the transfer's own, or the cash row's) and the row they hang on; `sujeto` is null when the row has no id to attach to. */
  docs: Doc[];
  sujeto: Sujeto | null;
  /** A partner transfer: the only kind of row the API can edit, remove or attach a receipt to from here. */
  editable: boolean;
}

const KIND_C: Record<string, RegistrarTipo> = { invoice_payment: "cobro", advance: "cobro", cession: "factoring", order: "pago_proveedor", purchase: "pago_proveedor", expense: "gasto", transfer_in: "entrega", tax: "impuesto" };
const kindDeCaja = (c: MovimientoCaja): RegistrarTipo => c.kind ?? (c.tipo === "transfer_out" ? (/^(Retiro|Adelanto)/.test(c.texto) ? "adelanto" : "devolucion") : KIND_C[c.tipo] ?? "gasto");
const kindDeSocio = (r: MovimientoSocio): RegistrarTipo => r.kind ?? (r.tipo === "retiro" ? "adelanto" : r.tipo === "te_volvio" ? "devolucion" : r.pagado_a === "proveedor" ? "pago_proveedor" : "entrega");

/** The words rows from the books and older rows use, said with this product's words (display only). */
export const palabras = (t: string | null | undefined): string =>
  String(t ?? "").replace(/^Pago a Sebastián/, "Devolución a Sebastián").replace(/^Retiro de Tatiana/, "Adelanto de Tatiana").replace(/^Factoring factura/, "Financiamiento de factura").replace(/US\$\s?(\d+)\.(\d\d)\b/g, (_m, a: string, c: string) => `US$\u00a0${a.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${c}`);

function ventaDeFila(S: PanelSnapshot, c: MovimientoCaja): string | null {
  const m = /factura (\d+)/.exec(c.texto ?? "");
  if (m) { const v = S.ventas.find((x) => x.facturas.some((f) => String(f.folio) === m[1])); if (v) return v.caso_id; }
  if (c.tipo === "advance") { const n = c.texto.replace(/^Anticipo · /, "").toLowerCase(); const v = S.ventas.find((x) => x.cliente.toLowerCase().startsWith(n)); if (v) return v.caso_id; }
  return null;
}

/** Every movement as the screen sees it: cash rows, plus partner rows that never touch the cash. Order = cash order, then the rest. */
export function unidades(S: PanelSnapshot): Unidad[] {
  const Mv = S.movimientos;
  const soc = Mv.socios.filter((r) => r.estado !== "quitada") as MovimientoSocio[];
  const usadas = new Set<MovimientoSocio>();
  const tomar = (pred: (r: MovimientoSocio) => boolean): MovimientoSocio | null => {
    const r = soc.find((x) => !usadas.has(x) && pred(x));
    if (r) usadas.add(r);
    return r ?? null;
  };
  const vistas = new Map<string, number>();
  const mk = (c: MovimientoCaja | null, s: MovimientoSocio | null, k: RegistrarTipo, ord: number): Unidad => {
    const row = (c ?? s) as MovimientoCaja | MovimientoSocio;
    const monto = s ? s.monto : (c as MovimientoCaja).entra || (c as MovimientoCaja).sale;
    const who = s ? NOMBRE[s.socio] : null;
    const crudo = palabras(c ? c.texto : s?.notas), pl = plano(crudo), t = pl.texto;
    const llana = plano(palabras(s && c ? s.notas : crudo));
    const base = `${s?.id ?? ""}|${row.fecha}|${monto}|${k}`;
    const dup = vistas.get(base) ?? 0;
    vistas.set(base, dup + 1);
    return {
      key: `${base}|${dup}`, kind: k, label: ROTULO[k], fecha: row.fecha, texto: t.length > 84 ? `${t.slice(0, 82).replace(/[ ,.:;]+$/, "")}…` : t, long: t.length > 84 || !!(pl.referencia ?? llana.referencia), referencia: pl.referencia ?? llana.referencia, full: llana.texto,
      antes: !!s?.antes_del_inicio, who, monto, cajaRow: c, socioRow: s, entra: c ? c.entra : 0, sale: c ? c.sale : monto, saldo: c ? c.saldo_corrido : null, fuera: !c,
      ventaId: c ? ventaDeFila(S, c) : null, ord,
      estado: s ? (s.estado === "confirmada" ? "confirmada" : "por_confirmar") : "registrado",
      // The API says who must confirm (`confirma`, the other partner); the old rule is only the fallback.
      confirma: s ? s.confirma ?? (s.tipo === "entrega" ? "tatiana" : "sebastian") : null,
      comprobante: s ? !!s.comprobante : null, archivo: row.archivo ?? null,
      docs: (s ? s.documents : c?.documents) ?? [], sujeto: s ? { tipo: "partner_transfer", id: s.id } : c?.sujeto ?? null,
      editable: !!s,
    };
  };
  const out = Mv.caja.map((c, i) => {
    const k = kindDeCaja(c);
    let s: MovimientoSocio | null = null;
    if (c.tipo.startsWith("transfer")) s = tomar((r) => (r.fecha === c.fecha && r.monto === (c.entra || c.sale) && ((k === "entrega" && r.tipo === "entrega" && r.pagado_a === "empresa") || (k === "adelanto" && r.tipo === "retiro") || (k === "devolucion" && r.tipo === "te_volvio"))));
    return mk(c, s, k, i);
  });
  soc.forEach((r, j) => { if (!usadas.has(r)) out.push(mk(null, r, kindDeSocio(r), 1000 + j)); });
  return out;
}

const dia = (f: string) => f.split("-").reverse().join("-");
/** The API's rule: anyone but the one who registered the transfer or edited it last. */
export const puedeConfirmar = (u: Unidad, yo: Pick<Yo, "id">): boolean => !!u.socioRow && puedeConfirmarFila(u.socioRow, yo);

/** How many movements the signed-in person can confirm. */
export const pendientesDe = (S: PanelSnapshot, yo: Pick<Yo, "id">): number => unidades(S).filter((u) => puedeConfirmar(u, yo)).length;
/** The partner transfers the signed-in person can confirm (their ids), oldest first. */
export const idsPorConfirmar = (S: PanelSnapshot, yo: Pick<Yo, "id">): string[] => unidades(S).filter((u) => puedeConfirmar(u, yo)).map((u) => (u.socioRow as MovimientoSocio).id);

// ---- the screen's list ----

export type ChipId = "todo" | "cobro" | "pago_proveedor" | "gasto" | "entrega" | "devolucion" | "adelanto" | "sin" | "por";
export const CHIPS: Array<{ id: ChipId; label: string; pred: (u: Unidad) => boolean }> = [
  { id: "todo", label: "Todo", pred: () => true },
  { id: "cobro", label: "Cobros", pred: (u) => u.kind === "cobro" || u.kind === "factoring" },
  { id: "pago_proveedor", label: "Pagos a proveedor", pred: (u) => u.kind === "pago_proveedor" },
  { id: "gasto", label: "Gastos", pred: (u) => u.kind === "gasto" },
  { id: "entrega", label: "Entregas", pred: (u) => u.kind === "entrega" },
  { id: "devolucion", label: "Devoluciones", pred: (u) => u.kind === "devolucion" },
  { id: "adelanto", label: "Adelantos", pred: (u) => u.kind === "adelanto" },
  { id: "sin", label: "Sin comprobante", pred: (u) => u.comprobante === false },
  { id: "por", label: "Por confirmar", pred: (u) => u.estado === "por_confirmar" },
];

const puntos = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
/** Every word of the search must appear in the movement's text, sale, date or amount. */
export function coincide(u: Unidad, S: PanelSnapshot, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const v = ventaDe(S, u.ventaId);
  const hay = [u.label, u.texto, u.full, u.who ?? "", v ? nombreVenta(S, v).buscar : "", u.referencia ?? "", u.fecha, dia(u.fecha), String(u.monto), puntos(u.monto)].join(" ").toLowerCase();
  return t.split(/\s+/).every((w) => hay.includes(w));
}

/** Rows to show: the filter and the search, newest first. */
export function filas(all: Unidad[], S: PanelSnapshot, chip: ChipId, q: string): Unidad[] {
  const pred = CHIPS.find((c) => c.id === chip)?.pred ?? (() => true);
  return all.filter((u) => pred(u) && coincide(u, S, q)).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.ord - a.ord));
}
export const conteos = (all: Unidad[], S: PanelSnapshot, q: string): Record<ChipId, number> =>
  Object.fromEntries(CHIPS.map((c) => [c.id, all.filter((u) => c.pred(u) && coincide(u, S, q)).length])) as Record<ChipId, number>;

export interface TotalMes { mes: string; n: number; entro: number; salio: number; fuera: number }
/** Month totals of the rows shown (what passed through the company account; what a partner paid directly is apart). */
export function totalesPorMes(rows: Unidad[]): TotalMes[] {
  const by = new Map<string, TotalMes>();
  for (const u of rows) {
    const m = u.fecha.slice(0, 7);
    const t = by.get(m) ?? { mes: m, n: 0, entro: 0, salio: 0, fuera: 0 };
    t.n += 1;
    if (u.fuera) t.fuera += u.sale; else { t.entro += u.entra; t.salio += u.sale; }
    by.set(m, t);
  }
  return [...by.values()].sort((a, b) => (a.mes < b.mes ? 1 : -1));
}

export interface MesDeMovimientos extends TotalMes { filas: Unidad[] }
/** The rows of each month (newest month first, rows keep their order) with the month's count and totals: the folds of the screen. */
export function porMes(rows: Unidad[]): MesDeMovimientos[] {
  const filas = new Map<string, Unidad[]>();
  for (const u of rows) { const m = u.fecha.slice(0, 7); (filas.get(m) ?? filas.set(m, []).get(m)!).push(u); }
  return totalesPorMes(rows).map((t) => ({ ...t, filas: filas.get(t.mes) ?? [] }));
}

/** The CSV of the rows shown, semicolon-separated with a BOM so Excel opens it with accents. */
export function csvDe(rows: Unidad[], S: PanelSnapshot): string {
  const L: Array<Array<string | number>> = [["Fecha", "Qué", "Detalle", "Quién", "Venta", "Entra", "Sale", "Caja después", "Estado", "Comprobante"]];
  for (const u of rows) {
    const v = ventaDe(S, u.ventaId);
    L.push([u.fecha, u.label, u.full, u.who ?? "", v ? nombreVenta(S, v).texto : "", u.fuera ? "" : u.entra || "", u.sale || "", u.fuera ? "fuera de la caja" : u.saldo ?? "", u.estado === "por_confirmar" ? "por confirmar" : u.estado === "confirmada" ? "confirmado" : "registrado", u.comprobante === false ? "sin comprobante" : u.comprobante ? "sí" : ""]);
  }
  const celda = (x: string | number) => { const s = String(x); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `\ufeff${L.map((r) => r.map(celda).join(";")).join("\r\n")}`;
}
