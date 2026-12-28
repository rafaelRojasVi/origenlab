/**
 * The form of «Registrar»: what the person types for each of the eight choices, what is wrong with it, and the `Accion`
 * it becomes. No money is computed here: the amounts are the ones typed (or an API figure offered as a starting
 * value); the API decides what a saving changes and the snapshot is reloaded after it.
 */
import { CATEGORY_LABEL } from "../../nueva/gastosCalc";
import { clp } from "../../nueva/plataCalc";
import { payable, remaining } from "../../nueva/paymentCalc";
import type { GastoRow } from "../../nueva/gastosApi";
import { docSubject } from "../../nueva/gastosCalc";
import { type Accion, type PedidoRef, type TraspasoTipo } from "../shell/acciones";
import { quienConfirmaLo, type Yo } from "../shell/yo";
import type { CalendarioEvento, Clp, Iso, PanelSnapshot, PedidoFila, RegistrarPreset, RegistrarTipo, Socio, Venta } from "../snapshot/types";

export { NOMBRE, otro } from "../shell/acciones";

export const TIPOS: Array<{ id: RegistrarTipo; titulo: string; ayuda: string }> = [
  { id: "cobro", titulo: "Cobro", ayuda: "Cuando entró plata de un cliente: el cobro de una factura o un anticipo" },
  { id: "pago_proveedor", titulo: "Pago a proveedor", ayuda: "Cuando se pagó (o se va a pagar) un pedido o una compra a un proveedor" },
  { id: "gasto", titulo: "Gasto de la empresa", ayuda: "Cuando la empresa gastó en algo que no es de una venta: arriendo, software, honorarios" },
  { id: "entrega", titulo: "Entrega de Sebastián", ayuda: "Cuando Sebastián puso plata en la cuenta de la empresa" },
  { id: "devolucion", titulo: "Devolución a Sebastián", ayuda: "Cuando le mandamos plata a Sebastián de lo que puso" },
  { id: "adelanto", titulo: "Adelanto de Tatiana", ayuda: "Cuando Tatiana sacó plata del banco, a cuenta de su mitad" },
  { id: "factoring", titulo: "Financiamiento de factura (factoring)", ayuda: "Cuando cedimos una factura y la financiera depositó lo cedido, menos su descuento" },
  { id: "impuesto", titulo: "Impuesto", ayuda: "Cuando se pagó el F29 de un mes o una cuota de un convenio con Tesorería" },
];
export const ROTULO: Record<RegistrarTipo, string> = { cobro: "Cobro", pago_proveedor: "Pago a proveedor", gasto: "Gasto", entrega: "Entrega", devolucion: "Devolución", adelanto: "Adelanto", factoring: "Financiamiento", impuesto: "Impuesto" };
export const CATEGORIAS = Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }));
/** Honorarios and sueldos have no «con IVA»: the form asks for the bruto and the retención/descuentos as the boleta or liquidación shows them. */
export const SIN_IVA: Record<string, { bruto: string; retencion: string }> = { honorarios: { bruto: "Monto bruto de la boleta", retencion: "Retención de la boleta" }, sueldos: { bruto: "Sueldo bruto", retencion: "Descuentos de la liquidación" } };
/** «Pago a proveedor»: the three cases in the form's words. */
export type PagoModo = "empresa" | "socio" | "aun_no";

export interface Form {
  tipo: RegistrarTipo;
  /** Who is typing it: the signed-in person (the API records them, and another person confirms a transfer). */
  yo: Yo;
  fecha: Iso;
  monto: Clp;
  /** Case UUID of the sale, or "". */
  ventaId: string;
  /** Folio of the invoice (cobro / factoring), or "": a cobro with no invoice is an «anticipo recibido». */
  factura: string;
  pagoCon: Socio;
  /** «Pago a proveedor»: the company paid from its account / Sebastián paid with his own money / not paid yet, only the day it will be. */
  pago: PagoModo;
  /** Honorarios and sueldos: the retención or descuentos as typed from the boleta or liquidación (0 = none). */
  retencion: Clp;
  /** «Pago a proveedor»: the ids of the picked rows (the Gastos read). */
  pedidos: string[];
  /** Sebastián paying orders: he transferred to the company, or paid the supplier himself. */
  pagadoA: "empresa" | "proveedor";
  categoria: string;
  detalle: string;
  /** The financing company of a «factoring». */
  factora: string;
  factoraRut: string;
  /** The receipt, uploaded for real after the command. */
  archivo: File | null;
  /** What tax is being paid: a calendar event id (an F29) or `cuota:<id>` (an instalment of a Tesorería agreement), or "". */
  impEv: string;
  /** «Cambiar el anticipo»: the person agreed to REPLACE the sale's advance (a sale has one). */
  reemplaza: boolean;
  /** Why a preset could not be honoured (e.g. «ya está cedida»). */
  nota?: string;
  /** True once the person typed an amount: pre-fills stop overwriting it. */
  tocado?: boolean;
  /** What the amount box could not read as typed («Los pesos no llevan decimales»), or null. */
  montoError: string | null;
  /** The day box could not read the text. */
  fechaError: string | null;
  /** The day is normal, or the person ticked «Sí, es esa fecha» (see `avisoFecha`). */
  fechaOk: boolean;
  /** «Entrega de Sebastián»: the ids of the purchases it pays (the same list as «Pago a proveedor»); empty = no split now. */
  compras: string[];
}

const hoyDe = (S: PanelSnapshot): Iso => S.meta.fecha_datos;
export const ventaDe = (S: PanelSnapshot, casoId: string | null | undefined): Venta | null => (casoId ? S.ventas.find((v) => v.caso_id === casoId) ?? null : null);
export const todosLosEventos = (S: PanelSnapshot): CalendarioEvento[] => [...S.calendario.eventos, ...S.calendario.atrasados, ...S.calendario.sin_fecha];

/** Sales that still have something to collect. */
export const ventasAbiertas = (S: PanelSnapshot): Venta[] => S.ventas.filter((v) => v.por_cobrar_con_iva > 0);
/** Invoices of a sale that a client can still pay us (not ceded, with a balance). */
export const facturasPagables = (v: Venta) => v.facturas.filter((f): f is typeof f & { folio: number } => f.folio != null && f.saldo > 0 && !f.cedida && v.por_cobrar_con_iva > 0);
/** The invoices of a sale whose balance can hold its standalone advance («Ligar el anticipo a la factura N»); the API refuses the rest. */
export const facturasParaLigar = (v: Venta) => (v.anticipo ? facturasPagables(v).filter((f) => f.version !== null && f.saldo >= v.anticipo!.clp) : []);
export function cedibles(S: PanelSnapshot): Array<{ v: Venta; folio: number; sal: Clp }> {
  return S.ventas.flatMap((v) => facturasPagables(v).map((f) => ({ v, folio: f.folio, sal: f.saldo })));
}
/** The period «2026-12» an F29 calendar event is about (the text says «período 2026-12»), or null. */
export const periodoDe = (e: CalendarioEvento): string | null => /per[ií]odo (\d{4}-\d{2})/.exec(e.texto)?.[1] ?? null;
/** F29 payments still to make. */
export const eventosF29 = (S: PanelSnapshot): CalendarioEvento[] => todosLosEventos(S).filter((e) => e.direccion === "sale" && e.tipo === "f29" && periodoDe(e) !== null);

/** A tax a payment can be registered for: an F29 of a month, or an unpaid instalment of a Tesorería agreement. */
export interface ImpuestoPagable { id: string; fecha: Iso | null; texto: string; monto: Clp | null; cuota?: { id: string; version: number; numero: number } }
/** The next unpaid instalment of each agreement comes with the F29s, earliest first. */
export function impuestosPagables(S: PanelSnapshot): ImpuestoPagable[] {
  const f29 = eventosF29(S).map((e): ImpuestoPagable => ({ id: e.id, fecha: e.fecha, texto: e.texto.split(":")[0], monto: e.monto }));
  const cuotas = S.impuestos.convenios.flatMap((c) => c.cuotas.filter((q) => q.estado !== "pagada").map((q): ImpuestoPagable => ({
    id: `cuota:${q.id}`, fecha: q.vence, texto: `Cuota ${q.numero} de ${c.cuotas.length} del convenio ${c.resolucion}${q.estado === "atrasada" ? " (atrasada)" : ""}`, monto: q.monto, cuota: { id: q.id, version: q.version, numero: q.numero },
  })));
  return [...f29, ...cuotas].sort((a, b) => (a.fecha ?? "9999") < (b.fecha ?? "9999") ? -1 : (a.fecha ?? "9999") > (b.fecha ?? "9999") ? 1 : 0);
}
function facturaInfo(S: PanelSnapshot, folio: string | number): { v: Venta; cedida: boolean } | null {
  for (const v of S.ventas) { const f = v.facturas.find((x) => String(x.folio) === String(folio)); if (f) return { v, cedida: f.cedida }; }
  return null;
}

/** The rows a «Pago a proveedor» can cover: orders and purchases with something left to pay. */
export const pagables = (rows: GastoRow[], pedidos: PedidoFila[] = []): GastoRow[] => rows.filter((r) => payable(r) && remaining(r) > 0 && docSubject(r)!.kind !== "expense" && !esEstimado(r, pedidos));
/** What can be paid: the API's own list (`S.pagables`, one list for «Hay que pagar ahora» and this form) when it came, else the rows filtered here. */
export function listaPagable(S: PanelSnapshot, rows: GastoRow[]): GastoRow[] {
  if (!S.pagables) return pagables(rows, S.pedidos.items);
  const ids = new Set(S.pagables.items.map((x) => x.id));
  return rows.filter((r) => ids.has(r.id));
}
/** A cost taken from a quote (no proforma, no payment): it counts in the profit as «≈» but there is nothing to pay. */
export const esEstimado = (r: GastoRow, pedidos: PedidoFila[] = []): boolean => r.estimado || r.estado === "estimado" || (!!r.refs.supplier_order_id && pedidos.some((o) => o.id === r.refs.supplier_order_id && o.estimado));
/** The orders of the picked rows, as the day-only saving needs them; `null` when one of them is not a supplier order of the read. */
export function pedidosDe(S: PanelSnapshot, filas: GastoRow[], ids: string[]): PedidoRef[] | null {
  const L: PedidoRef[] = [];
  for (const id of ids) {
    const oid = filas.find((r) => r.id === id)?.refs.supplier_order_id;
    const o = oid ? S.pedidos.items.find((x) => x.id === oid) : undefined;
    if (!o) return null;
    L.push({ id: o.id, version: o.version, fecha_supuesta: o.fecha_supuesta, import_estimate_clp: null });
  }
  return L;
}

/** Sets the sale (and its invoice and amount) on a form. */
export function elegirVenta(S: PanelSnapshot, f: Form, v: Venta | null, p: RegistrarPreset = {}): Form {
  const g: Form = { ...f, ventaId: v ? v.caso_id : "", factura: "", nota: undefined };
  if (!v || g.tipo !== "cobro") return g;
  const pagables = facturasPagables(v);
  const nombrada = p.factura != null;
  const fac = nombrada ? pagables.find((x) => String(x.folio) === String(p.factura)) : pagables[0];
  if (nombrada && !fac) {
    const fi = facturaInfo(S, p.factura as number);
    g.nota = `La factura ${p.factura}${fi?.cedida ? " ya está cedida a la financiera: el cliente le paga a ella, no a nosotros." : " no tiene saldo por cobrar."}`;
  }
  g.factura = fac ? String(fac.folio) : "";
  if (!g.tocado && fac) g.monto = fac.saldo;
  return g;
}

/** The form a preset opens with: defaults from the preset, then from the snapshot (today, the next unpaid invoice). */
export function formularioInicial(S: PanelSnapshot, tipo: RegistrarTipo, preset: RegistrarPreset, yo: Yo): Form {
  const hoy = hoyDe(S);
  const f: Form = {
    tipo, yo, fecha: preset.fecha && preset.fecha <= hoy ? preset.fecha : hoy, monto: preset.monto && preset.monto > 0 ? Math.round(preset.monto) : 0,
    ventaId: "", factura: "", pagoCon: preset.socio === "tatiana" || preset.socio === "sebastian" ? preset.socio : tipo === "gasto" ? "tatiana" : "sebastian",
    pago: preset.socio === "tatiana" ? "empresa" : "socio", retencion: 0,
    pedidos: [], pagadoA: "empresa", categoria: "otros", detalle: "", factora: "", factoraRut: "", archivo: null, impEv: "", reemplaza: false, montoError: null, fechaError: null, fechaOk: true, compras: [], tocado: !!(preset.monto && preset.monto > 0),
  };
  const v = preset.ventaId ? ventaDe(S, preset.ventaId) : null;
  if (tipo === "cobro") return v ? elegirVenta(S, f, v, preset) : f;
  if (tipo === "factoring") {
    const L = cedibles(S);
    const c = L.find((x) => (!preset.ventaId || x.v.caso_id === preset.ventaId) && (preset.factura == null || String(x.folio) === String(preset.factura))) ?? (preset.factura == null && !preset.ventaId ? L[0] : undefined);
    if (!c) {
      if (preset.factura == null) return f;
      const fi = facturaInfo(S, preset.factura);
      return { ...f, nota: !fi ? `No encuentro la factura ${preset.factura}.` : fi.cedida ? `La factura ${preset.factura} ya está cedida a la financiera: el cliente le paga a ella, no a nosotros. Aquí solo se anota una cesión nueva.` : `La factura ${preset.factura} no tiene saldo por ceder.` };
    }
    return { ...f, ventaId: c.v.caso_id, factura: String(c.folio) };
  }
  if (tipo === "impuesto") {
    const E = impuestosPagables(S);
    const evento = preset.eventoId ? todosLosEventos(S).find((x) => x.id === preset.eventoId) : undefined;
    const quiere = evento?.cuota ? `cuota:${evento.cuota.id}` : preset.eventoId;
    let e = quiere ? E.find((x) => x.id === quiere) : undefined;
    if (!e && preset.periodo) e = E.find((x) => !x.cuota && eventosF29(S).some((y) => y.id === x.id && periodoDe(y) === preset.periodo));
    if (!e && !preset.periodo && !preset.eventoId && preset.giro == null) e = E[0];
    const nota = preset.giro != null
      ? "El pago directo de un giro del SII no se guarda aquí. Si el giro tiene un convenio, anótalo en Impuestos («Anotar un convenio») y marca sus cuotas; un giro sin convenio queda señalado en Impuestos."
      : !e && (preset.eventoId || preset.periodo) ? "Ese pago ya no está por pagar. Elige otro de la lista." : undefined;
    return { ...f, impEv: e ? e.id : "", nota, monto: f.tocado || !e || !e.monto ? f.monto : e.monto };
  }
  if (tipo === "pago_proveedor" && preset.pedidoId) {
    // The row of that order (it can have a part paid already): ticked, with what it still lacks.
    const r = listaPagable(S, S.salidas.rows).find((x) => x.refs.supplier_order_id === preset.pedidoId);
    return r ? { ...f, pedidos: [r.id], monto: f.tocado ? f.monto : remaining(r) } : { ...f, nota: S.pedidos.items.find((x) => x.id === preset.pedidoId)?.estimado ? "Ese pedido es un costo estimado de una cotización: todavía no hay nada que pagar. Elige otro de la lista." : "Ese pedido ya no tiene saldo por pagar. Elige otro de la lista." };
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

/** What is wrong with the form: [field id, plain message]. Empty = can save. */
export function problemas(S: PanelSnapshot, f: Form, filas: GastoRow[] = []): Array<[string, string]> {
  const P: Array<[string, string]> = [];
  const soloDia = f.tipo === "pago_proveedor" && f.pago === "aun_no"; // nothing is paid: the day is the future one
  if (f.fechaError) P.push(["r-fecha", f.fechaError]);
  else if (!/^\d{4}-\d\d-\d\d$/.test(f.fecha)) P.push(["r-fecha", soloDia ? "Escribe el día en que se pagará." : "Escribe el día."]);
  else if (!soloDia && f.fecha > hoyDe(S)) P.push(["r-fecha", "La fecha no puede ser futura."]);
  else if (!f.fechaOk) P.push(["r-fecha", "Marca «Sí, es esa fecha» o corrige el día."]);
  if (f.montoError) P.push(["r-monto", f.montoError]);
  else if (!soloDia && !(f.monto > 0)) P.push(["r-monto", "Escribe el monto en pesos."]);
  if (f.tipo === "gasto" && SIN_IVA[f.categoria] && f.retencion > f.monto) P.push(["r-retencion", "La retención no puede ser mayor que el monto bruto."]);
  const v = ventaDe(S, f.ventaId);
  if ((f.tipo === "cobro" || f.tipo === "factoring") && !v) P.push([f.tipo === "cobro" ? "r-cliente" : "r-ced", `Elige la venta${f.tipo === "factoring" ? " y la factura que se cede." : "."}`]);
  if (f.tipo === "cobro" && v && !(v.por_cobrar_con_iva > 0)) P.push(["r-cliente", "Esa venta ya no tiene saldo por cobrar."]);
  if (f.tipo === "factoring" && v && (!f.factura || !cedibles(S).some((x) => x.v.caso_id === f.ventaId && String(x.folio) === String(f.factura)))) P.push(["r-ced", "Elige una factura que se pueda ceder."]);
  if (f.tipo === "factoring" && f.factora.trim().length < 2) P.push(["r-factora", "Escribe el nombre de la financiera."]);
  if (f.tipo === "pago_proveedor" && !f.pedidos.length) P.push(["r-pedidos", "Elige qué se pagó."]);
  if (soloDia && f.pedidos.length && !pedidosDe(S, filas, f.pedidos)) P.push(["r-pedidos", "Solo se puede anotar el día de un pedido a proveedor, no de una compra."]);
  if (f.tipo === "pago_proveedor" && !soloDia && f.pedidos.length === 1) {
    const r = filas.find((x) => x.id === f.pedidos[0]);
    if (r && f.monto > remaining(r) && !(f.pago === "socio" && r.refs.supplier_order_id)) P.push(["r-monto", "El monto pasa de lo que falta pagar de esa fila."]);
  }
  if (f.tipo === "impuesto" && !impuestosPagables(S).some((e) => e.id === f.impEv)) P.push(["r-imp", "Elige el F29 o la cuota que se pagó."]);
  if (f.tipo === "cobro" && v && !f.factura && v.anticipo && !f.reemplaza) P.push(["r-reemplaza", `Esta venta ya tiene un anticipo de ${clp(v.anticipo.clp)} (anotado el ${v.anticipo.on.split("-").reverse().join("-")}): una venta tiene un solo anticipo. Marca «cambiar el anticipo» o elige una factura.`]);
  return P;
}

const traspaso: Partial<Record<RegistrarTipo, TraspasoTipo>> = { entrega: "entrega", devolucion: "devolucion", adelanto: "adelanto" };

/** The form as the saving the API will run. `null` when the form cannot become one (the check `problemas` makes first). */
export function accionDe(S: PanelSnapshot, f: Form, filas: GastoRow[] = []): Accion | null {
  const comprobante = f.archivo;
  switch (f.tipo) {
    case "cobro":
      if (f.factura) return { k: "cobro", folio: Number(f.factura), fecha: f.fecha, monto: f.monto, comprobante };
      return f.ventaId ? { k: "anticipo", casoId: f.ventaId, fecha: f.fecha, monto: f.monto, reemplaza: f.reemplaza } : null;
    case "factoring":
      return f.factura ? { k: "cesion", folio: Number(f.factura), fecha: f.fecha, factora: f.factora, factoraRut: f.factoraRut, deposito: f.monto, comprobante } : null;
    case "gasto": {
      // The API has no field for a retención: it travels in the detail, as typed from the boleta.
      const sin = SIN_IVA[f.categoria];
      const detalle = sin && f.retencion > 0 ? `${f.detalle.trim() ? `${f.detalle.trim()}. ` : ""}${sin.bruto}: ${clp(f.monto)}; ${sin.retencion.toLowerCase()}: ${clp(f.retencion)}.` : f.detalle;
      return { k: "gasto", fecha: f.fecha, categoria: f.categoria, detalle, monto: f.monto, pagoCon: f.pagoCon, comprobante };
    }
    case "pago_proveedor": {
      if (f.pago === "aun_no") { const refs = pedidosDe(S, filas, f.pedidos); return refs?.length ? { k: "pedido_fecha", pedidos: refs, dia: f.fecha } : null; }
      const pagoCon: Socio = f.pago === "empresa" ? "tatiana" : "sebastian";
      const L = f.pedidos.map((id) => filas.find((r) => r.id === id)).filter((r): r is GastoRow => !!r);
      if (!L.length) return null;
      const ordenes = L.every((r) => r.refs.supplier_order_id);
      if (pagoCon === "sebastian" && ordenes) {
        return { k: "pago_pedidos", pedidoIds: L.map((r) => r.refs.supplier_order_id as string), pagadoA: f.pagadoA, fecha: f.fecha, monto: f.monto, proveedor: L[0].supplier ?? "el proveedor", comprobante, registra: f.yo.nombre };
      }
      return { k: "pago_filas", fecha: f.fecha, pagoCon, comprobante, lineas: L.map((r) => ({ subject_kind: docSubject(r)!.kind as "supplier_order" | "purchase_document", subject_id: docSubject(r)!.id, amount_clp: L.length === 1 ? f.monto : remaining(r) })) };
    }
    case "impuesto": {
      const x = impuestosPagables(S).find((y) => y.id === f.impEv);
      if (x?.cuota) return { k: "cuota_pagada", id: x.cuota.id, version: x.cuota.version, numero: x.cuota.numero, fecha: f.fecha, monto: f.monto };
      const e = eventosF29(S).find((y) => y.id === f.impEv);
      const periodo = e ? periodoDe(e) : null;
      return periodo ? { k: "f29", periodo, fecha: f.fecha, monto: f.monto } : null;
    }
    default: {
      if (f.tipo === "entrega" && f.compras.length) {
        const lineas = lineasDeEntrega(f, filas);
        if (lineas.length) return { k: "entrega_separada", fecha: f.fecha, monto: f.monto, registra: f.yo.nombre, lineas, comprobante };
      }
      const t = traspaso[f.tipo];
      return t ? { k: "traspaso", tipo: t, fecha: f.fecha, monto: f.monto, registra: f.yo.nombre, comprobante } : null;
    }
  }
}

/**
 * «Entrega de Sebastián» that pays purchases: each ticked one takes what it still lacks, in the order shown, until the typed
 * amount runs out (the same default as «Separar»). What is left over stays «por separar»; the API refuses a line that is too big.
 */
export function repartoDeEntrega(f: Pick<Form, "compras" | "monto">, filas: GastoRow[]): Array<{ fila: GastoRow; linea: { amount_clp: Clp; supplier_order_id?: string; purchase_document_id?: string } }> {
  let queda = f.monto;
  const L: ReturnType<typeof repartoDeEntrega> = [];
  for (const id of f.compras) {
    const r = filas.find((x) => x.id === id);
    const sujeto = r ? docSubject(r) : null;
    if (!r || !sujeto || queda <= 0 || (sujeto.kind !== "supplier_order" && sujeto.kind !== "purchase_document")) continue;
    const monto = Math.min(queda, remaining(r));
    if (monto <= 0) continue;
    queda -= monto;
    L.push({ fila: r, linea: { amount_clp: monto, ...(sujeto.kind === "supplier_order" ? { supplier_order_id: sujeto.id } : { purchase_document_id: sujeto.id }) } });
  }
  return L;
}
export const lineasDeEntrega = (f: Pick<Form, "compras" | "monto">, filas: GastoRow[]) => repartoDeEntrega(f, filas).map((x) => x.linea);

/** What «Guardar» says it saves: the kind and the amount, in the form's own words. */
export function etiquetaGuardar(f: Form): string {
  const de = f.monto > 0 ? ` de ${clp(f.monto)}` : "";
  switch (f.tipo) {
    case "cobro": return f.factura ? `Guardar el cobro${de}` : `Guardar el anticipo${de}`;
    case "pago_proveedor": return f.pago === "aun_no" ? "Guardar el día de pago" : `Guardar el pago a proveedor${de}`;
    case "gasto": return `Guardar el gasto${de}`;
    case "entrega": return `Guardar la entrega${de}`;
    case "devolucion": return `Guardar la devolución${de}`;
    case "adelanto": return `Guardar el adelanto${de}`;
    case "factoring": return `Guardar la cesión${f.monto > 0 ? ` y el depósito de ${clp(f.monto)}` : ""}`;
    case "impuesto": return `Guardar el pago del impuesto${de}`;
  }
}

/** «Pago a proveedor» over several rows pays each what it still lacks: the typed amount is then the sum. */
export const sumaDeFilas = (filas: GastoRow[], ids: string[]): Clp => ids.reduce((a, id) => a + remaining(filas.find((r) => r.id === id) ?? ({ total: 0 } as GastoRow)), 0);

export const quienConfirma = quienConfirmaLo;
