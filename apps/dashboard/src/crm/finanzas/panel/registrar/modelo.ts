/**
 * The model of «Registrar»: pure functions that apply each kind of registration to a snapshot and return the NEW
 * snapshot (the one passed in is never touched), so `apply(label, (S) => registrar(S, form))` keeps «Deshacer»
 * exact. Port of the prototype's `registrar.js` model; the rules are in `efectos.ts`.
 * `calcular` reads a form and says what would change; `registrar` does it; `previsualizar` is «Cómo queda».
 */
import { clp } from "../../nueva/plataCalc";
import type { CalendarioEvento, Clp, Iso, PanelSnapshot, RegistrarPreset, RegistrarTipo, Socio, Venta } from "../snapshot/types";
import { aplicarEfecto, anotar, insertarCaja, mv, NOMBRE, otro, recalcularSaldo, todosLosEventos, ventaDe, type CajaFila, type Efecto, type EfCal, type EfV, type SocioFila, type Tr } from "./efectos";

export { NOMBRE, otro } from "./efectos";

export const TIPOS: Array<{ id: RegistrarTipo; titulo: string; ayuda: string }> = [
  { id: "cobro", titulo: "Cobro", ayuda: "Un cliente nos pagó una factura, un anticipo o un saldo" },
  { id: "pago_proveedor", titulo: "Pago a proveedor", ayuda: "Ej.: Sebastián pagó un pedido a un proveedor" },
  { id: "gasto", titulo: "Gasto de la empresa", ayuda: "Ej.: arriendo, software, un envío" },
  { id: "entrega", titulo: "Entrega de Sebastián", ayuda: "Sebastián puso plata en la cuenta de la empresa" },
  { id: "devolucion", titulo: "Devolución a Sebastián", ayuda: "Le mandamos plata a Sebastián de lo que puso" },
  { id: "adelanto", titulo: "Adelanto de Tatiana", ayuda: "Tatiana sacó plata del banco a cuenta de su mitad" },
  { id: "factoring", titulo: "Financiamiento de factura (factoring)", ayuda: "Cedimos una factura y la financiera depositó lo cedido, menos su descuento" },
  { id: "impuesto", titulo: "Impuesto", ayuda: "Se pagó el F29 de un mes, un giro o una cuota de convenio" },
];
export const ROTULO: Record<RegistrarTipo, string> = { cobro: "Cobro", pago_proveedor: "Pago a proveedor", gasto: "Gasto", entrega: "Entrega", devolucion: "Devolución", adelanto: "Adelanto", factoring: "Financiamiento", impuesto: "Impuesto" };
export const CONCEPTOS = ["Arriendo", "Software", "Envío", "Aduana", "Otro"] as const;

export const REGLA: Record<RegistrarTipo, string> = {
  cobro: "Cada socio recibe fracción cobrada × ganancia ÷ 2, con la ganancia en neto. La fracción es lo recibido ÷ (venta con IVA − descuento del financiamiento). El costo de la fracción cobrada (capital, neto) es de Sebastián y se le manda con una devolución; el IVA no se reparte.",
  factoring: "El descuento del financiamiento es un costo de esa venta, exento de IVA: cada socio asume la mitad (por confirmar con los socios). Lo depositado se reparte como un cobro: fracción cobrada × ganancia ÷ 2.",
  pago_proveedor: "Lo que paga Sebastián es capital que se le debe: suma a «puso». Si paga Tatiana, sale de la caja. La ganancia de la venta no se recalcula aquí: el costo ya está en su estimación.",
  gasto: "El gasto baja una vez la ganancia a repartir y cada socio asume la mitad (por confirmar con los socios); nadie recibe un reembolso, porque sale de la plata de la empresa. Pagado por Sebastián suma a lo que puso; pagado por Tatiana sale de la caja. El IVA de una factura no es costo: va al F29.",
  entrega: "Lo que Sebastián pone entra a la caja y suma a «puso». La confirma la otra persona.",
  devolucion: "Lo que le mandamos a Sebastián sale de la caja y baja lo que se le debe de su capital. La confirma la otra persona.",
  adelanto: "Lo que Tatiana saca del banco es un adelanto de su mitad: baja lo que le queda por recibir. La confirma la otra persona.",
  impuesto: "Un impuesto sale de la caja. El IVA nunca se reparte entre los socios: no cambia la cuenta de nadie.",
};

export interface Form {
  tipo: RegistrarTipo;
  /** Who is typing it: the OTHER partner confirms a transfer. */
  me: Socio;
  fecha: Iso;
  monto: Clp;
  /** Case UUID of the sale, or "". */
  ventaId: string;
  /** Folio of the invoice (cobro / factoring), or "". */
  factura: string;
  pagoCon: Socio;
  proveedor: string;
  concepto: string;
  detalle: string;
  iva: "si" | "no";
  /** File name only: the prototype (and this first version) does not upload. */
  archivo: string;
  /** Calendar event id of the tax being paid, or "". */
  impEv: string;
  impLabel?: string;
  /** Why a preset could not be honoured (e.g. «ya está cedida»). */
  nota?: string;
  nid?: string;
  /** True once the person typed an amount: pre-fills stop overwriting it. */
  tocado?: boolean;
}

export interface Calculo {
  ef: Efecto;
  warn: string[];
  subs: string[];
  /** Why the figures cannot be computed; «elige …» means the person has not chosen yet. */
  noCalc: string | null;
  rows: { caja?: CajaFila; socio?: SocioFila };
  est?: boolean;
  capital?: Clp;
  sebHalf?: Clp;
  vend?: Venta;
  D?: Clp;
  sal?: Clp;
  gasto?: { t: Clp; s: Clp; base: Clp };
}

const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const hoyDe = (S: PanelSnapshot): Iso => S.meta.fecha_datos;

/** Sales that still have something to collect. */
export const ventasAbiertas = (S: PanelSnapshot): Venta[] => S.ventas.filter((v) => v.por_cobrar_con_iva > 0);
/** Invoices of a sale that a client can still pay us (not ceded, with a balance). */
export const facturasPagables = (v: Venta) => v.facturas.filter((f): f is typeof f & { folio: number } => f.folio != null && f.saldo > 0 && !f.cedida && v.por_cobrar_con_iva > 0);
export function cedibles(S: PanelSnapshot): Array<{ v: Venta; folio: number; sal: Clp }> {
  return S.ventas.flatMap((v) => facturasPagables(v).map((f) => ({ v, folio: f.folio, sal: Math.min(f.saldo, v.por_cobrar_con_iva) })));
}
const descuentoMedio = (S: PanelSnapshot): number => (S.financiamientos.totales.cedido ? S.financiamientos.totales.descuento_perdido / S.financiamientos.totales.cedido : 0);
/** Taxes still to pay, wherever the calendar keeps them (dated, overdue, or undated like an overdue giro with no agreement). */
export const eventosImpuesto = (S: PanelSnapshot): CalendarioEvento[] => todosLosEventos(S).filter((e) => e.direccion === "sale" && /^(f29|cuota_convenio|giro)/.test(e.tipo));
function facturaInfo(S: PanelSnapshot, folio: string | number): { v: Venta; cedida: boolean } | null {
  for (const v of S.ventas) { const f = v.facturas.find((x) => String(x.folio) === String(folio)); if (f) return { v, cedida: f.cedida }; }
  return null;
}

/** Costs a sale's own pages already know: which supplier to suggest for a «Pago a proveedor». */
export function proveedoresDe(S: PanelSnapshot): string[] {
  const L: string[] = [];
  const add = (x: string | null | undefined) => { if (x && !L.includes(x)) L.push(x); };
  S.ventas.forEach((v) => v.costo.lineas.forEach((l) => { if (l.concepto !== "importacion_estimada" && l.concepto !== "factoring") add(l.proveedor); }));
  S.facturas.compras.forEach((c) => add(c.proveedor));
  return L.slice(0, 60);
}

/** Sets the sale (and its invoice and amount) on a form, as the prototype's `pickVenta`. */
export function elegirVenta(S: PanelSnapshot, f: Form, v: Venta | null, p: RegistrarPreset = {}): Form {
  const g: Form = { ...f, ventaId: v ? v.caso_id : "", factura: "", nota: undefined };
  if (!v) return g;
  if (g.tipo === "cobro") {
    const pagables = facturasPagables(v);
    const nombrada = p.factura != null;
    const fac = nombrada ? pagables.find((x) => String(x.folio) === String(p.factura)) : pagables[0];
    if (nombrada && !fac) {
      const fi = facturaInfo(S, p.factura as number);
      g.nota = `La factura ${p.factura}${fi?.cedida ? " ya está cedida a la financiera: el cliente le paga a ella, no a nosotros." : " no tiene saldo por cobrar."}`;
    }
    g.factura = fac ? String(fac.folio) : "";
    if (!g.tocado) g.monto = fac ? Math.min(fac.saldo, v.por_cobrar_con_iva) : nombrada ? 0 : /^anticipo_50/.test(v.condiciones_pago ?? "") && !v.cobrado_total_con_iva ? Math.round(v.venta.total_con_iva / 2) : v.por_cobrar_con_iva;
  } else if (g.tipo === "pago_proveedor" && !g.proveedor) {
    const l = v.costo.lineas.find((x) => x.proveedor && x.concepto !== "importacion_estimada" && x.concepto !== "factoring");
    if (l) g.proveedor = l.proveedor;
  }
  return g;
}

/** The form a preset opens with: defaults from the preset, then from the snapshot (today, the open balance, the next unpaid invoice). */
export function formularioInicial(S: PanelSnapshot, tipo: RegistrarTipo, preset: RegistrarPreset, me: Socio): Form {
  const hoy = hoyDe(S);
  const f: Form = {
    tipo, me, fecha: preset.fecha && preset.fecha <= hoy ? preset.fecha : hoy, monto: preset.monto && preset.monto > 0 ? Math.round(preset.monto) : 0,
    ventaId: "", factura: "", pagoCon: preset.socio === "tatiana" || preset.socio === "sebastian" ? preset.socio : tipo === "gasto" ? "tatiana" : "sebastian",
    proveedor: "", concepto: "Otro", detalle: "", iva: "si", archivo: "", impEv: "", tocado: !!(preset.monto && preset.monto > 0),
  };
  const v = preset.ventaId ? ventaDe(S, preset.ventaId) : null;
  if (tipo === "cobro") return v ? elegirVenta(S, f, v, preset) : f;
  if (tipo === "pago_proveedor") return v ? elegirVenta(S, f, v, preset) : f;
  if (tipo === "gasto") return { ...f, ventaId: v ? v.caso_id : "" };
  if (tipo === "factoring") {
    const L = cedibles(S);
    const c = L.find((x) => (!preset.ventaId || x.v.caso_id === preset.ventaId) && (preset.factura == null || String(x.folio) === String(preset.factura))) ?? (preset.factura == null && !preset.ventaId ? L[0] : undefined);
    if (!c) {
      if (preset.factura == null) return f;
      const fi = facturaInfo(S, preset.factura);
      return { ...f, nota: !fi ? `No encuentro la factura ${preset.factura}.` : fi.cedida ? `La factura ${preset.factura} ya está cedida a la financiera: el cliente le paga a ella, no a nosotros, y no entra plata a nuestra cuenta. Aquí solo se anota una cesión nueva.` : `La factura ${preset.factura} no tiene saldo por ceder.` };
    }
    return { ...f, ventaId: c.v.caso_id, factura: String(c.folio), monto: f.tocado ? f.monto : Math.round(c.sal * (1 - descuentoMedio(S))) };
  }
  if (tipo === "impuesto") {
    const E = eventosImpuesto(S);
    let e = preset.eventoId ? E.find((x) => x.id === preset.eventoId) : undefined;
    let impLabel: string | undefined;
    if (!e && preset.giro != null) {
      e = E.find((x) => x.texto.includes(String(preset.giro)));
      if (!e) impLabel = `Giro ${preset.giro}`;
    }
    if (!e && preset.periodo) {
      const mes = MES[Number(String(preset.periodo).slice(5, 7)) - 1];
      e = E.find((x) => x.tipo === "f29" && !!mes && x.texto.toLowerCase().startsWith(`f29 de ${mes}`));
      if (!e && mes) impLabel = `F29 de ${mes}`;
    }
    if (!e && !impLabel && !preset.periodo && !preset.eventoId && preset.giro == null) e = E[0];
    return { ...f, impEv: e ? e.id : "", impLabel, monto: f.tocado || !e || !e.monto ? f.monto : e.monto };
  }
  return f;
}

/** `{tipo:'f29'}` is an alias of `impuesto`; a missing or unknown tipo means «show the eight choices». */
export function normalizarPreset(p: RegistrarPreset | null | undefined): RegistrarPreset | null {
  if (!p) return null;
  const q = { ...p };
  if ((q.tipo as string) === "f29") q.tipo = "impuesto";
  if (q.tipo && !TIPOS.some((t) => t.id === q.tipo)) delete q.tipo;
  return q;
}

/** The share of a payment each partner gets. D = new financing discount (a cost of the sale, free of IVA). `cob0` = collected before, when undoing. */
export function efectoVenta(v: Venta, M: Clp, D: Clp, cob0?: Clp): EfV | { bad: string } {
  const K = ["tatiana", "sebastian"] as const;
  const den1 = v.venta.total_con_iva - v.descuento_factoring - D;
  if (!(den1 > 0)) return { bad: "la venta no tiene saldo por cobrar" };
  const base = cob0 ?? v.cobrado_en_dic_con_iva;
  const Mc = cob0 != null ? M : Math.min(M, Math.max(0, den1 - base));
  const p1 = (base + Mc) / den1;
  const dT: [number, number] = [-Math.round(D / 2), -Math.round(D / 2)];
  const g: number[] = [];
  const s: number[] = [];
  const pT = v.por_socio.tatiana;
  const pS = v.por_socio.sebastian;
  for (let i = 0; i < 2; i++) {
    const p = v.por_socio[K[i]];
    if (p.total == null || p.ganado == null) return { bad: `a esta venta le falta la ganancia de ${NOMBRE[K[i]]}` };
    const tot = (pT.total != null && pS.total != null ? Math.round((pT.total + pS.total) / 2) : p.total) + dT[i];
    const pre = p.total - p.ganado - p.con_el_saldo;
    const g1 = Math.round(tot * p1);
    if (cob0 != null) {
      const d = g1 - Math.round(tot * (base / den1));
      g.push(d); s.push(-d);
      continue;
    }
    g.push(g1 - p.ganado);
    s.push(Math.max(0, tot - g1 - pre) - p.con_el_saldo);
  }
  return { caso: v.caso_id, cob: M, desc: D, g: [g[0], g[1]], s: [s[0], s[1]], t: dT, dGan: -D, Mc };
}

/** Calendar: a collected balance leaves the calendar (or shrinks). */
function calCobro(S: PanelSnapshot, v: Venta, M: Clp): EfCal {
  const c: EfCal = { removed: [], added: [], reduced: [] };
  const e = todosLosEventos(S).find((x) => x.direccion === "entra" && x.caso === v.id && (x.tipo === "saldo_cliente" || x.tipo === "factura"));
  if (e) { if (e.monto == null || M >= e.monto - 1) c.removed.push(structuredClone(e)); else c.reduced.push({ id: e.id, by: M }); }
  return c;
}

/** From the form to the effect and the new rows. Never writes to `S`. */
export function calcular(S: PanelSnapshot, f: Form): Calculo {
  const ef: Efecto = { caja: 0, gasto: null, tr: null, v: null, fin: null, cal: { removed: [], added: [], reduced: [] } };
  const out: Calculo = { ef, warn: [], subs: [], noCalc: null, rows: {} };
  const M = f.monto || 0;
  const antes = f.fecha < S.meta.inicio_cuentas;
  const quien = f.pagoCon || "sebastian";
  const me = f.me;
  const v0 = ventaDe(S, f.ventaId);
  const com = { fecha: f.fecha, nuevo: true as const, comprobante: !!f.archivo, archivo: f.archivo || null, kind: f.tipo, fuente: "Anotado aquí (esta propuesta)", registra: me };
  const tr = (w: Socio, k: Tr["k"]) => { ef.tr = antes ? null : { who: w, k, monto: M, por: true, sin: !f.archivo }; };
  const caja = (tipo: string, texto: string, sale: boolean, who: Socio | null) => {
    out.rows.caja = { tipo, tipo_texto: tipo.startsWith("transfer") ? "traspaso a un socio" : texto, texto, entra: sale ? 0 : M, sale: sale ? M : 0, monto: M, direccion: sale ? "sale" : "entra", saldo_corrido: 0, fecha_estimada: false, ventaId: v0 ? v0.caso_id : null, ...com, who };
  };
  const socio = (tipo: SocioFila["tipo"], w: Socio, pagadoA: "empresa" | "proveedor", texto: string, extra: Partial<SocioFila> = {}) => {
    out.rows.socio = { id: f.nid ?? "", tipo, tipo_texto: ROTULO[f.tipo], socio: w, monto: M, confirmado: false, estado: "por_confirmar", confirmado_el: null, confirma: otro(me), cuenta_en_las_cifras: !antes, antes_del_inicio: antes, pagado_a: pagadoA, asignado: 0, por_asignar: 0, notas: texto, quitada_por: null, nid: f.nid, who: w, ventaId: v0 ? v0.caso_id : null, ...com, ...extra };
  };

  if (f.tipo === "cobro" || f.tipo === "factoring") {
    const v = v0;
    if (!v) { out.noCalc = "elige la venta"; return out; }
    const fac = v.facturas.find((x): x is typeof x & { folio: number } => x.folio != null && String(x.folio) === String(f.factura)) ?? null;
    const open = v.por_cobrar_con_iva;
    if (f.tipo === "factoring" && !fac) { out.noCalc = "elige la factura que se cede"; return out; }
    if (f.tipo === "factoring" && fac && (fac.cedida || !(fac.saldo > 0))) { out.noCalc = `la factura ${fac.folio}${fac.cedida ? " ya está cedida" : " no tiene saldo"}: no se puede ceder otra vez`; return out; }
    if (!(open > 0)) { out.noCalc = "la venta ya no tiene saldo por cobrar"; return out; }
    let D = 0;
    const sal = fac ? Math.min(fac.saldo, open) : open;
    if (f.tipo === "factoring") {
      D = sal - M;
      if (D < 0) { out.noCalc = `el depósito (${clp(M)}) es mayor que el saldo de la factura (${clp(sal)})`; return out; }
    }
    ef.caja = M;
    ef.cal = calCobro(S, v, M);
    if (f.tipo === "cobro" && M > open) out.warn.push(`Sobran ${clp(M - open)}: esta venta solo tiene ${clp(open)} por cobrar. ¿Es de otra factura? Solo se reparte el saldo.`);
    const r = efectoVenta(v, M, D);
    if ("bad" in r) out.noCalc = r.bad;
    else {
      const anticipo = !v.cobrado_total_con_iva;
      ef.v = r;
      r.pago = { fecha: f.fecha, monto_con_iva: M, tipo: f.tipo === "factoring" ? "financiamiento: lo que depositó la financiera" : fac ? "cobro de factura" : anticipo ? "anticipo" : "cobro del saldo", factura: fac ? fac.folio : null, fuente: "Anotado aquí (esta propuesta)", nid: f.nid };
      if (fac) r.fac = { folio: fac.folio, pag: M, ds: f.tipo === "factoring" ? -fac.saldo : -Math.min(M, fac.saldo), ceder: f.tipo === "factoring" };
      if (D && fac) r.linea = { concepto: "factoring", proveedor: "Financiamiento de factura (factoring)", neto: D, iva: 0, con_iva: D, pagado_el: f.fecha, estimado: false, fuente: `Descuento de la cesión de la factura ${fac.folio} (anotado aquí)`, nid: f.nid };
      out.est = v.por_socio.tatiana.estimado || v.por_socio.sebastian.estimado;
      out.capital = Math.round(((v.costo.neto || 0) * r.Mc) / (v.venta.total_con_iva - v.descuento_factoring - D));
      out.sebHalf = r.g[1];
      out.vend = v;
      if (v.estado === "falta_costo" || v.costo.lineas.some((l) => l.neto == null)) out.warn.push("A esta venta le falta un costo: su ganancia es una estimación.");
    }
    if (f.tipo === "factoring" && fac) {
      const vence = ef.cal.removed[0]?.fecha ?? f.fecha;
      ef.cal.added.push({ id: `ev-${f.nid ?? "x"}`, fecha: vence, direccion: "informativo", tipo: "factoring_vence", monto: sal, texto: `Vence la factura ${fac.folio} (${v.cliente}) que el cliente paga a la financiera`, estimado: true, caso: v.id, fuente: "Anotado aquí (esta propuesta)", falta: null, detalle: "monto con IVA" });
      ef.fin = { factura: fac.folio, cliente: v.cliente, caso_id: v.caso_id, venta: v.id, factura_neto: fac.neto, factura_total_con_iva: fac.total_con_iva, cedida_el: f.fecha, factora: "Financiamiento de factura (factoring)", factora_rut: null, monto_cedido_con_iva: sal, depositado: M, depositado_el: f.fecha, descuento_perdido: D, descuento_pct: Math.round((D / sal) * 1000) / 10, vence_cliente_a_factora: ef.cal.removed[0]?.fecha ?? null, vence_aviso: null, cliente_pago_a_la_factora: null, enviado_al_socio: null, estado_sii: "sin leer en el SII", fuente: "Anotado aquí (esta propuesta)", venta_anterior: false, nid: f.nid, nuevo: true };
      out.D = D;
      out.sal = sal;
      caja("cession", `Financiamiento de factura ${fac.folio}`, false, null);
    } else caja(fac ? "invoice_payment" : "advance", fac ? `Cobro factura ${fac.folio} · ${v.cliente}` : `${v.cobrado_total_con_iva ? "Cobro del saldo" : "Anticipo"} · ${v.cliente}`, false, null);
  } else if (f.tipo === "pago_proveedor" || f.tipo === "gasto") {
    const gasto = f.tipo === "gasto";
    const txt = gasto ? `Gasto · ${f.concepto || "Otro"}${f.detalle ? `: ${f.detalle}` : ""}` : `Pago a ${f.proveedor || "proveedor"}`;
    const conFactura = f.iva !== "no";
    if (gasto) {
      const base = conFactura ? Math.round(M / 1.19) : M;
      const h = Math.round(base / 2);
      if (!antes && M > 0) { ef.gasto = { t: h, s: h, base }; out.gasto = ef.gasto; }
    }
    if (quien === "sebastian") {
      tr("sebastian", "capital_puesto");
      socio("entrega", "sebastian", "proveedor", txt, gasto ? { conFactura } : {});
    } else { ef.caja = -M; caja(gasto ? "expense" : "order", txt, true, "tatiana"); if (out.rows.caja && gasto) out.rows.caja.conFactura = conFactura; }
    if (!gasto && f.ventaId) out.subs.push("La ganancia de la venta no se recalcula aquí: el costo ya estaba en su estimación.");
  } else if (f.tipo === "entrega") { ef.caja = M; tr("sebastian", "capital_puesto"); socio("entrega", "sebastian", "empresa", "Entrega de Sebastián"); caja("transfer_in", "Entrega de Sebastián", false, "sebastian"); }
  else if (f.tipo === "devolucion") { ef.caja = -M; tr("sebastian", "devuelto"); socio("te_volvio", "sebastian", "empresa", "Devolución a Sebastián"); caja("transfer_out", "Devolución a Sebastián", true, "sebastian"); }
  else if (f.tipo === "adelanto") { ef.caja = -M; tr("tatiana", "adelanto_tomado"); socio("retiro", "tatiana", "empresa", "Adelanto de Tatiana"); caja("transfer_out", "Adelanto de Tatiana", true, "tatiana"); }
  else if (f.tipo === "impuesto") {
    ef.caja = -M;
    const e = f.impEv ? todosLosEventos(S).find((x) => x.id === f.impEv) : undefined;
    if (e) {
      if (e.monto == null || M >= e.monto - 1) ef.cal.removed.push(structuredClone(e)); else ef.cal.reduced.push({ id: e.id, by: M });
      if (e.monto && Math.abs(M - e.monto) > 1000) out.warn.push(`El calendario esperaba ${clp(e.monto)}; pusiste ${clp(M)}.`);
    }
    caja("tax", `Impuesto · ${e ? e.texto.split(":")[0].slice(0, 60) : f.impLabel ?? "otro"}`, true, null);
  }
  if (antes && out.rows.socio) out.warn.push("Es de antes del 1-dic: entra a la caja pero no cuenta en las cuentas de los socios.");
  if (antes && ef.gasto == null && f.tipo === "gasto") out.warn.push("Es de antes del 1-dic: no baja la ganancia a repartir.");
  if (out.rows.socio) out.subs.push(`Queda por confirmar por ${NOMBRE[out.rows.socio.confirma ?? otro(me)]}. Cuenta en las cifras desde ya, marcada «por confirmar».`);
  return out;
}

/** What is shown before and after a registration. */
export interface Cifras { T: Clp; Tc: Clp; B: Clp; BM: Clp; caja: Clp; pct: number | null; cob: Clp | null; falta: Clp | null }
export function cifras(S: PanelSnapshot, casoId: string | null): Cifras {
  const T = S.socios.tatiana;
  const B = S.socios.sebastian;
  const v = ventaDe(S, casoId);
  return { T: T.queda_hoy.clp, Tc: T.queda_con_el_saldo.clp, B: B.capital_puesto.clp - B.devuelto.clp, BM: B.mitad_cobrada.clp, caja: S.movimientos.resumen.saldo_caja_en_la_base, pct: v ? v.pct_cobrado : null, cob: v ? v.cobrado_total_con_iva : null, falta: v ? v.por_cobrar_con_iva : null };
}

/** Enters a form into a clone of `S` (rows, effect, and the record «Movimientos» needs to take it out again). */
export function meter(S: PanelSnapshot, f: Form): Calculo {
  const m = mv(S);
  if (!f.nid) m._n = (m._n ?? 0) + 1;
  const nid = f.nid ?? `n${m._n}`;
  const g: Form = { ...f, nid };
  const out = calcular(S, g);
  const { ef } = out;
  const { caja, socio } = out.rows;
  if (caja) { caja.nid = nid; insertarCaja(S, caja); }
  if (socio) { socio.id = nid; socio.nid = nid; S.movimientos.socios.push(socio); }
  aplicarEfecto(S, ef, 1);
  recalcularSaldo(S);
  (m.efectos ??= {})[nid] = { v: ef.v, cal: ef.cal, fin: ef.fin, gasto: ef.gasto, f: g };
  return out;
}

/** The new snapshot with the registration in it. The label for the toast / history comes from `rotuloDe`. `S` is untouched. */
export function registrar(S: PanelSnapshot, f: Form, hora = ""): PanelSnapshot {
  const N = structuredClone(S);
  const out = meter(N, f);
  anotar(N, `Registrado: ${rotuloDe(N, f, out)}`, hora);
  return N;
}

/** «Cómo queda»: the figures before and after, computed by registering on a copy. */
export function previsualizar(S: PanelSnapshot, f: Form): { antes: Cifras; despues: Cifras; calc: Calculo } {
  const calc = calcular(S, f);
  const id = calc.ef.v ? calc.ef.v.caso : f.ventaId || null;
  const antes = cifras(S, id);
  const hay = f.monto > 0 && !(calc.noCalc && /^elige/.test(calc.noCalc)) && (calc.ef.caja !== 0 || calc.ef.tr || calc.ef.v || calc.ef.fin || calc.ef.gasto);
  if (!hay) return { antes: cifras(S, f.ventaId || null), despues: cifras(S, f.ventaId || null), calc };
  const N = structuredClone(S);
  meter(N, f);
  return { antes, despues: cifras(N, id), calc };
}

const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export function rotuloDe(S: PanelSnapshot, f: Form, out: Calculo): string {
  const M = clp(f.monto);
  const v = ventaDe(S, f.ventaId);
  const quien = NOMBRE[f.pagoCon];
  const ps = out.rows.socio ? ` · por confirmar por ${NOMBRE[out.rows.socio.confirma ?? otro(f.me)]}` : "";
  const t: Record<RegistrarTipo, string> = {
    cobro: `cobro de ${M}${v ? ` de ${corto(v.cliente, 30)}` : ""}`, factoring: `financiamiento de la factura ${f.factura}: depositaron ${M}`, pago_proveedor: `pago a proveedor de ${M} a ${f.proveedor} (${quien})`,
    gasto: `gasto de ${M} (${f.concepto.toLowerCase()}, ${quien})`, entrega: `entrega de ${M} de Sebastián`, devolucion: `devolución de ${M} a Sebastián`, adelanto: `adelanto de ${M} a Tatiana`, impuesto: `impuesto de ${M}`,
  };
  return `${t[f.tipo]} · ${f.fecha.split("-").reverse().join("-")}${ps}`;
}

/** What is wrong with the form: [field id, plain message]. Empty = can save. */
export function problemas(S: PanelSnapshot, f: Form): Array<[string, string]> {
  const P: Array<[string, string]> = [];
  if (!/^\d{4}-\d\d-\d\d$/.test(f.fecha) || f.fecha > hoyDe(S)) P.push(["r-fecha", "La fecha no puede ser futura ni estar vacía."]);
  if (!(f.monto > 0)) P.push(["r-monto", "Escribe el monto en pesos."]);
  const v = ventaDe(S, f.ventaId);
  if ((f.tipo === "cobro" || f.tipo === "factoring") && !v) P.push([f.tipo === "cobro" ? "r-cliente" : "r-ced", `Elige la venta${f.tipo === "factoring" ? " y la factura que se cede." : "."}`]);
  if (f.tipo === "factoring" && v && (!f.factura || !cedibles(S).some((x) => x.v.caso_id === f.ventaId && String(x.folio) === String(f.factura)))) P.push(["r-ced", "Elige una factura que se pueda ceder."]);
  if (f.tipo === "cobro" && v && !(v.por_cobrar_con_iva > 0)) P.push(["r-cliente", "Esa venta ya no tiene saldo por cobrar."]);
  if (f.tipo === "pago_proveedor" && !f.proveedor.trim()) P.push(["r-prov", "Escribe el proveedor."]);
  return P;
}
