/**
 * The Movimientos model: every movement as ONE row (a cash row and a partner row that say the same thing are
 * joined), and the edits on them — change the date or the amount, confirm, attach a file name, remove. Each edit is
 * a pure function `(S, key, …) → new snapshot | null` (null = refused), so the store's `apply` gives «Deshacer».
 * Port of the prototype's `FinMov` (registrar.js) and of the row list of `movimientos.js`.
 */
import { clp } from "../../nueva/plataCalc";
import { aplicarEfecto, anotar, insertarCaja, mv, NOMBRE, recalcularSaldo, ventaDe, type CajaFila, type Efecto, type SocioFila, type Tr } from "../registrar/efectos";
import { efectoVenta, meter, ROTULO, type Form } from "../registrar/modelo";
import type { Iso, PanelSnapshot, RegistrarTipo, Socio } from "../snapshot/types";

export interface Unidad {
  /** Stable key (survives edits of other rows). */
  key: string;
  kind: RegistrarTipo;
  label: string;
  fecha: Iso;
  texto: string;
  full: string;
  long: boolean;
  antes: boolean;
  who: string | null;
  monto: number;
  cajaRow: CajaFila | null;
  socioRow: SocioFila | null;
  nuevo: boolean;
  entra: number;
  sale: number;
  saldo: number | null;
  /** A partner paid a supplier directly: it never passes through the company account. */
  fuera: boolean;
  /** The case UUID of the sale, when the movement belongs to one. */
  ventaId: string | null;
  ord: number;
  estado: "por_confirmar" | "confirmada" | "registrado";
  confirma: Socio | null;
  comprobante: boolean | null;
  archivo: string | null;
  editMonto: boolean;
  canRemove: boolean;
}

const KIND_C: Record<string, RegistrarTipo> = { invoice_payment: "cobro", advance: "cobro", cession: "factoring", order: "pago_proveedor", purchase: "pago_proveedor", expense: "gasto", transfer_in: "entrega", tax: "impuesto" };
const kindDeCaja = (c: CajaFila): RegistrarTipo => c.kind ?? (c.tipo === "transfer_out" ? (/^(Retiro|Adelanto)/.test(c.texto) ? "adelanto" : "devolucion") : KIND_C[c.tipo] ?? "gasto");
const kindDeSocio = (r: SocioFila): RegistrarTipo => r.kind ?? (r.tipo === "retiro" ? "adelanto" : r.tipo === "te_volvio" ? "devolucion" : r.pagado_a === "proveedor" ? "pago_proveedor" : "entrega");

/** The words rows from the books and older rows use, said with this product's words (display only). */
export const palabras = (t: string | null | undefined): string =>
  String(t ?? "").replace(/^Pago a Sebastián/, "Devolución a Sebastián").replace(/^Retiro de Tatiana/, "Adelanto de Tatiana").replace(/^Factoring factura/, "Financiamiento de factura").replace(/US\$\s?(\d+)\.(\d\d)\b/g, (_m, a: string, c: string) => `US$\u00a0${a.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${c}`);

function ventaDeFila(S: PanelSnapshot, c: CajaFila): string | null {
  if (c.ventaId) return c.ventaId;
  const m = /factura (\d+)/.exec(c.texto ?? "");
  if (m) { const v = S.ventas.find((x) => x.facturas.some((f) => String(f.folio) === m[1])); if (v) return v.caso_id; }
  if (c.tipo === "advance") { const n = c.texto.replace(/^Anticipo · /, "").toLowerCase(); const v = S.ventas.find((x) => x.cliente.toLowerCase().startsWith(n)); if (v) return v.caso_id; }
  return null;
}

/** The partner counters a partner row moves (null when it does not count: removed, or from before the start). */
export function trDe(r: SocioFila | null): Tr | null {
  if (!r || r.estado === "quitada" || r.antes_del_inicio) return null;
  const m = { retiro: ["tatiana", "adelanto_tomado"], te_volvio: ["sebastian", "devuelto"], entrega: ["sebastian", "capital_puesto"], aporte: ["sebastian", "capital_puesto"] }[r.tipo] as [Socio, Tr["k"]];
  return { who: m[0], k: m[1], monto: r.monto, por: r.estado === "por_confirmar", sin: !r.comprobante };
}

/** Every movement as the screen sees it: cash rows, plus partner rows that never touch the cash. Order = cash order, then the rest. */
export function unidades(S: PanelSnapshot): Unidad[] {
  const Mv = S.movimientos;
  const soc = Mv.socios.filter((r) => r.estado !== "quitada") as SocioFila[];
  const usadas = new Set<SocioFila>();
  const tomar = (pred: (r: SocioFila) => boolean): SocioFila | null => {
    const r = soc.find((x) => !usadas.has(x) && pred(x));
    if (r) usadas.add(r);
    return r ?? null;
  };
  const vistas = new Map<string, number>();
  const mk = (c: CajaFila | null, s: SocioFila | null, k: RegistrarTipo, ord: number): Unidad => {
    const row = (c ?? s) as CajaFila | SocioFila;
    const monto = s ? s.monto : (c as CajaFila).entra || (c as CajaFila).sale;
    const who = s ? NOMBRE[s.socio] : c?.who ? NOMBRE[c.who] : c?.tipo === "expense" ? "Tatiana" : null;
    const t = palabras(c ? c.texto : s?.notas);
    const base = `${row.nid ?? (row as SocioFila).id ?? ""}|${row.fecha}|${monto}|${k}`;
    const dup = vistas.get(base) ?? 0;
    vistas.set(base, dup + 1);
    return {
      key: `${base}|${dup}`, kind: k, label: ROTULO[k], fecha: row.fecha, texto: t.length > 84 ? `${t.slice(0, 82).replace(/[ ,.:;]+$/, "")}…` : t, long: t.length > 84, full: palabras(s && c ? s.notas : t),
      antes: !!s?.antes_del_inicio, who, monto, cajaRow: c, socioRow: s, nuevo: !!row.nuevo, entra: c ? c.entra : 0, sale: c ? c.sale : monto, saldo: c ? c.saldo_corrido : null, fuera: !c,
      ventaId: c ? ventaDeFila(S, c) : s?.ventaId ?? null, ord,
      estado: s ? (s.estado === "confirmada" ? "confirmada" : "por_confirmar") : "registrado",
      // Rule (estudio/05 #31): a new row is confirmed by the OTHER partner than the one who typed it; a row from the books by the partner it concerns the other way round (an entrega → Tatiana, an adelanto or devolución → Sebastián).
      confirma: s ? s.confirma ?? (s.tipo === "entrega" ? "tatiana" : "sebastian") : null,
      comprobante: s ? !!s.comprobante : c?.nuevo ? !!c.comprobante : null, archivo: row.archivo ?? null,
      editMonto: k !== "factoring" && !(c && c.tipo === "purchase") && (k !== "cobro" || (!!c && /^(advance|invoice_payment)$/.test(c.tipo))), canRemove: !(k === "factoring" && !row.nuevo),
    };
  };
  const out = (Mv.caja as CajaFila[]).map((c, i) => {
    const k = kindDeCaja(c);
    let s: SocioFila | null = null;
    if (c.tipo.startsWith("transfer")) s = tomar((r) => (c.nid ? r.nid === c.nid : r.fecha === c.fecha && r.monto === (c.entra || c.sale) && ((k === "entrega" && r.tipo === "entrega" && r.pagado_a === "empresa") || (k === "adelanto" && r.tipo === "retiro") || (k === "devolucion" && r.tipo === "te_volvio"))));
    return mk(c, s, k, i);
  });
  soc.forEach((r, j) => { if (!usadas.has(r)) out.push(mk(null, r, kindDeSocio(r), 1000 + j)); });
  return out;
}

const dia = (f: string) => f.split("-").reverse().join("-");
const hallar = (S: PanelSnapshot, key: string): Unidad | null => unidades(S).find((u) => u.key === key) ?? null;

/** Takes a movement out of the (cloned) snapshot: the same effect it had, reversed. */
function sacar(S: PanelSnapshot, u: Unidad): void {
  const c = u.cajaRow;
  const m = mv(S);
  const nid = (u.cajaRow ?? u.socioRow)?.nid;
  const fx = nid ? m.efectos?.[nid] : undefined;
  const ef: Partial<Efecto> = { caja: c ? c.entra - c.sale : 0, tr: trDe(u.socioRow) };
  if (fx) { ef.v = fx.v; ef.cal = fx.cal; ef.fin = fx.fin; ef.gasto = fx.gasto; }
  else {
    if (u.kind === "gasto" && c && !u.antes) { const h = Math.round((c.conFactura ? Math.round(u.monto / 1.19) : u.monto) / 2); ef.gasto = { t: h, s: h, base: 0 }; }
    if (u.kind === "cobro" && u.ventaId && c) {
      const v = ventaDe(S, u.ventaId);
      const mm = /factura (\d+)/.exec(c.texto);
      const r = v && efectoVenta(v, u.monto, 0, v.cobrado_en_dic_con_iva - u.monto);
      if (r && !("bad" in r)) {
        r.pago = { fecha: u.fecha, monto_con_iva: u.monto, tipo: "", factura: null, fuente: "" };
        if (mm) r.fac = { folio: Number(mm[1]), pag: u.monto, ds: -u.monto, ceder: false };
        ef.v = r;
      }
    }
  }
  aplicarEfecto(S, ef, -1);
  if (c) S.movimientos.caja.splice(S.movimientos.caja.indexOf(c), 1);
  if (u.socioRow) S.movimientos.socios.splice(S.movimientos.socios.indexOf(u.socioRow), 1);
  if (nid && m.efectos) { delete m.efectos[nid]; if (!Object.keys(m.efectos).length) delete m.efectos; }
  recalcularSaldo(S);
}

/** Changes the counters of a partner row after the row itself changed (`antes` = what it counted as). */
const reponerTr = (S: PanelSnapshot, antes: Tr | null, u: Unidad): void => { aplicarEfecto(S, { tr: antes }, -1); aplicarEfecto(S, { tr: trDe(u.socioRow) }, 1); };

export function quitar(S: PanelSnapshot, key: string, hora = ""): PanelSnapshot | null {
  const N = structuredClone(S);
  const u = hallar(N, key);
  if (!u || !u.canRemove) return null;
  sacar(N, u);
  anotar(N, `Quitado: ${u.label} de ${clp(u.monto)} del ${dia(u.fecha)}`, hora);
  return N;
}

export function editarFecha(S: PanelSnapshot, key: string, nf: Iso, hora = ""): PanelSnapshot | null {
  if (!/^\d{4}-\d\d-\d\d$/.test(nf) || nf > S.meta.fecha_datos) return null;
  const N = structuredClone(S);
  const u = hallar(N, key);
  if (!u) return null;
  if (nf === u.fecha) return S;
  const antes = trDe(u.socioRow);
  const nid = (u.cajaRow ?? u.socioRow)?.nid;
  const fx = nid ? mv(N).efectos?.[nid] : undefined;
  if (fx?.f) (fx.f as Form).fecha = nf;
  const c = u.cajaRow;
  if (c) { N.movimientos.caja.splice(N.movimientos.caja.indexOf(c), 1); c.fecha = nf; insertarCaja(N, c); }
  const r = u.socioRow;
  if (r) {
    const cruza = (u.fecha < N.meta.inicio_cuentas) !== (nf < N.meta.inicio_cuentas);
    r.fecha = nf;
    if (cruza) { r.antes_del_inicio = nf < N.meta.inicio_cuentas; r.cuenta_en_las_cifras = !r.antes_del_inicio; }
  }
  reponerTr(N, antes, u);
  recalcularSaldo(N);
  anotar(N, `Fecha cambiada: ${u.label} del ${dia(u.fecha)} al ${dia(nf)}`, hora);
  return N;
}

/**
 * New amount. A movement entered in this session is taken out and entered again with the new amount (every effect
 * is recomputed); a client payment that came with the data moves by the difference only (the sale's share, the invoice, the cash).
 */
export function editarMonto(S: PanelSnapshot, key: string, nm: number, hora = ""): PanelSnapshot | null {
  const N = structuredClone(S);
  const u = hallar(N, key);
  if (!u || !(nm > 0) || nm === u.monto || !u.editMonto) return null;
  const nid = (u.cajaRow ?? u.socioRow)?.nid;
  const fx = nid ? mv(N).efectos?.[nid] : undefined;
  const texto = `Monto cambiado: ${u.label} de ${clp(u.monto)} a ${clp(nm)}`;
  if (fx?.f) {
    const f = structuredClone(fx.f as Form);
    sacar(N, u);
    meter(N, { ...f, monto: nm, nid });
    anotar(N, texto, hora);
    return N;
  }
  const antes = trDe(u.socioRow);
  const c = u.cajaRow;
  const dm = nm - u.monto;
  if (u.kind === "cobro" && u.ventaId && c) {
    const v = ventaDe(N, u.ventaId);
    const mm = /factura (\d+)/.exec(c.texto);
    const a = Math.abs(dm);
    const r = v && (dm > 0 ? efectoVenta(v, a, 0) : efectoVenta(v, a, 0, v.cobrado_en_dic_con_iva - a));
    if (v && r && !("bad" in r)) {
      if (mm) r.fac = { folio: Number(mm[1]), pag: a, ds: -a, ceder: false };
      aplicarEfecto(N, { caja: a, v: r }, dm > 0 ? 1 : -1);
      v.pagos.forEach((x) => { if (x.fecha === u.fecha && x.monto_con_iva === u.monto) x.monto_con_iva = nm; });
      c.entra = nm; c.monto = nm;
      recalcularSaldo(N);
      anotar(N, texto, hora);
      return N;
    }
  }
  if (c) {
    N.movimientos.resumen.saldo_caja_en_la_base += c.entra ? dm : -dm;
    if (c.entra) c.entra = nm; else c.sale = nm;
    c.monto = nm;
    if (u.kind === "gasto" && !u.antes) {
      const h0 = Math.round((c.conFactura ? Math.round(u.monto / 1.19) : u.monto) / 2);
      const h1 = Math.round((c.conFactura ? Math.round(nm / 1.19) : nm) / 2);
      aplicarEfecto(N, { gasto: { t: h1 - h0, s: h1 - h0, base: 0 } }, 1);
    }
  }
  if (u.socioRow) u.socioRow.monto = nm;
  reponerTr(N, antes, u);
  recalcularSaldo(N);
  anotar(N, texto, hora);
  return N;
}

const puedeConfirmar = (u: Unidad, me: Socio) => u.estado === "por_confirmar" && u.confirma === me && !!u.socioRow;
function confirmarEn(S: PanelSnapshot, u: Unidad, me: Socio): void {
  const r = u.socioRow as SocioFila;
  const antes = trDe(r);
  r.estado = "confirmada"; r.confirmado = true; r.confirmado_el = S.meta.fecha_datos; r.confirmado_por = me;
  aplicarEfecto(S, { tr: antes }, -1);
  aplicarEfecto(S, { tr: trDe(r) }, 1);
}

/** Only the person the movement waits for can confirm it (the other partner, never who typed it). */
export function confirmar(S: PanelSnapshot, key: string, me: Socio, hora = ""): PanelSnapshot | null {
  const N = structuredClone(S);
  const u = hallar(N, key);
  if (!u || !puedeConfirmar(u, me)) return null;
  confirmarEn(N, u, me);
  anotar(N, `Confirmado por ${NOMBRE[me]}: ${u.label} de ${clp(u.monto)}`, hora);
  return N;
}

/** How many movements `me` has to confirm. */
export const pendientesDe = (S: PanelSnapshot, me: Socio): number => unidades(S).filter((u) => puedeConfirmar(u, me)).length;

export function confirmarTodas(S: PanelSnapshot, me: Socio, hora = ""): PanelSnapshot | null {
  const N = structuredClone(S);
  const L = unidades(N).filter((u) => puedeConfirmar(u, me));
  if (!L.length) return null;
  L.forEach((u) => confirmarEn(N, u, me));
  anotar(N, `Confirmado por ${NOMBRE[me]}: ${L.length} ${L.length === 1 ? "movimiento" : "movimientos"}`, hora);
  return N;
}

/** Attach a receipt: only its file name is kept (nothing is uploaded here). */
export function adjuntar(S: PanelSnapshot, key: string, nombre: string, hora = ""): PanelSnapshot | null {
  const N = structuredClone(S);
  const u = hallar(N, key);
  if (!u || !nombre) return null;
  const antes = trDe(u.socioRow);
  for (const r of [u.socioRow, u.cajaRow]) if (r) { r.comprobante = true; r.archivo = nombre; }
  reponerTr(N, antes, u);
  anotar(N, `Comprobante adjuntado: ${nombre}`, hora);
  return N;
}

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
  const hay = [u.label, u.texto, u.full, u.who ?? "", v?.cliente ?? "", u.fecha, dia(u.fecha), String(u.monto), puntos(u.monto)].join(" ").toLowerCase();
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

/** The CSV of the rows shown, semicolon-separated with a BOM so Excel opens it with accents. */
export function csvDe(rows: Unidad[], S: PanelSnapshot): string {
  const L: Array<Array<string | number>> = [["Fecha", "Qué", "Detalle", "Quién", "Venta", "Entra", "Sale", "Caja después", "Estado", "Comprobante"]];
  for (const u of rows) {
    const v = ventaDe(S, u.ventaId);
    L.push([u.fecha, u.label, u.full, u.who ?? "", v?.cliente ?? "", u.fuera ? "" : u.entra || "", u.sale || "", u.fuera ? "fuera de la caja" : u.saldo ?? "", u.estado === "por_confirmar" ? "por confirmar" : u.estado === "confirmada" ? "confirmado" : "registrado", u.comprobante === false ? "sin comprobante" : u.comprobante ? "sí" : ""]);
  }
  const celda = (x: string | number) => { const s = String(x); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `\ufeff${L.map((r) => r.map(celda).join(";")).join("\r\n")}`;
}
