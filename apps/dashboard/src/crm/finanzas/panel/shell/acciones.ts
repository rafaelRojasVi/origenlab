/**
 * Every thing the tabs of «Finanzas (nuevo)» can SAVE, as one typed list (`Accion`) and, for each, the existing
 * `/v2/commands/*` call it makes and the inverse command «Deshacer» sends. Nothing here computes money: the browser
 * sends what the person typed and the API answers; the store then reloads the snapshot, which is the truth.
 * The ids and versions a command needs are in the snapshot itself (`ejecutar` takes it): no save reads anything first.
 */
import { intentKey, refusedByApi, settleIntent } from "../../../caseCommands";
import { post, type RecordTaxPeriodArgs, type UpsertSupplierOrderArgs } from "../../financeApi";
import { attachPurchaseOrder, removeCaseDocument, type OcChoice } from "../../../caseDocuments";
import { applyBulk, undoBulk, type BulkRow } from "../../nueva/bulkApply";
import { attachDocument, type DocKind, type DocSubject } from "../../nueva/docsApi";
import type { PaidBy, PaidSubject, PaymentLine } from "../../nueva/gastosApi";
import { plainError } from "../../nueva/plainError";
import { fxReceiptText } from "../../nueva/PedidoSheet";
import { moneyText } from "../kit/Monto";
import { PAGO_EMPRESA, PUSO_SEBASTIAN, SOLO_DIA } from "./palabras";
import { fraseConfirma, socioDe } from "./yo";
import type { AllocationLine } from "../../nueva/plataApi";
import type { Asignacion, Clp, Convenio, Financiamiento, Iso, Liquidacion, MovimientoSocio, PanelSnapshot, PedidoFila, Socio } from "../snapshot/types";

export const NOMBRE: Record<Socio, string> = { tatiana: "Tatiana", sebastian: "Sebastián" };
export const otro = (w: Socio): Socio => (w === "tatiana" ? "sebastian" : "tatiana");

export type TraspasoTipo = "entrega" | "devolucion" | "adelanto";
const TRASPASO: Record<TraspasoTipo, { partner: Socio; direction: "in" | "out"; palabra: string; guardado: string }> = {
  entrega: { partner: "sebastian", direction: "in", palabra: "Entrega de Sebastián", guardado: "guardada" },
  devolucion: { partner: "sebastian", direction: "out", palabra: "Devolución a Sebastián", guardado: "guardada" },
  adelanto: { partner: "tatiana", direction: "out", palabra: "Adelanto de Tatiana", guardado: "guardado" },
};
/** The direction of an existing partner transfer, from its kind (the snapshot says the kind). */
const DIRECCION = { entrega: "in", aporte: "in", te_volvio: "out", retiro: "out" } as const;

/** One instalment typed in «Anotar un convenio». */
export interface CuotaNueva { numero: number; vence: Iso; monto: Clp }
/** A supplier order of a shipment, as the snapshot gives it (id, version, the day and estimate it carries now). */
export interface PedidoRef { id: string; version: number; fecha_supuesta: Iso | null; import_estimate_clp: Clp | null; import_estimate_at?: string | null; import_estimate_by_id?: string | null }

export type Accion =
  /** A client paid money on an invoice (`mark-invoice-paid`). */
  | { k: "cobro"; folio: number; fecha: Iso; monto: Clp; comprobante?: File | null }
  /** A client paid before any invoice (`set-case-advance-received`). A sale has ONE advance: with one already there, `reemplaza` must say so. */
  | { k: "anticipo"; casoId: string; fecha: Iso; monto: Clp; reemplaza?: boolean; comprobante?: null }
  /** The sale's standalone advance becomes the first payment of one of its invoices (`link-advance-to-invoice`); «Deshacer» puts it back as the advance (`unlink-advance-from-invoice`). */
  | { k: "anticipo_ligar"; casoId: string; folio: number }
  /** Sebastián paid one or several supplier orders (`pay-orders-by-partner`). */
  | { k: "pago_pedidos"; pedidoIds: string[]; pagadoA: "empresa" | "proveedor"; fecha: Iso; monto: Clp; proveedor: string; comprobante?: File | null; /** Who is signed in, to name who confirms Sebastián's entrega. */ registra?: string }
  /** One payment over purchase rows or orders (`add-row-payment`). */
  | { k: "pago_filas"; fecha: Iso; pagoCon: Socio; lineas: PaymentLine[]; comprobante?: File | null; /** Who is signed in, to name who confirms Sebastián's entrega. */ registra?: string }
  /** A company expense (`upsert-expense`). */
  | { k: "gasto"; fecha: Iso; categoria: string; detalle: string; monto: Clp; pagoCon: Socio; comprobante?: File | null; /** Withholding of a boleta de honorarios (0 = none) and «sin IVA»: fields of the expense, not text in its note. */ retencion?: Clp; sinIva?: boolean }
  /** The same expense corrected (`upsert-expense` with its id and version); `antes` is what to put back on «Deshacer». */
  | { k: "gasto_editar"; id: string; version: number; fecha: Iso; categoria: string; detalle: string; monto: Clp; pagoCon: Socio | null; retencion: Clp; sinIva: boolean; antes: { fecha: Iso; categoria: string; detalle: string; monto: Clp; pagoCon: Socio | null; retencion: Clp; sinIva: boolean } }
  /** A transfer between a partner and the company (`upsert-partner-transfer`), to be confirmed by another person. */
  | { k: "traspaso"; tipo: TraspasoTipo; fecha: Iso; monto: Clp; registra: string; comprobante?: File | null }
  /** A cession of an invoice and what the financing company deposited (`cede-invoice` + `record-cession-payout`). */
  /** «Entrega de Sebastián» that already says which purchases it pays: the entrega and its split in one go. */
  | { k: "entrega_separada"; fecha: Iso; monto: Clp; registra: string; lineas: Array<{ amount_clp: Clp; supplier_order_id?: string; purchase_document_id?: string }>; comprobante?: File | null }
  | { k: "cesion"; folio: number; fecha: Iso; factora: string; factoraRut: string; deposito: Clp; comprobante?: File | null }
  /** A month's F29 and its payment (`record-tax-period`). */
  | { k: "f29"; periodo: string; fecha: Iso; monto: Clp; comprobante?: null }
  | { k: "confirmar"; ids: string[] }
  | { k: "editar_traspaso"; id: string; fecha?: Iso; monto?: Clp }
  | { k: "quitar_traspaso"; id: string; motivo: string }
  | { k: "adjuntar"; sujeto: DocSubject; id: string; archivo: File; tipo?: DocKind }
  /** Take a file off its row, with the reason (`remove-finance-document`); «Deshacer» restores it. */
  | { k: "quitar_archivo"; docId: string; nombre: string; motivo: string }
  /** The client's purchase order of a sale, from the computer (`attach-case-document`); «Deshacer» removes it again. */
  | { k: "oc_adjuntar"; casoId: string; archivo: File }
  /** The client's OC or our order to the supplier, from the computer or from a case email, with its number and a note (`attach-case-document[-from-email]`); «Deshacer» removes it. */
  | { k: "oc_adjuntar_con"; casoId: string; eleccion: OcChoice; tipo: "purchase_order" | "supplier_order"; numero: string; nota: string }
  /** Split an entrega among purchases, sales or a withdrawal of Tatiana; the lines REPLACE the split (`allocate-partner-transfer`); «Deshacer» puts the old split back. */
  | { k: "separar"; id: string; lineas: AllocationLine[] }
  /** Bring a removed partner transfer back (`restore-partner-transfer`); «Deshacer» removes it again. */
  | { k: "traspaso_restaurar"; id: string }
  /** A month's F29 as the person read it on the form (`record-tax-period`). The fields left out stay as they are. */
  | { k: "f29_mes"; periodo: string; args: Omit<RecordTaxPeriodArgs, "period" | "expected_version"> }
  /** An F29 noted by mistake out, with the reason (`remove-tax-period`): the month returns to «falta anotar». `conPago` also takes out the payment noted with it. «Deshacer» notes it again with the values the command answered. */
  | { k: "f29_quitar"; periodo: string; motivo: string; conPago: boolean }
  /** A Tesorería agreement out, with the reason (`remove-tgr-agreement`; the API refuses while an instalment is paid); «Deshacer» records it again. */
  | { k: "convenio_quitar"; id: string; motivo: string }
  /** Take a case document off its sale, with the reason (`remove-case-document`). Nothing gives it back: attach the file again. */
  | { k: "oc_quitar"; docId: string; nombre: string; motivo: string }
  | { k: "monto_oc"; casoId: string; neto: Clp | null; motivo: string }
  | { k: "repartida"; casoId: string; dia: Iso | null }
  /** The balance of the bank account a person read on a day (`record-bank-balance`). */
  | { k: "banco_anotar"; fecha: Iso; cuenta: string; monto: Clp; nota: string }
  /** A wrong reading out, with the reason (`remove-bank-balance`); «Deshacer» records it again. */
  | { k: "banco_quitar"; id: string; motivo: string }
  /** A Tesorería agreement with its instalments (`record-tgr-agreement`). */
  /** What Tesorería says each overdue giro costs with surcharges, read on a day (`record-tgr-giro-totals`); a reading has no «Deshacer»: a newer one replaces it. */
  | { k: "tesoreria_totales"; fecha: Iso; giros: { folio: number; total_clp: Clp }[] }
  | { k: "convenio_anotar"; resolucion: string; fecha: Iso; giros: number[]; total: Clp; condonacion: boolean; nota: string; cuotas: CuotaNueva[] }
  | { k: "cuota_pagada"; id: string; version: number; numero: number; fecha: Iso; monto: Clp }
  /** The undo of «Pagada» typed by hand (`remove-tgr-instalment-payment`). */
  | { k: "cuota_no_pagada"; id: string; version: number; numero: number; fecha: Iso; monto: Clp; motivo?: string }
  /** The day the client must pay the financing company (`set-cession-client-due`; `dia: null` clears it). */
  | { k: "cesion_vence"; cesionId: string; version: number; dia: Iso | null; antes: Iso | null }
  | { k: "cesion_cliente_pago"; cesionId: string; version: number; fecha: Iso }
  | { k: "cesion_cliente_no_pago"; cesionId: string; version: number; fecha: Iso; motivo?: string }
  /** The day a person assumes a supplier order (or every order of a shipment) will be paid (`set-assumed-pay-on`). */
  | { k: "pedido_fecha"; pedidos: PedidoRef[]; dia: Iso | null }
  /** A person's estimate of the freight + customs of a shipment, neto (`set-import-estimate`); ONE per shipment, set on its first order. */
  | { k: "envio_estimacion"; pedidos: PedidoRef[]; clp: Clp | null }
  /** Add or change a supplier order (`upsert-supplier-order`); `antes` is the order as it was (null for a new one) so «Deshacer» can put it back. */
  | { k: "pedido_guardar"; args: UpsertSupplierOrderArgs; antes: PedidoFila | null }
  /** Take a supplier order off, with the reason (`remove-supplier-order`); «Deshacer» restores it. */
  | { k: "pedido_quitar"; id: string; version: number; nombre: string; motivo: string }
  /** Take one payment (a transfer over one or several rows) off (`remove-row-payment`); «Deshacer» restores the whole payment. */
  | { k: "pago_quitar"; grupo: string; etiqueta: string; motivo?: string }
  /** Where to pay a supplier, or «nosotros», typed once (`upsert-supplier-payee`). `antes` is what was there (null: nothing). */
  | { k: "payee"; supplierKey: string; nombre: string; details: string; version: number | null; antes: string | null }
  /** Who paid an order or an expense (`set-paid-by`); `antes` is who it said before. */
  | { k: "pagado_por"; sujeto: PaidSubject; id: string; version: number; nombre: string; valor: PaidBy | null; antes: PaidBy | null }
  /** The day it was paid (`set-paid-on`); null clears it. */
  | { k: "pagado_el"; sujeto: PaidSubject; id: string; version: number; nombre: string; valor: Iso | null; antes: Iso | null }
  /** The same «Pagó con» and/or «Pagado el» on many rows, one command per row; a row that fails is reported and the rest are done. `progreso` and `fallas` let the table show them. */
  | { k: "pagado_lote"; filas: BulkRow[]; cambio: { paid_by?: PaidBy; paid_on?: Iso }; nombres: Record<string, string>; progreso?: (hechas: number, total: number) => void; fallas?: (f: Array<{ id: string; nombre: string; motivo: string }>) => void }
  /** «Es la misma compra» (`factura`) or «Son compras distintas» (`distinta`) between a supplier order and an SII purchase invoice (`link-order-document`). */
  | { k: "compra_enlace"; pedidoId: string; documentoId: string; tipo: "factura" | "distinta" }
  /** The sale a purchase document (an SII invoice, customs or freight) was for (`allocate-purchase`); «Deshacer» clears it. */
  | { k: "compra_venta"; documentos: Array<{ id: string; nombre: string }>; casoId: string; fallas?: (f: Array<{ nombre: string; motivo: string }>) => void }
  /** Cede an invoice to a financing company, nothing deposited yet (`cede-invoice`); «Deshacer» undoes the cession. */
  | { k: "ceder"; folio: number; fecha: Iso; factora: string; factoraRut?: string; monto?: Clp }
  /** What the financing company deposited (`record-cession-payout`, with the part it holds back) or the release of that retention (`record-cession-release`). */
  | { k: "liquidar"; modo: "liquidacion" | "liberacion"; cesionId: string; fecha: Iso; recibido: Clp; retenido?: Clp; comprobante?: File | null }
  /** Take one deposit or release off, with the reason (`remove-cession-payout`); «Deshacer» records it again. */
  | { k: "liquidacion_quitar"; cesionId: string; liquidacion: Liquidacion; motivo: string }
  /** Undo a cession, with the reason (`undo-invoice-cession`; the API wants its deposits removed first). */
  | { k: "cesion_deshacer"; cesionId: string; motivo: string }
  /** A client payment that was really the financing company's deposit (`convert-payment-to-payout`). The API has no way back: the invoice is ceded. */
  | { k: "cobro_convertir"; folio: number; pagoId: string }
  /** Fix the day or amount of a client payment: the API has no edit, so it is the wrong one off and the right one on (`mark-invoice-unpaid` + `mark-invoice-paid`). */
  | { k: "cobro_corregir"; folio: number; pagoId: string; fecha: Iso; monto: Clp }
  /** Take a client payment off an invoice (`mark-invoice-unpaid`); «Deshacer» records it again. */
  | { k: "cobro_quitar"; folio: number; pagoId: string; motivo?: string }
  /** A payment of Sebastián's to a supplier (an «entrega») taken back: what it was split to is emptied first, then it is removed, and the orders it paid are open again. */
  | { k: "pago_directo_quitar"; id: string; motivo: string }
  /** The sales a customs or freight document paid for, each with its share 0..1 (`allocate-purchase`); `antes` is what each document had. */
  | { k: "compra_reparto"; documentos: Array<{ id: string; nombre: string; antes: Array<{ opportunity_id: string; share: number }> }>; reparto: Array<{ opportunity_id: string; share: number }> }
  /** «Es un gasto» / «No es gasto: es mercadería» (`reclassify-purchase`). */
  | { k: "compra_clase"; id: string; nombre: string; a: "gasto" | "mercaderia" };

/** A reason the saving cannot start, already in plain words (the store shows it as it is). */
export class AccionError extends Error {}

type Json = Record<string, unknown>;
export interface Ctx {
  /** One command; its idempotency key follows its path and body (`sendKey`), so a retry of the same save replays. */
  send: (path: string, body: Json) => Promise<Json>;
  attach: (sujeto: DocSubject, id: string, archivo: File, tipo?: DocKind) => Promise<string>;
  /** The case documents (the client's OC): they live on the case, not in the finance files. */
  attachOc: (casoId: string, archivo: File | OcChoice, extra?: { kind: "purchase_order" | "supplier_order"; numero: string; nota: string }) => Promise<string>;
  removeOc: (docId: string, motivo: string) => Promise<void>;
}
export interface Hecho {
  /** What was saved, in plain words (the toast). */
  mensaje: string;
  /** The inverse command(s); `null` when no command takes it back. */
  deshacer: (() => Promise<void>) | null;
}

const str = (r: Json, k: string): string => String(r[k] ?? "");
const num = (r: Json, k: string): number => Number(r[k]);
const DESDE = "Desde Finanzas (nuevo).";
const DESHECHO = "Deshecho desde Finanzas (nuevo).";

const sent = new Set<string>();
/** After a save finished: forget the keys of its commands when it worked or was refused; keep them after a lost answer, so the next «Guardar» of the same thing replays. */
export function settleSent(err?: unknown): void {
  if (err !== undefined && !refusedByApi(err)) return;
  settleIntent([...sent]);
  sent.clear();
}

export const ctxReal: Ctx = {
  send: (path, body) => {
    const intent = `${path}\n${JSON.stringify(body)}`;
    sent.add(intent);
    return post(path, body, intentKey(intent));
  },
  attach: async (sujeto, id, archivo, tipo = "comprobante") => (await attachDocument(sujeto, id, archivo, tipo)).id,
  attachOc: async (casoId, archivo, extra) => (await attachPurchaseOrder("kind" in archivo ? archivo : { kind: "file", file: archivo },
    { opportunity_id: casoId, ...(extra ? { kind: extra.kind, document_number: extra.numero } : {}), note: extra?.nota.trim() ? extra.nota.trim() : `${extra?.kind === "supplier_order" ? "Pedido a proveedor adjunto" : "OC adjuntada"}. ${DESDE}` })).document.document_id,
  removeOc: async (docId, motivo) => { await removeCaseDocument(docId, motivo); },
};

/** The sale invoice with this folio, from the snapshot: its id and version. */
function factura(S: PanelSnapshot, folio: number): { id: string; version: number } {
  const f = S.facturas.ventas.find((x) => x.folio === folio && (x.tipo === 33 || x.tipo === 34));
  if (!f || f.version === null) throw new AccionError(`No encuentro la factura ${folio}. Recarga la página y vuelve a intentarlo.`);
  return { id: f.id, version: f.version };
}
function caso(S: PanelSnapshot, casoId: string) {
  const v = S.ventas.find((x) => x.caso_id === casoId) ?? S.anteriores?.ventas.find((x) => x.caso_id === casoId); // a sale from before the accounts started is marked too
  if (!v || v.caso_version === null) throw new AccionError("No se pudo leer la versión de la venta. Recarga la página y vuelve a intentarlo.");
  return { v, version: v.caso_version };
}
function traspaso(S: PanelSnapshot, id: string): MovimientoSocio {
  const t = S.movimientos.socios.find((x) => x.id === id);
  if (!t || t.version === null) throw new AccionError("No encuentro ese movimiento. Recarga la página y vuelve a intentarlo.");
  return t;
}

/** The financing record of a cession, from the snapshot. */
function cesion(S: PanelSnapshot, cesionId: string): Financiamiento {
  const i = S.financiamientos.items.find((x) => x.cesion_id === cesionId);
  if (!i) throw new AccionError("No encuentro esa cesión. Recarga la página y vuelve a intentarlo.");
  return i;
}
/** A client payment of an invoice (its day and amount), from the snapshot. */
function pagoDe(S: PanelSnapshot, folio: number, pagoId: string): { fecha: Iso; monto: Clp } {
  const p = S.facturas.ventas.find((x) => x.folio === folio && (x.tipo === 33 || x.tipo === 34))?.pagos?.find((x) => x.id === pagoId);
  if (!p) throw new AccionError("No encuentro ese cobro. Recarga la página y vuelve a intentarlo.");
  return { fecha: p.fecha, monto: p.monto };
}
const CAMPO_ASIGNACION = { supplier_order: "supplier_order_id", purchase_document: "purchase_document_id", expense: "expense_id", case: "opportunity_id" } as const;
/** One split line of an entrega, as `allocate-partner-transfer` takes it. */
const lineaDe = (x: Asignacion): Json => (x.destino.tipo === "retiro" ? { amount_clp: x.monto, is_retiro: true, ...(x.nota ? { note: x.nota } : {}) } : { amount_clp: x.monto, [CAMPO_ASIGNACION[x.destino.tipo]]: x.destino.id, ...(x.nota ? { note: x.nota } : {}) });
const textoError = (e: unknown) => (e instanceof AccionError ? e.message : plainError(e));

/** Attaches the receipt after the command; says so when it could not be uploaded (the saving itself stands). */
async function conComprobante(c: Ctx, sujeto: DocSubject, id: string, file: File | null | undefined): Promise<{ docId: string | null; aviso: string }> {
  if (!file) return { docId: null, aviso: "" };
  try { return { docId: await c.attach(sujeto, id, file), aviso: "" }; } catch { return { docId: null, aviso: " El comprobante no se subió: adjúntalo desde Movimientos." }; }
}
const quitarDoc = (c: Ctx, docId: string | null) => (docId ? c.send("/v2/commands/remove-finance-document", { document_id: docId, note: DESHECHO }).then(() => undefined) : Promise.resolve());

/** The body that writes an order as the snapshot has it (`paid_on` is only the day a person SAID: the one derived from payments is not sent back). */
function cuerpoPedido(o: PedidoFila): Json {
  return {
    order_id: o.id, ...(o.caso_id ? { opportunity_id: o.caso_id } : {}), ...(o.cotizacion_id ? { quote_id: o.cotizacion_id } : {}), supplier_name: o.proveedor, ordered_on: o.pedido_el,
    ...(o.pagado_el_dicho ? { paid_on: o.pagado_el_dicho } : {}), amount_original: o.monto_original, currency: o.moneda, ...(o.monto_clp ? { amount_clp: o.monto_clp } : {}),
    ...(o.esperado_el ? { expected_arrival_on: o.esperado_el } : {}), ...(o.recibido_el ? { received_on: o.recibido_el } : {}), ...(o.referencia ? { order_notes: o.referencia } : {}),
    // a row that is only a cost taken from a quote stays one when this body puts it back (an edit by a person sends none: that makes it the real order)
    ...(o.estimado ? { is_estimate: true } : {}),
  };
}
/** The body that records an agreement as the snapshot has it (the instalments as they were due, none paid). */
const convenioCuerpo = (c: Convenio, nota: string): Json => ({
  resolution: c.resolucion, agreed_on: c.acordado_el, giro_folios: c.giros, total_clp: c.total_clp, has_condonacion: c.con_condonacion, ...(c.nota ? { agreement_note: c.nota } : {}),
  instalments: c.cuotas.map((q) => ({ number: q.numero, due_on: q.vence, amount_clp: q.monto })), note: nota,
});
const quienEs = (p: PaidBy | null) => (p === "sebastian" ? "Sebastián" : p === "tatiana" ? "Tatiana" : "falta dato");

export async function ejecutar(a: Accion, c: Ctx, S: PanelSnapshot): Promise<Hecho> {
  switch (a.k) {
    case "cobro": {
      const f = factura(S, a.folio);
      const r = await c.send("/v2/commands/mark-invoice-paid", { invoice_id: f.id, invoice_version: f.version, paid_on: a.fecha, amount: a.monto, note: `Cobro de la factura ${a.folio}. ${DESDE}` });
      const d = await conComprobante(c, "invoice", f.id, a.comprobante);
      return {
        mensaje: `Cobro de la factura ${a.folio} guardado.${d.aviso}`,
        deshacer: async () => { await quitarDoc(c, d.docId); await c.send("/v2/commands/mark-invoice-unpaid", { invoice_id: str(r, "invoice_id"), invoice_version: num(r, "invoice_version"), payment_id: str(r, "payment_id"), note: DESHECHO }); },
      };
    }
    case "anticipo": {
      const { v, version } = caso(S, a.casoId);
      const antes = v.anticipo && v.anticipo.clp ? v.anticipo : null;
      // The command REPLACES the sale's advance (a sale has one): the person has to say so, with the current one on screen.
      if (antes && !a.reemplaza) throw new AccionError(`Esta venta ya tiene un anticipo de ${moneyText(antes.clp)} anotado el ${antes.on}. Marca «cambiar el anticipo» si quieres reemplazarlo; no se guardó nada.`);
      const r = await c.send("/v2/commands/set-case-advance-received", { opportunity_id: a.casoId, opportunity_version: version, advance_received_on: a.fecha, advance_received_clp: a.monto, note: `${antes ? "Anticipo cambiado" : "Anticipo recibido"}. ${DESDE}` });
      return {
        mensaje: antes ? `Anticipo cambiado de ${moneyText(antes.clp)} a ${moneyText(a.monto)}.` : "Anticipo recibido guardado.",
        deshacer: async () => { await c.send("/v2/commands/set-case-advance-received", { opportunity_id: a.casoId, opportunity_version: num(r, "opportunity_version"), advance_received_on: antes?.on ?? null, advance_received_clp: antes?.clp ?? null, note: DESHECHO }); },
      };
    }
    case "anticipo_ligar": {
      const { v, version } = caso(S, a.casoId);
      const f = factura(S, a.folio);
      if (!v.anticipo) throw new AccionError("Esta venta ya no tiene un anticipo suelto. Recarga la página.");
      const r = await c.send("/v2/commands/link-advance-to-invoice", { opportunity_id: a.casoId, opportunity_version: version, invoice_id: f.id, invoice_version: f.version, note: `El anticipo es el primer cobro de la factura ${a.folio}. ${DESDE}` });
      return {
        mensaje: `El anticipo de ${moneyText(v.anticipo.clp)} quedó como el primer cobro de la factura ${a.folio}, con el día en que llegó.`,
        deshacer: async () => { await c.send("/v2/commands/unlink-advance-from-invoice", { opportunity_id: a.casoId, opportunity_version: num(r, "opportunity_version"), invoice_id: str(r, "invoice_id"), invoice_version: num(r, "invoice_version"), payment_id: str(r, "payment_id"), note: DESHECHO }); },
      };
    }
    case "pago_pedidos": {
      // Paid straight to the supplier the orders were also marked paid and re-costed: the undo puts each order back as the snapshot had it.
      const antes = a.pedidoIds.map((id) => S.pedidos.items.find((x) => x.id === id));
      const r = await c.send("/v2/commands/pay-orders-by-partner", { order_ids: a.pedidoIds, paid_to: a.pagadoA, transferred_on: a.fecha, amount_clp: a.monto, note: `Sebastián pagó a ${a.proveedor}. ${DESDE}` });
      const d = await conComprobante(c, "partner_transfer", str(r, "transfer_id"), a.comprobante);
      const volver = a.pagadoA === "proveedor" ? antes.filter((x): x is PedidoFila => !!x) : [];
      return {
        mensaje: `Pago a ${a.proveedor} guardado. ${PUSO_SEBASTIAN} ${a.registra ? fraseConfirma({ socio: socioDe(a.registra), nombre: a.registra }, "entrega") : "La confirma otra persona con su propio acceso."}${d.aviso}`,
        deshacer: a.pagadoA === "proveedor" && volver.length !== antes.length ? null : async () => {
          await quitarDoc(c, d.docId);
          const sep = await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(r, "version"), allocations: [], note: DESHECHO });
          await c.send("/v2/commands/remove-partner-transfer", { transfer_id: str(sep, "transfer_id"), expected_version: num(sep, "version"), reason: DESHECHO, note: DESHECHO });
          for (const o of volver) await c.send("/v2/commands/upsert-supplier-order", { ...cuerpoPedido(o), expected_version: o.version + 1, paid_by: o.pagado_por === "sebastian" || o.pagado_por === "tatiana" ? o.pagado_por : null, note: DESHECHO });
        },
      };
    }
    case "pago_filas": {
      const primera = a.lineas[0];
      // His money paid a purchase document: the same command records his entrega (por confirmar) and the one inverse takes both back.
      const suEntrega = a.pagoCon === "sebastian" && a.lineas.some((l) => l.subject_kind === "purchase_document");
      let docId: string | null = null;
      let aviso = "";
      if (a.comprobante) {
        try { docId = await c.attach(primera.subject_kind, primera.subject_id, a.comprobante); } catch { aviso = " El comprobante no se subió."; }
      }
      let r: Json;
      try {
        r = await c.send("/v2/commands/add-row-payment", { paid_on: a.fecha, paid_by: a.pagoCon, ...(suEntrega ? { with_partner_entrega: true } : {}), ...(docId ? { finance_document_id: docId } : {}), lines: a.lineas, note: `Pago a proveedor. ${DESDE}` });
      } catch (err) {
        await quitarDoc(c, docId).catch(() => undefined); // refused or lost: the receipt must not stay on the row with no payment behind it
        throw err;
      }
      const entrega = suEntrega && r.partner_transfer_id ? await conComprobante(c, "partner_transfer", str(r, "partner_transfer_id"), a.comprobante) : { docId: null, aviso: "" };
      const frase = a.pagoCon === "tatiana" ? PAGO_EMPRESA
        : !suEntrega ? "Anotado como pagado por Sebastián."
        : r.partner_transfer_id ? `${PUSO_SEBASTIAN} ${a.registra ? fraseConfirma({ socio: socioDe(a.registra), nombre: a.registra }, "entrega") : "La confirma otra persona con su propio acceso."}`
        : "Lo que puso Sebastián para esto ya estaba contado: no se suma otra vez.";
      return {
        mensaje: `Pago a proveedor guardado en ${a.lineas.length} ${a.lineas.length === 1 ? "fila" : "filas"}. ${frase}${aviso}${entrega.aviso}`,
        deshacer: async () => { await c.send("/v2/commands/remove-row-payment", { payment_group: str(r, "payment_group"), note: DESHECHO }); await quitarDoc(c, docId); await quitarDoc(c, entrega.docId); },
      };
    }
    case "gasto": {
      const r = await c.send("/v2/commands/upsert-expense", { month: `${a.fecha.slice(0, 7)}-01`, spent_on: a.fecha, category: a.categoria, amount_clp: a.monto, paid_by: a.pagoCon, ...(a.detalle.trim() ? { expense_notes: a.detalle.trim() } : {}), ...(a.retencion ? { retencion_clp: a.retencion } : {}), ...(a.sinIva ? { sin_iva: true } : {}), note: `Gasto de la empresa. ${DESDE}` });
      const d = await conComprobante(c, "expense", str(r, "expense_id"), a.comprobante);
      return {
        mensaje: `Gasto guardado.${d.aviso}`,
        deshacer: async () => { await quitarDoc(c, d.docId); await c.send("/v2/commands/remove-expense", { expense_id: str(r, "expense_id"), expected_version: num(r, "version"), reason: DESHECHO, note: DESHECHO }); },
      };
    }
    case "gasto_editar": {
      // Every field of the expense travels on an edit, or the API would reset what is left out (category, withholding, «sin IVA»).
      const cuerpo = (x: { fecha: Iso; categoria: string; detalle: string; monto: Clp; pagoCon: Socio | null; retencion: Clp; sinIva: boolean }) => ({ month: `${x.fecha.slice(0, 7)}-01`, spent_on: x.fecha, category: x.categoria, amount_clp: x.monto, paid_by: x.pagoCon, ...(x.detalle.trim() ? { expense_notes: x.detalle.trim() } : {}), ...(x.retencion ? { retencion_clp: x.retencion } : {}), sin_iva: x.sinIva });
      const r = await c.send("/v2/commands/upsert-expense", { ...cuerpo(a), expense_id: a.id, expected_version: a.version, note: `Gasto de la empresa corregido. ${DESDE}` });
      return {
        mensaje: "Gasto guardado.",
        deshacer: async () => { await c.send("/v2/commands/upsert-expense", { ...cuerpo(a.antes), expense_id: a.id, expected_version: num(r, "version"), note: DESHECHO }); },
      };
    }
    case "traspaso": {
      const t = TRASPASO[a.tipo];
      const r = await c.send("/v2/commands/upsert-partner-transfer", { partner: t.partner, direction: t.direction, transferred_on: a.fecha, amount_clp: a.monto, paid_to: "empresa", note: `${t.palabra}, registrada por ${a.registra}. ${DESDE}` });
      const d = await conComprobante(c, "partner_transfer", str(r, "transfer_id"), a.comprobante);
      return {
        mensaje: `${t.palabra} ${t.guardado}. ${fraseConfirma({ socio: socioDe(a.registra), nombre: a.registra }, a.tipo)}${d.aviso}`,
        deshacer: async () => { await quitarDoc(c, d.docId); await c.send("/v2/commands/remove-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(r, "version"), reason: DESHECHO, note: DESHECHO }); },
      };
    }
    case "entrega_separada": {
      const t = TRASPASO.entrega;
      const r = await c.send("/v2/commands/upsert-partner-transfer", { partner: t.partner, direction: t.direction, transferred_on: a.fecha, amount_clp: a.monto, paid_to: "empresa", note: `${t.palabra}, registrada por ${a.registra}. ${DESDE}` });
      let sep: Json;
      try {
        sep = await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(r, "version"), allocations: a.lineas as unknown as Json[], note: `Entrega separada. ${DESDE}` });
      } catch (err) {
        // Two commands, no single one for both: when the split fails the entrega is taken back, so nothing is left half done.
        try { await c.send("/v2/commands/remove-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(r, "version"), reason: DESHECHO, note: DESHECHO }); } catch {
          throw new AccionError(`La entrega se guardó pero no se pudo separar entre las compras (${textoError(err)}), y tampoco se pudo deshacer. Revísala en Movimientos antes de volver a intentarlo.`);
        }
        throw new AccionError(`No se pudo separar la entrega entre las compras (${textoError(err)}); la entrega se deshizo para no dejarla a medias. No quedó nada guardado: vuelve a intentarlo.`);
      }
      const d = await conComprobante(c, "partner_transfer", str(r, "transfer_id"), a.comprobante);
      const queda = a.monto - a.lineas.reduce((s, l) => s + l.amount_clp, 0);
      return {
        mensaje: `${t.palabra} guardada y separada en ${a.lineas.length} ${a.lineas.length === 1 ? "compra" : "compras"}${queda > 0 ? `; quedan ${moneyText(queda)} por separar` : ""}. ${fraseConfirma({ socio: socioDe(a.registra), nombre: a.registra }, "entrega")}${d.aviso}`,
        deshacer: async () => {
          await quitarDoc(c, d.docId);
          const vacio = await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(sep, "version"), allocations: [], note: DESHECHO });
          await c.send("/v2/commands/remove-partner-transfer", { transfer_id: str(vacio, "transfer_id"), expected_version: num(vacio, "version"), reason: DESHECHO, note: DESHECHO });
        },
      };
    }
    case "cesion": {
      const f = factura(S, a.folio);
      const ced = await c.send("/v2/commands/cede-invoice", { invoice_id: f.id, expected_version: f.version, ceded_on: a.fecha, factor_name: a.factora.trim(), ...(a.factoraRut.trim() ? { factor_rut: a.factoraRut.trim() } : {}), note: `Factura ${a.folio} cedida. ${DESDE}` });
      const d = await conComprobante(c, "invoice_cession", str(ced, "cession_id"), a.comprobante);
      let pago: Json;
      try {
        pago = await c.send("/v2/commands/record-cession-payout", { cession_id: str(ced, "cession_id"), paid_on: a.fecha, amount_received: a.deposito, retained_amount: 0, ...(d.docId ? { finance_document_id: d.docId } : {}), note: `Depósito de la financiera. ${DESDE}` });
      } catch (err) {
        // Two commands, no single one for both: when the deposit fails, the cession it belongs to is taken back so the invoice is not left half done.
        try {
          await c.send("/v2/commands/undo-invoice-cession", { cession_id: str(ced, "cession_id"), expected_version: num(ced, "version"), note: DESHECHO });
          await quitarDoc(c, d.docId);
        } catch {
          throw new AccionError(`No se guardó el depósito y tampoco se pudo deshacer la cesión: la factura ${a.folio} quedó cedida sin depósito. Revísala en Papeles antes de volver a intentarlo.`);
        }
        throw new AccionError(`No se guardó el depósito (${textoError(err)}); la cesión de la factura ${a.folio} se deshizo para no dejarla a medias. No quedó nada guardado: vuelve a intentarlo.`);
      }
      return {
        mensaje: `Cesión de la factura ${a.folio} y su depósito guardados.${d.aviso}`,
        deshacer: async () => {
          await c.send("/v2/commands/remove-cession-payout", { payout_id: str(pago, "payout_id"), note: DESHECHO });
          await c.send("/v2/commands/undo-invoice-cession", { cession_id: str(ced, "cession_id"), expected_version: num(ced, "version"), note: DESHECHO });
          await quitarDoc(c, d.docId);
        },
      };
    }
    case "f29": {
      const antes = S.impuestos.periodos_f29.find((p) => p.periodo === a.periodo);
      await c.send("/v2/commands/record-tax-period", { period: a.periodo, ...(antes?.version ? { expected_version: antes.version } : {}), paid_on: a.fecha, paid_amount: a.monto, note: `Pago del F29 de ${a.periodo}. ${DESDE}` });
      // The command cannot clear a payment once written: no command takes it back.
      return { mensaje: `F29 de ${a.periodo} guardado.`, deshacer: null };
    }
    case "confirmar": {
      const L = a.ids.map((id) => traspaso(S, id));
      for (const t of L) await c.send("/v2/commands/confirm-partner-transfer", { transfer_id: t.id, expected_version: t.version, note: "Confirmada desde Finanzas (nuevo)." });
      // There is no «unconfirm» command (an edit would leave nobody able to confirm it again).
      return { mensaje: L.length === 1 ? `Confirmado: ${L[0].tipo_texto} de ${moneyText(L[0].monto)}.` : `${L.length} movimientos confirmados.`, deshacer: null };
    }
    case "editar_traspaso": {
      const t = traspaso(S, a.id);
      const cuerpo = (fecha: Iso, monto: Clp, version: number, nota: string): Json => ({
        transfer_id: t.id, expected_version: version, partner: t.socio, direction: DIRECCION[t.tipo], transferred_on: fecha, amount_clp: monto, paid_to: t.pagado_a, ...(t.notas ? { transfer_notes: t.notas } : {}), note: nota,
      });
      const r = await c.send("/v2/commands/upsert-partner-transfer", cuerpo(a.fecha ?? t.fecha, a.monto ?? t.monto, t.version as number, `${t.tipo_texto} corregida. ${DESDE}`));
      return { mensaje: `Se corrigió: ${t.tipo_texto}. Vuelve a quedar por confirmar.${t.estado === "confirmada" ? " «Deshacer» devuelve el dato, no la confirmación." : ""}`, deshacer: async () => { await c.send("/v2/commands/upsert-partner-transfer", cuerpo(t.fecha, t.monto, num(r, "version"), DESHECHO)); } };
    }
    case "quitar_traspaso": {
      const t = traspaso(S, a.id);
      const r = await c.send("/v2/commands/remove-partner-transfer", { transfer_id: t.id, expected_version: t.version, reason: a.motivo, note: a.motivo });
      return { mensaje: `Quitado: ${t.tipo_texto} de ${moneyText(t.monto)}.`, deshacer: async () => { await c.send("/v2/commands/restore-partner-transfer", { transfer_id: t.id, expected_version: num(r, "version"), note: "Devuelto desde Finanzas (nuevo)." }); } };
    }
    case "adjuntar": {
      const id = await c.attach(a.sujeto, a.id, a.archivo, a.tipo);
      return { mensaje: `Archivo «${a.archivo.name}» adjuntado.`, deshacer: () => quitarDoc(c, id) };
    }
    case "quitar_archivo": {
      await c.send("/v2/commands/remove-finance-document", { document_id: a.docId, note: a.motivo });
      return { mensaje: `Archivo «${a.nombre}» quitado: queda en el Registro con su motivo.`, deshacer: async () => { await c.send("/v2/commands/restore-finance-document", { document_id: a.docId, note: "Devuelto desde Finanzas (nuevo)." }); } };
    }
    case "oc_adjuntar": {
      const id = await c.attachOc(a.casoId, a.archivo);
      return { mensaje: `OC «${a.archivo.name}» adjuntada a la venta.`, deshacer: () => c.removeOc(id, DESHECHO) };
    }
    case "oc_adjuntar_con": {
      const id = await c.attachOc(a.casoId, a.eleccion, { kind: a.tipo, numero: a.numero, nota: a.nota });
      const que = a.tipo === "supplier_order" ? "Pedido a proveedor" : "OC";
      return { mensaje: `${que}${a.numero.trim() ? ` N.º ${a.numero.trim()}` : ""} adjuntado a la venta.`, deshacer: () => c.removeOc(id, DESHECHO) };
    }
    case "separar": {
      const t = traspaso(S, a.id);
      if (t.asignado > 0 && !t.asignaciones?.length) throw new AccionError("No sé a qué se separó esta entrega. Recarga la página y vuelve a intentarlo.");
      const antes = (t.asignaciones ?? []).map(lineaDe);
      const r = await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: t.id, expected_version: t.version, allocations: a.lineas as unknown as Json[], note: `Entrega separada. ${DESDE}` });
      const queda = t.monto - a.lineas.reduce((s, l) => s + l.amount_clp, 0);
      return {
        mensaje: `Entrega de ${moneyText(t.monto)} separada en ${a.lineas.length} ${a.lineas.length === 1 ? "línea" : "líneas"}: ${queda > 0 ? `queda por separar ${moneyText(queda)}` : "no queda nada por separar"}.`,
        deshacer: async () => { await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: t.id, expected_version: num(r, "version"), allocations: antes, note: DESHECHO }); },
      };
    }
    case "traspaso_restaurar": {
      const t = traspaso(S, a.id);
      const r = await c.send("/v2/commands/restore-partner-transfer", { transfer_id: t.id, expected_version: t.version, note: `Devuelto desde Finanzas (nuevo).` });
      return { mensaje: `${t.tipo_texto} de ${moneyText(t.monto)} del ${t.fecha} devuelto.`, deshacer: async () => { await c.send("/v2/commands/remove-partner-transfer", { transfer_id: t.id, expected_version: num(r, "version"), reason: DESHECHO, note: DESHECHO }); } };
    }
    case "f29_mes": {
      const antes = S.impuestos.periodos_f29.find((p) => p.periodo === a.periodo);
      const r = await c.send("/v2/commands/record-tax-period", { period: a.periodo, ...(antes?.version ? { expected_version: antes.version } : {}), ...a.args } as Json);
      // The command only writes what it is given and cannot clear a field: it can put a value back only where the month had one.
      const previo: Record<keyof typeof a.args, number | string | undefined> = { ppm_rate: antes?.ppm_tasa ?? undefined, ppm_amount: antes?.ppm ?? undefined, f29_total: antes?.total_f29 || undefined, paid_on: antes?.pagado_el ?? undefined, paid_amount: antes?.pagado || undefined, tax_notes: antes?.nota };
      const tocados = (Object.keys(a.args) as Array<keyof typeof a.args>).filter((k) => a.args[k] !== undefined);
      const vuelve = antes?.version && tocados.length && tocados.every((k) => previo[k] !== undefined);
      return {
        mensaje: `F29 de ${a.periodo} guardado.${vuelve ? "" : " Para quitarlo, abre el mes en «Meses anteriores» y usa «Quitar este F29»."}`,
        deshacer: vuelve ? async () => { await c.send("/v2/commands/record-tax-period", { period: a.periodo, expected_version: num(r, "version"), ...Object.fromEntries(tocados.map((k) => [k, previo[k]])), note: DESHECHO }); } : null,
      };
    }
    case "f29_quitar": {
      const mes = S.impuestos.periodos_f29.find((p) => p.periodo === a.periodo);
      if (!mes?.version) throw new AccionError(`No encuentro un F29 anotado de ${a.periodo}. Recarga la página y vuelve a intentarlo.`);
      const r = await c.send("/v2/commands/remove-tax-period", { period: a.periodo, expected_version: mes.version, clear_payment: a.conPago, note: a.motivo });
      const antes = (r.before ?? {}) as Json;
      const valores = Object.fromEntries((["vat_debit", "vat_credit", "carried_credit", "ppm_rate", "ppm_amount", "f29_total", "paid_on", "paid_amount"] as const).filter((k) => antes[k] != null).map((k) => [k, antes[k]]));
      return {
        mensaje: `F29 de ${a.periodo} quitado: el mes vuelve a «falta anotar». Queda en el Registro con su motivo.`,
        deshacer: async () => { await c.send("/v2/commands/record-tax-period", { period: a.periodo, expected_version: num(r, "version"), ...valores, ...(antes.notes ? { tax_notes: antes.notes } : {}), note: DESHECHO }); },
      };
    }
    case "convenio_quitar": {
      const cv = S.impuestos.convenios.find((x) => x.id === a.id);
      if (!cv) throw new AccionError("No encuentro ese convenio. Recarga la página y vuelve a intentarlo.");
      await c.send("/v2/commands/remove-tgr-agreement", { agreement_id: cv.id, note: a.motivo });
      return { mensaje: `Convenio ${cv.resolucion} quitado: queda en el Registro con su motivo.`, deshacer: async () => { await c.send("/v2/commands/record-tgr-agreement", convenioCuerpo(cv, "Devuelto desde Finanzas (nuevo).")); } };
    }
    case "oc_quitar": {
      await c.removeOc(a.docId, a.motivo);
      return { mensaje: `OC «${a.nombre}» quitada de la venta. Para devolverla, adjunta el archivo otra vez.`, deshacer: null };
    }
    case "monto_oc": {
      const { v, version } = caso(S, a.casoId);
      const antes = v.monto_oc?.neto ?? null;
      const r = await c.send("/v2/commands/set-won-amount", { opportunity_id: a.casoId, opportunity_version: version, won_net: a.neto, note: a.motivo || "Se vuelve al monto de la cotización." });
      return {
        mensaje: a.neto === null ? "Se usa el monto de la cotización." : "Monto según la OC guardado.",
        deshacer: async () => { await c.send("/v2/commands/set-won-amount", { opportunity_id: a.casoId, opportunity_version: num(r, "opportunity_version"), won_net: antes, note: DESHECHO }); },
      };
    }
    case "repartida": {
      const { v, version } = caso(S, a.casoId);
      const r = await c.send("/v2/commands/set-case-distributed", { opportunity_id: a.casoId, opportunity_version: version, distributed_on: a.dia });
      return {
        mensaje: a.dia ? "Venta marcada como repartida." : "La venta vuelve a estar sin repartir.",
        deshacer: async () => { await c.send("/v2/commands/set-case-distributed", { opportunity_id: a.casoId, opportunity_version: num(r, "opportunity_version"), distributed_on: v.repartida_el }); },
      };
    }
    case "banco_anotar": {
      const r = await c.send("/v2/commands/record-bank-balance", { read_on: a.fecha, account: a.cuenta.trim() || "todas", amount_clp: a.monto, ...(a.nota.trim() ? { balance_note: a.nota.trim() } : {}), note: `Saldo del banco leído. ${DESDE}` });
      return {
        mensaje: `Saldo del banco anotado: ${moneyText(a.monto)} al ${a.fecha}.`,
        deshacer: async () => { await c.send("/v2/commands/remove-bank-balance", { balance_id: str(r, "balance_id"), note: DESHECHO }); },
      };
    }
    case "banco_quitar": {
      const b = S.movimientos.resumen.saldo_banco_real;
      if (!b || b.id !== a.id) throw new AccionError("Esa lectura del banco ya no está. Recarga la página.");
      await c.send("/v2/commands/remove-bank-balance", { balance_id: a.id, note: a.motivo });
      return {
        mensaje: "Lectura del banco quitada.",
        deshacer: async () => { await c.send("/v2/commands/record-bank-balance", { read_on: b.fecha, account: b.cuenta, amount_clp: b.clp, ...(b.detalle && !b.detalle.startsWith("saldo de «") ? { balance_note: b.detalle } : {}), note: "Devuelto desde Finanzas (nuevo)." }); },
      };
    }
    case "tesoreria_totales": {
      await c.send("/v2/commands/record-tgr-giro-totals", { read_on: a.fecha, giros: a.giros, note: `Total con recargos leído en Tesorería. ${DESDE}` });
      return { mensaje: `Totales de Tesorería anotados (${a.giros.length} ${a.giros.length === 1 ? "giro" : "giros"}).`, deshacer: null };
    }
    case "convenio_anotar": {
      const r = await c.send("/v2/commands/record-tgr-agreement", {
        resolution: a.resolucion.trim(), agreed_on: a.fecha, giro_folios: a.giros, total_clp: a.total, has_condonacion: a.condonacion, ...(a.nota.trim() ? { agreement_note: a.nota.trim() } : {}),
        instalments: a.cuotas.map((q) => ({ number: q.numero, due_on: q.vence, amount_clp: q.monto })), note: `Convenio de la Tesorería. ${DESDE}`,
      });
      return {
        mensaje: `Convenio ${a.resolucion.trim()} anotado con ${a.cuotas.length} ${a.cuotas.length === 1 ? "cuota" : "cuotas"}.`,
        deshacer: async () => { await c.send("/v2/commands/remove-tgr-agreement", { agreement_id: str(r, "agreement_id"), note: DESHECHO }); },
      };
    }
    case "cuota_pagada": {
      const r = await c.send("/v2/commands/record-tgr-instalment-payment", { instalment_id: a.id, expected_version: a.version, paid_on: a.fecha, paid_amount_clp: a.monto, note: `Cuota ${a.numero} pagada. ${DESDE}` });
      return { mensaje: `Cuota ${a.numero} marcada como pagada.`, deshacer: async () => { await c.send("/v2/commands/remove-tgr-instalment-payment", { instalment_id: a.id, expected_version: num(r, "version"), note: DESHECHO }); } };
    }
    case "cuota_no_pagada": {
      const r = await c.send("/v2/commands/remove-tgr-instalment-payment", { instalment_id: a.id, expected_version: a.version, note: a.motivo ?? `Cuota ${a.numero}: no estaba pagada. ${DESDE}` });
      return { mensaje: `Cuota ${a.numero} ya no figura como pagada.`, deshacer: async () => { await c.send("/v2/commands/record-tgr-instalment-payment", { instalment_id: a.id, expected_version: num(r, "version"), paid_on: a.fecha, paid_amount_clp: a.monto, note: "Devuelto desde Finanzas (nuevo)." }); } };
    }
    case "cesion_vence": {
      const r = await c.send("/v2/commands/set-cession-client-due", { cession_id: a.cesionId, expected_version: a.version, client_due_on: a.dia, note: `Día en que el cliente debe pagar a la financiera. ${DESDE}` });
      return {
        mensaje: a.dia ? `Anotado: el cliente debe pagar a la financiera el ${a.dia}.` : "Se quitó el día en que el cliente debe pagar a la financiera.",
        deshacer: async () => { await c.send("/v2/commands/set-cession-client-due", { cession_id: a.cesionId, expected_version: num(r, "version"), client_due_on: a.antes, note: DESHECHO }); },
      };
    }
    case "cesion_cliente_pago": {
      const r = await c.send("/v2/commands/record-cession-client-payment", { cession_id: a.cesionId, expected_version: a.version, paid_on: a.fecha, note: `El cliente pagó a la financiera. ${DESDE}` });
      return { mensaje: `Anotado: el cliente pagó a la financiera el ${a.fecha}.`, deshacer: async () => { await c.send("/v2/commands/remove-cession-client-payment", { cession_id: a.cesionId, expected_version: num(r, "version"), note: DESHECHO }); } };
    }
    case "cesion_cliente_no_pago": {
      const r = await c.send("/v2/commands/remove-cession-client-payment", { cession_id: a.cesionId, expected_version: a.version, note: a.motivo ?? `El cliente no había pagado a la financiera. ${DESDE}` });
      return { mensaje: "Se quitó «el cliente ya pagó a la financiera».", deshacer: async () => { await c.send("/v2/commands/record-cession-client-payment", { cession_id: a.cesionId, expected_version: num(r, "version"), paid_on: a.fecha, note: "Devuelto desde Finanzas (nuevo)." }); } };
    }
    case "pedido_fecha": {
      const hechos: Array<{ p: PedidoRef; version: number }> = [];
      for (const p of a.pedidos) {
        const r = await c.send("/v2/commands/set-assumed-pay-on", { order_id: p.id, expected_version: p.version, assumed_pay_on: a.dia, note: `Día supuesto de pago. ${DESDE}` });
        hechos.push({ p, version: num(r, "version") });
      }
      return {
        mensaje: a.dia ? `Día supuesto de pago anotado: ${a.dia.split("-").reverse().join("-")}. ${SOLO_DIA}` : "Se quitó el día supuesto de pago.",
        deshacer: async () => { for (const h of hechos) await c.send("/v2/commands/set-assumed-pay-on", { order_id: h.p.id, expected_version: h.version, assumed_pay_on: h.p.fecha_supuesta, note: DESHECHO }); },
      };
    }
    case "envio_estimacion": {
      // setting: on the first order (the newest typed one counts for the whole shipment); clearing: on every order that carries one
      const quien = a.clp === null ? a.pedidos.filter((p) => p.import_estimate_clp !== null) : a.pedidos.slice(0, 1);
      if (!quien.length) throw new AccionError(a.pedidos.length ? "Este envío no tiene una estimación anotada que quitar." : "No encuentro el pedido de este envío.");
      const hechos: Array<{ p: PedidoRef; version: number }> = [];
      for (const p of quien) {
        const r = await c.send("/v2/commands/set-import-estimate", { order_id: p.id, expected_version: p.version, import_estimate_clp: a.clp, note: `Estimación de flete y aduana del envío (neto). ${DESDE}` });
        hechos.push({ p, version: num(r, "version") });
      }
      return {
        mensaje: a.clp === null ? "Se quitó la estimación anotada: vuelve la de las cotizaciones." : `Estimación de flete y aduana anotada: ${moneyText(a.clp)} neto para todo el envío.`,
        // The old value goes back WITH its old day and author: otherwise the undone one would look like the newest typed and win over the shipment's other orders.
        deshacer: async () => { for (const h of hechos) await c.send("/v2/commands/set-import-estimate", { order_id: h.p.id, expected_version: h.version, import_estimate_clp: h.p.import_estimate_clp, ...(h.p.import_estimate_clp !== null && h.p.import_estimate_at && h.p.import_estimate_by_id ? { restore_at: h.p.import_estimate_at, restore_by_operator_id: h.p.import_estimate_by_id } : {}), note: DESHECHO }); },
      };
    }
    case "pedido_guardar": {
      const antes = a.antes;
      const args = { ...a.args, ...(antes?.cotizacion_id && !a.args.quote_id ? { quote_id: antes.cotizacion_id } : {}) };
      const r = await c.send("/v2/commands/upsert-supplier-order", { ...args, note: `${antes ? "Pedido cambiado" : "Pedido agregado"}. ${DESDE}` });
      const fx = fxReceiptText(r as { amount_clp?: number; fx?: { currency: string; rate: number; as_of: string; estimado: boolean } | null });
      return {
        mensaje: `${antes ? "Pedido guardado" : "Pedido agregado"}${fx ? `. ${fx}` : "."}`,
        deshacer: async () => {
          if (antes) await c.send("/v2/commands/upsert-supplier-order", { ...cuerpoPedido(antes), expected_version: num(r, "version"), paid_by: antes.pagado_por === "sebastian" || antes.pagado_por === "tatiana" ? antes.pagado_por : null, note: DESHECHO });
          else await c.send("/v2/commands/remove-supplier-order", { order_id: str(r, "order_id"), expected_version: num(r, "version"), note: DESHECHO });
        },
      };
    }
    case "pedido_quitar": {
      const r = await c.send("/v2/commands/remove-supplier-order", { order_id: a.id, expected_version: a.version, note: a.motivo });
      return {
        mensaje: `Pedido «${a.nombre}» quitado: queda en el Registro con su motivo.`,
        deshacer: async () => { await c.send("/v2/commands/restore-supplier-order", { order_id: a.id, expected_version: num(r, "version"), note: "Devuelto desde Finanzas (nuevo)." }); },
      };
    }
    case "pago_quitar": {
      await c.send("/v2/commands/remove-row-payment", { payment_group: a.grupo, note: a.motivo ?? `Pago quitado. ${DESDE}` });
      return { mensaje: `Pago a proveedor quitado: ${a.etiqueta}.`, deshacer: async () => { await c.send("/v2/commands/restore-row-payment", { payment_group: a.grupo, note: "Devuelto desde Finanzas (nuevo)." }); } };
    }
    case "payee": {
      const r = await c.send("/v2/commands/upsert-supplier-payee", { supplier_key: a.supplierKey, details: a.details.trim(), ...(a.version !== null ? { expected_version: a.version } : {}), note: `${a.antes ? "Datos de pago cambiados" : "Datos de pago escritos"}. ${DESDE}` });
      return {
        mensaje: `Datos de pago de ${a.nombre} guardados: aparecen en cada uno de sus pedidos y en el mensaje para Sebastián.`,
        // The first time there is nothing to go back to: no command deletes a payee.
        deshacer: a.antes === null ? null : async () => { await c.send("/v2/commands/upsert-supplier-payee", { supplier_key: a.supplierKey, details: a.antes, expected_version: num(r, "version"), note: DESHECHO }); },
      };
    }
    case "pagado_por": {
      const r = await c.send("/v2/commands/set-paid-by", { subject_kind: a.sujeto, subject_id: a.id, expected_version: a.version, paid_by: a.valor, note: `Pagó con. ${DESDE}` });
      return {
        mensaje: `Pagó con: ${quienEs(a.valor)} (${a.nombre}).`,
        deshacer: async () => { await c.send("/v2/commands/set-paid-by", { subject_kind: a.sujeto, subject_id: a.id, expected_version: num(r, "version"), paid_by: a.antes, note: DESHECHO }); },
      };
    }
    case "pagado_el": {
      const r = await c.send("/v2/commands/set-paid-on", { subject_kind: a.sujeto, subject_id: a.id, expected_version: a.version, paid_on: a.valor, note: `Fecha de pago. ${DESDE}` });
      return {
        mensaje: a.valor ? `Pagado el ${a.valor} (${a.nombre}).` : `Fecha de pago quitada (${a.nombre}).`,
        deshacer: async () => { await c.send("/v2/commands/set-paid-on", { subject_kind: a.sujeto, subject_id: a.id, expected_version: num(r, "version"), paid_on: a.antes, note: DESHECHO }); },
      };
    }
    case "pagado_lote": {
      const api = {
        setPaidBy: (kind: PaidSubject, id: string, version: number, p: PaidBy | null) => c.send("/v2/commands/set-paid-by", { subject_kind: kind, subject_id: id, expected_version: version, paid_by: p, note: `Pagó con, varias filas. ${DESDE}` }),
        setPaidOn: (kind: PaidSubject, id: string, version: number, day: Iso | null) => c.send("/v2/commands/set-paid-on", { subject_kind: kind, subject_id: id, expected_version: version, paid_on: day, note: `Pagado el, varias filas. ${DESDE}` }),
      };
      const res = await applyBulk(a.filas, a.cambio, api, plainError, (n) => a.progreso?.(n, a.filas.length));
      a.fallas?.(res.failed.map((f) => ({ id: f.row.id, nombre: a.nombres[f.row.id] ?? f.row.id, motivo: f.reason })));
      if (!res.done.length) throw new AccionError(res.failed.length ? `No se guardó ninguna fila: ${res.failed[0].reason}` : "No había filas que guardar.");
      return {
        mensaje: `${res.done.length} ${res.done.length === 1 ? "fila guardada" : "filas guardadas"}${res.failed.length ? `, ${res.failed.length} con problema (siguen elegidas)` : ""}.`,
        deshacer: async () => { const mal = await undoBulk(res.applied, api); if (mal) throw new AccionError(`Se deshizo, pero ${mal} ${mal === 1 ? "fila no volvió" : "filas no volvieron"}: revísalas.`); },
      };
    }
    case "compra_enlace": {
      const r = await c.send("/v2/commands/link-order-document", { supplier_order_id: a.pedidoId, purchase_document_id: a.documentoId, kind: a.tipo, note: `${a.tipo === "distinta" ? "Son compras distintas" : "Es la misma compra"}. ${DESDE}` });
      return {
        mensaje: a.tipo === "distinta" ? "Guardado: son compras distintas." : "Guardado: es la misma compra; el costo de la venta usa la factura.",
        deshacer: async () => { await c.send("/v2/commands/unlink-order-document", { link_id: str(r, "link_id"), expected_version: num(r, "version"), reason: DESHECHO, note: DESHECHO }); },
      };
    }
    case "compra_venta": {
      const hechas: string[] = [], mal: Array<{ nombre: string; motivo: string }> = [];
      for (const d of a.documentos) {
        try { await c.send("/v2/commands/allocate-purchase", { purchase_document_id: d.id, allocations: [{ opportunity_id: a.casoId, share: 1 }], note: `Venta de la compra. ${DESDE}` }); hechas.push(d.id); } catch (e) { mal.push({ nombre: d.nombre, motivo: plainError(e) }); }
      }
      a.fallas?.(mal);
      if (!hechas.length) throw new AccionError(`No se asignó ninguna compra: ${mal[0]?.motivo ?? "no había compras"}`);
      return {
        mensaje: `${hechas.length} ${hechas.length === 1 ? "compra asignada" : "compras asignadas"} a la venta${mal.length ? `, ${mal.length} con problema (siguen elegidas)` : ""}.`,
        // The purchases had no sale before (that is the only time this is offered): clearing the split puts them back.
        deshacer: async () => { for (const id of hechas) await c.send("/v2/commands/allocate-purchase", { purchase_document_id: id, allocations: [], note: DESHECHO }); },
      };
    }
    case "ceder": {
      const f = factura(S, a.folio);
      const r = await c.send("/v2/commands/cede-invoice", { invoice_id: f.id, expected_version: f.version, ceded_on: a.fecha, factor_name: a.factora.trim(), ...(a.factoraRut?.trim() ? { factor_rut: a.factoraRut.trim() } : {}), ...(a.monto ? { amount_ceded: a.monto } : {}), note: `Factura ${a.folio} cedida. ${DESDE}` });
      return {
        mensaje: `Factura ${a.folio} cedida a ${a.factora.trim()}: falta anotar lo que deposite.`,
        deshacer: async () => { await c.send("/v2/commands/undo-invoice-cession", { cession_id: str(r, "cession_id"), expected_version: num(r, "version"), note: DESHECHO }); },
      };
    }
    case "liquidar": {
      const i = cesion(S, a.cesionId);
      const d = await conComprobante(c, "invoice_cession", a.cesionId, a.comprobante);
      const release = a.modo === "liberacion";
      const r = await c.send(release ? "/v2/commands/record-cession-release" : "/v2/commands/record-cession-payout", {
        cession_id: a.cesionId, paid_on: a.fecha, amount_received: a.recibido, ...(!release && a.retenido ? { retained_amount: a.retenido } : {}), ...(d.docId ? { finance_document_id: d.docId } : {}),
        note: `${release ? "Retención liberada" : "Depósito de la financiera"} (factura ${i.factura}). ${DESDE}`,
      });
      return {
        mensaje: `${release ? "Retención liberada" : "Liquidación"} de la factura ${i.factura} guardada.${d.aviso}`,
        deshacer: async () => { await c.send("/v2/commands/remove-cession-payout", { payout_id: str(r, "payout_id"), note: DESHECHO }); await quitarDoc(c, d.docId); },
      };
    }
    case "liquidacion_quitar": {
      const i = cesion(S, a.cesionId), l = a.liquidacion;
      await c.send("/v2/commands/remove-cession-payout", { payout_id: l.id, note: a.motivo });
      return {
        mensaje: `${l.tipo === "liberacion" ? "Liberación" : "Liquidación"} del ${l.fecha} quitada de la factura ${i.factura}: queda en el Registro con su motivo.`,
        deshacer: async () => {
          await c.send(l.tipo === "liberacion" ? "/v2/commands/record-cession-release" : "/v2/commands/record-cession-payout", {
            cession_id: a.cesionId, paid_on: l.fecha, amount_received: l.monto, ...(l.tipo === "liquidacion" && l.retenido ? { retained_amount: l.retenido } : {}), ...(l.documento ? { finance_document_id: l.documento } : {}), note: "Devuelta desde Finanzas (nuevo).",
          });
        },
      };
    }
    case "cesion_deshacer": {
      const i = cesion(S, a.cesionId), f = factura(S, i.factura);
      if (i.liquidaciones.length) throw new AccionError("Esta cesión tiene liquidaciones anotadas: quítalas primero (la ✕ de cada una) y vuelve a intentarlo.");
      await c.send("/v2/commands/undo-invoice-cession", { cession_id: i.cesion_id, expected_version: i.cesion_version, note: a.motivo });
      return {
        mensaje: `Cesión de la factura ${i.factura} deshecha: vuelve a ser una factura normal.`,
        // The cession comes back as a NEW one with the same company, day and amount; the day the client owes and what was marked paid are typed again here, its papers are not carried.
        deshacer: async () => {
          const r = await c.send("/v2/commands/cede-invoice", { invoice_id: f.id, expected_version: f.version, ceded_on: i.cedida_el, factor_name: i.factora, ...(i.factora_rut ? { factor_rut: i.factora_rut } : {}), amount_ceded: i.monto_cedido_con_iva, note: DESHECHO });
          let v = num(r, "version");
          if (i.vence_cliente_a_factora) v = num(await c.send("/v2/commands/set-cession-client-due", { cession_id: str(r, "cession_id"), expected_version: v, client_due_on: i.vence_cliente_a_factora, note: DESHECHO }), "version");
          if (i.cliente_pago_a_la_factora) await c.send("/v2/commands/record-cession-client-payment", { cession_id: str(r, "cession_id"), expected_version: v, paid_on: i.cliente_pago_a_la_factora.fecha, note: DESHECHO });
        },
      };
    }
    case "cobro_convertir": {
      pagoDe(S, a.folio, a.pagoId); // refuses when the payment is not in the snapshot any more
      await c.send("/v2/commands/convert-payment-to-payout", { payment_id: a.pagoId, note: `Era la liquidación de la financiera (factura ${a.folio}). ${DESDE}` });
      // No inverse: while the invoice is ceded the API refuses a client payment. The deposit can be taken off from its own row.
      return { mensaje: `El cobro de la factura ${a.folio} quedó como liquidación de la financiera. Para volver atrás, quita esa liquidación (✕): un cobro del cliente no se puede anotar en una factura cedida.`, deshacer: null };
    }
    case "cobro_corregir": {
      const f = factura(S, a.folio), antes = pagoDe(S, a.folio, a.pagoId);
      const quitado = await c.send("/v2/commands/mark-invoice-unpaid", { invoice_id: f.id, invoice_version: f.version, payment_id: a.pagoId, note: `Cobro corregido (se quita el pago equivocado). ${DESDE}` });
      let nuevo: Json;
      try { nuevo = await c.send("/v2/commands/mark-invoice-paid", { invoice_id: f.id, invoice_version: num(quitado, "invoice_version"), paid_on: a.fecha, amount: a.monto, note: `Cobro corregido de la factura ${a.folio}. ${DESDE}` }); } catch (e) {
        // the right one did not go in: put the old one back so the invoice is not left unpaid by this
        try { await c.send("/v2/commands/mark-invoice-paid", { invoice_id: f.id, invoice_version: num(quitado, "invoice_version"), paid_on: antes.fecha, amount: antes.monto, note: DESHECHO }); } catch { throw new AccionError(`${textoError(e)} Además no se pudo devolver el cobro anterior: vuelve a anotarlo (${antes.fecha}, ${moneyText(antes.monto)}).`); }
        throw e;
      }
      return {
        mensaje: `Cobro de la factura ${a.folio} corregido: ${a.fecha}, ${moneyText(a.monto)} con IVA.`,
        deshacer: async () => {
          const q = await c.send("/v2/commands/mark-invoice-unpaid", { invoice_id: str(nuevo, "invoice_id"), invoice_version: num(nuevo, "invoice_version"), payment_id: str(nuevo, "payment_id"), note: DESHECHO });
          await c.send("/v2/commands/mark-invoice-paid", { invoice_id: str(nuevo, "invoice_id"), invoice_version: num(q, "invoice_version"), paid_on: antes.fecha, amount: antes.monto, note: DESHECHO });
        },
      };
    }
    case "cobro_quitar": {
      const f = factura(S, a.folio), antes = pagoDe(S, a.folio, a.pagoId);
      const r = await c.send("/v2/commands/mark-invoice-unpaid", { invoice_id: f.id, invoice_version: f.version, payment_id: a.pagoId, note: a.motivo ?? `Cobro quitado. ${DESDE}` });
      return {
        mensaje: `Cobro del ${antes.fecha} (${moneyText(antes.monto)}) quitado de la factura ${a.folio}: queda en el Registro.`,
        deshacer: async () => { await c.send("/v2/commands/mark-invoice-paid", { invoice_id: str(r, "invoice_id"), invoice_version: num(r, "invoice_version"), paid_on: antes.fecha, amount: antes.monto, note: DESHECHO }); },
      };
    }
    case "pago_directo_quitar": {
      const t = traspaso(S, a.id);
      const reparto = t.asignaciones ?? [];
      if (t.asignado > 0 && !reparto.length) throw new AccionError("No sé a qué se separó este pago. Recarga la página y vuelve a intentarlo.");
      const pedidos = t.pagado_a === "proveedor" ? reparto.filter((x) => x.destino.tipo === "supplier_order").map((x) => S.pedidos.items.find((p) => p.id === x.destino.id)).filter((p): p is PedidoFila => !!p) : [];
      // 1) the split is emptied (the API refuses to remove an entrega that is still split), 2) the entrega is removed with the reason, 3) the orders it paid are open again
      const vacio = await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: t.id, expected_version: t.version, allocations: [], note: `Se vacía lo separado para quitar el pago. ${DESDE}` });
      let quitado: Json;
      try { quitado = await c.send("/v2/commands/remove-partner-transfer", { transfer_id: t.id, expected_version: num(vacio, "version"), reason: a.motivo, note: a.motivo }); } catch (e) {
        try { await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: t.id, expected_version: num(vacio, "version"), allocations: reparto.map(lineaDe), note: DESHECHO }); } catch { /* the split stays empty: the next read shows it */ }
        throw e;
      }
      const abiertos: Array<{ o: PedidoFila; version: number }> = [];
      for (const o of pedidos) {
        const r = await c.send("/v2/commands/upsert-supplier-order", { ...cuerpoPedido({ ...o, pagado_el_dicho: null }), expected_version: o.version, paid_by: null, note: `El pago se quitó: el pedido vuelve a estar sin pagar. ${DESDE}` });
        abiertos.push({ o, version: num(r, "version") });
      }
      return {
        mensaje: `Pago de ${moneyText(t.monto)} del ${t.fecha} quitado${abiertos.length ? `; ${abiertos.length === 1 ? "su pedido vuelve" : `sus ${abiertos.length} pedidos vuelven`} a «sin pagar»` : ""}. Queda en el Registro con su motivo.`,
        deshacer: async () => {
          const v = await c.send("/v2/commands/restore-partner-transfer", { transfer_id: t.id, expected_version: num(quitado, "version"), note: DESHECHO });
          if (reparto.length) await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: t.id, expected_version: num(v, "version"), allocations: reparto.map(lineaDe), note: DESHECHO });
          for (const h of abiertos) await c.send("/v2/commands/upsert-supplier-order", { ...cuerpoPedido(h.o), expected_version: h.version, paid_by: h.o.pagado_por === "sebastian" || h.o.pagado_por === "tatiana" ? h.o.pagado_por : null, note: DESHECHO });
        },
      };
    }
    case "compra_reparto": {
      for (const d of a.documentos) await c.send("/v2/commands/allocate-purchase", { purchase_document_id: d.id, allocations: a.reparto, note: `Venta(s) de la importación. ${DESDE}` });
      return {
        mensaje: a.reparto.length ? `${a.documentos.length} ${a.documentos.length === 1 ? "documento asignado" : "documentos asignados"} a ${a.reparto.length} ${a.reparto.length === 1 ? "venta" : "ventas"}.` : `${a.documentos.length} ${a.documentos.length === 1 ? "documento queda" : "documentos quedan"} sin asignar.`,
        deshacer: async () => { for (const d of a.documentos) await c.send("/v2/commands/allocate-purchase", { purchase_document_id: d.id, allocations: d.antes, note: DESHECHO }); },
      };
    }
    case "compra_clase": {
      await c.send("/v2/commands/reclassify-purchase", { purchase_document_id: a.id, classification: a.a, note: a.a === "gasto" ? `Es un gasto. ${DESDE}` : `No es gasto: es mercadería. ${DESDE}` });
      return {
        mensaje: a.a === "gasto" ? `«${a.nombre}» ahora es un gasto.` : `«${a.nombre}» ahora es mercadería: ya se puede asignar a una venta.`,
        deshacer: async () => { await c.send("/v2/commands/reclassify-purchase", { purchase_document_id: a.id, classification: a.a === "gasto" ? "mercaderia" : "gasto", note: DESHECHO }); },
      };
    }
  }
}
