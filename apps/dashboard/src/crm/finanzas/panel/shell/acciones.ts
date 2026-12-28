/**
 * Every thing the tabs of «Finanzas (nuevo)» can SAVE, as one typed list (`Accion`) and, for each, the existing
 * `/v2/commands/*` call it makes and the inverse command «Deshacer» sends. Nothing here computes money: the browser
 * sends what the person typed and the API answers; the store then reloads the snapshot, which is the truth.
 * A command that needs the version of a row reads it first (`Refs`): the snapshot does not carry versions.
 */
import { newCaseCommandKey } from "../../../caseCommands";
import { fetchFinanceIva, fetchFinanceVenta, post } from "../../financeApi";
import { attachDocument, type DocSubject } from "../../nueva/docsApi";
import { fetchVentaInvoices } from "../../nueva/facturasApi";
import type { PaymentLine } from "../../nueva/gastosApi";
import { fetchMiPlata, type Transfer } from "../../nueva/plataApi";
import { moneyText } from "../kit/Monto";
import type { Clp, Iso, Socio } from "../snapshot/types";

export const NOMBRE: Record<Socio, string> = { tatiana: "Tatiana", sebastian: "Sebastián" };
export const otro = (w: Socio): Socio => (w === "tatiana" ? "sebastian" : "tatiana");

export type TraspasoTipo = "entrega" | "devolucion" | "adelanto";
const TRASPASO: Record<TraspasoTipo, { partner: Socio; direction: "in" | "out"; palabra: string }> = {
  entrega: { partner: "sebastian", direction: "in", palabra: "Entrega de Sebastián" },
  devolucion: { partner: "sebastian", direction: "out", palabra: "Devolución a Sebastián" },
  adelanto: { partner: "tatiana", direction: "out", palabra: "Adelanto de Tatiana" },
};

export type Accion =
  /** A client paid money on an invoice (`mark-invoice-paid`). */
  | { k: "cobro"; folio: number; fecha: Iso; monto: Clp; comprobante?: File | null }
  /** A client paid before any invoice (`set-case-advance-received`). */
  | { k: "anticipo"; casoId: string; fecha: Iso; monto: Clp; comprobante?: null }
  /** Sebastián paid one or several supplier orders (`pay-orders-by-partner`). */
  | { k: "pago_pedidos"; pedidoIds: string[]; pagadoA: "empresa" | "proveedor"; fecha: Iso; monto: Clp; proveedor: string; comprobante?: File | null }
  /** One payment over purchase rows or orders (`add-row-payment`). */
  | { k: "pago_filas"; fecha: Iso; pagoCon: Socio; lineas: PaymentLine[]; comprobante?: File | null }
  /** A company expense (`upsert-expense`). */
  | { k: "gasto"; fecha: Iso; categoria: string; detalle: string; monto: Clp; pagoCon: Socio; comprobante?: File | null }
  /** A transfer between a partner and the company (`upsert-partner-transfer`), to be confirmed by the other. */
  | { k: "traspaso"; tipo: TraspasoTipo; fecha: Iso; monto: Clp; registra: Socio; comprobante?: File | null }
  /** A cession of an invoice and what the financing company deposited (`cede-invoice` + `record-cession-payout`). */
  | { k: "cesion"; folio: number; fecha: Iso; factora: string; factoraRut: string; deposito: Clp; comprobante?: File | null }
  /** A month's F29 and its payment (`record-tax-period`). */
  | { k: "f29"; periodo: string; fecha: Iso; monto: Clp; comprobante?: null }
  | { k: "confirmar"; ids: string[] }
  | { k: "editar_traspaso"; id: string; fecha?: Iso; monto?: Clp }
  | { k: "quitar_traspaso"; id: string; motivo: string }
  | { k: "adjuntar"; sujeto: DocSubject; id: string; archivo: File }
  | { k: "monto_oc"; casoId: string; neto: Clp | null; motivo: string }
  | { k: "repartida"; casoId: string; dia: Iso | null };

/** A reason the saving cannot start, already in plain words (the store shows it as it is). */
export class AccionError extends Error {}

type Json = Record<string, unknown>;
export interface Refs {
  /** The sale invoice with this folio: its id and current version. */
  factura: (folio: number) => Promise<{ id: string; version: number }>;
  caso: (casoId: string) => Promise<{ version: number; anticipo: { on: string; clp: number } | null; ocNeto: number | null; repartida: string | null }>;
  traspasos: (ids: string[]) => Promise<Transfer[]>;
  f29: (periodo: string) => Promise<{ version: number } | null>;
}
export interface Ctx {
  /** One command, with its own idempotency key. */
  send: (path: string, body: Json) => Promise<Json>;
  attach: (sujeto: DocSubject, id: string, archivo: File) => Promise<string>;
  refs: Refs;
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

export const ctxReal: Ctx = {
  send: (path, body) => post(path, body, newCaseCommandKey()),
  attach: async (sujeto, id, archivo) => (await attachDocument(sujeto, id, archivo, "comprobante")).id,
  refs: {
    factura: async (folio) => {
      const r = (await fetchVentaInvoices()).rows.find((x) => x.folio === folio && (x.doc_type === 33 || x.doc_type === 34));
      if (!r) throw new AccionError(`No encuentro la factura ${folio}.`);
      return { id: r.id, version: r.version };
    },
    caso: async (casoId) => {
      const f = await fetchFinanceVenta(casoId);
      if (f.won_amount.case_version === null) throw new AccionError("No se pudo leer la versión de la venta.");
      return { version: f.won_amount.case_version, anticipo: f.advance_received ?? null, ocNeto: f.won_amount.oc_net, repartida: f.distributed_on ?? null };
    },
    traspasos: async (ids) => (await fetchMiPlata()).transfers.filter((t) => ids.includes(t.id)),
    f29: async (periodo) => {
      const m = (await fetchFinanceIva()).months.find((x) => x.period === periodo);
      return m?.recorded ? { version: m.recorded.version } : null;
    },
  },
};

/** Attaches the receipt after the command; says so when it could not be uploaded (the saving itself stands). */
async function conComprobante(c: Ctx, sujeto: DocSubject, id: string, file: File | null | undefined): Promise<{ docId: string | null; aviso: string }> {
  if (!file) return { docId: null, aviso: "" };
  try { return { docId: await c.attach(sujeto, id, file), aviso: "" }; } catch { return { docId: null, aviso: " El comprobante no se subió: adjúntalo desde Movimientos." }; }
}
const quitarDoc = (c: Ctx, docId: string | null) => (docId ? c.send("/v2/commands/remove-finance-document", { document_id: docId, note: "Deshecho desde Finanzas (nuevo)." }).then(() => undefined) : Promise.resolve());

export async function ejecutar(a: Accion, c: Ctx): Promise<Hecho> {
  switch (a.k) {
    case "cobro": {
      const f = await c.refs.factura(a.folio);
      const r = await c.send("/v2/commands/mark-invoice-paid", { invoice_id: f.id, invoice_version: f.version, paid_on: a.fecha, amount: a.monto, note: `Cobro de la factura ${a.folio}. ${DESDE}` });
      const d = await conComprobante(c, "invoice", f.id, a.comprobante);
      return {
        mensaje: `Cobro de la factura ${a.folio} guardado.${d.aviso}`,
        deshacer: async () => { await quitarDoc(c, d.docId); await c.send("/v2/commands/mark-invoice-unpaid", { invoice_id: str(r, "invoice_id"), invoice_version: num(r, "invoice_version"), payment_id: str(r, "payment_id"), note: "Deshecho desde Finanzas (nuevo)." }); },
      };
    }
    case "anticipo": {
      const v = await c.refs.caso(a.casoId);
      // The command REPLACES the sale's advance, it does not add to it: a second one would silently overwrite the first.
      if (v.anticipo && v.anticipo.clp) throw new AccionError(`Esta venta ya tiene un anticipo de ${moneyText(v.anticipo.clp)} anotado el ${v.anticipo.on}. El comando lo reemplazaría en vez de sumarlo, así que no se guardó nada.`);
      await c.send("/v2/commands/set-case-advance-received", { opportunity_id: a.casoId, opportunity_version: v.version, advance_received_on: a.fecha, advance_received_clp: a.monto, note: `Anticipo recibido. ${DESDE}` });
      return {
        mensaje: "Anticipo recibido guardado.",
        deshacer: async () => {
          const n = await c.refs.caso(a.casoId);
          await c.send("/v2/commands/set-case-advance-received", { opportunity_id: a.casoId, opportunity_version: n.version, advance_received_on: v.anticipo?.on ?? null, advance_received_clp: v.anticipo?.clp ?? null, note: "Deshecho desde Finanzas (nuevo)." });
        },
      };
    }
    case "pago_pedidos": {
      const r = await c.send("/v2/commands/pay-orders-by-partner", { order_ids: a.pedidoIds, paid_to: a.pagadoA, transferred_on: a.fecha, amount_clp: a.monto, note: `Sebastián pagó a ${a.proveedor}. ${DESDE}` });
      const d = await conComprobante(c, "partner_transfer", str(r, "transfer_id"), a.comprobante);
      return {
        mensaje: `Pago a ${a.proveedor} guardado: la entrega de Sebastián queda por confirmar.${d.aviso}`,
        // Paid straight to the supplier the orders were also marked paid and re-costed: no command gives that back.
        deshacer: a.pagadoA === "proveedor" ? null : async () => {
          await quitarDoc(c, d.docId);
          const sep = await c.send("/v2/commands/allocate-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(r, "version"), allocations: [], note: "Deshecho desde Finanzas (nuevo)." });
          await c.send("/v2/commands/remove-partner-transfer", { transfer_id: str(sep, "transfer_id"), expected_version: num(sep, "version"), reason: "Deshecho desde Finanzas (nuevo).", note: "Deshecho desde Finanzas (nuevo)." });
        },
      };
    }
    case "pago_filas": {
      const primera = a.lineas[0];
      let docId: string | null = null;
      let aviso = "";
      if (a.comprobante) {
        try { docId = await c.attach(primera.subject_kind, primera.subject_id, a.comprobante); } catch { aviso = " El comprobante no se subió."; }
      }
      const r = await c.send("/v2/commands/add-row-payment", { paid_on: a.fecha, paid_by: a.pagoCon, ...(docId ? { finance_document_id: docId } : {}), lines: a.lineas, note: `Pago a proveedor. ${DESDE}` });
      return {
        mensaje: `Pago a proveedor guardado en ${a.lineas.length} ${a.lineas.length === 1 ? "fila" : "filas"}.${aviso}`,
        deshacer: async () => { await c.send("/v2/commands/remove-row-payment", { payment_group: str(r, "payment_group"), note: "Deshecho desde Finanzas (nuevo)." }); await quitarDoc(c, docId); },
      };
    }
    case "gasto": {
      const r = await c.send("/v2/commands/upsert-expense", { month: `${a.fecha.slice(0, 7)}-01`, spent_on: a.fecha, category: a.categoria, amount_clp: a.monto, paid_by: a.pagoCon, ...(a.detalle.trim() ? { expense_notes: a.detalle.trim() } : {}), note: `Gasto de la empresa. ${DESDE}` });
      const d = await conComprobante(c, "expense", str(r, "expense_id"), a.comprobante);
      return {
        mensaje: `Gasto guardado.${d.aviso}`,
        deshacer: async () => { await quitarDoc(c, d.docId); await c.send("/v2/commands/remove-expense", { expense_id: str(r, "expense_id"), expected_version: num(r, "version"), reason: "Deshecho desde Finanzas (nuevo).", note: "Deshecho desde Finanzas (nuevo)." }); },
      };
    }
    case "traspaso": {
      const t = TRASPASO[a.tipo];
      const r = await c.send("/v2/commands/upsert-partner-transfer", { partner: t.partner, direction: t.direction, transferred_on: a.fecha, amount_clp: a.monto, paid_to: "empresa", note: `${t.palabra}, registrada por ${NOMBRE[a.registra]}. ${DESDE}` });
      const d = await conComprobante(c, "partner_transfer", str(r, "transfer_id"), a.comprobante);
      return {
        mensaje: `${t.palabra} guardada: la confirma ${NOMBRE[otro(a.registra)]}.${d.aviso}`,
        deshacer: async () => { await quitarDoc(c, d.docId); await c.send("/v2/commands/remove-partner-transfer", { transfer_id: str(r, "transfer_id"), expected_version: num(r, "version"), reason: "Deshecho desde Finanzas (nuevo).", note: "Deshecho desde Finanzas (nuevo)." }); },
      };
    }
    case "cesion": {
      const f = await c.refs.factura(a.folio);
      const ced = await c.send("/v2/commands/cede-invoice", { invoice_id: f.id, expected_version: f.version, ceded_on: a.fecha, factor_name: a.factora.trim(), ...(a.factoraRut.trim() ? { factor_rut: a.factoraRut.trim() } : {}), note: `Factura ${a.folio} cedida. ${DESDE}` });
      const d = await conComprobante(c, "invoice_cession", str(ced, "cession_id"), a.comprobante);
      const pago = await c.send("/v2/commands/record-cession-payout", { cession_id: str(ced, "cession_id"), paid_on: a.fecha, amount_received: a.deposito, retained_amount: 0, ...(d.docId ? { finance_document_id: d.docId } : {}), note: `Depósito de la financiera. ${DESDE}` });
      return {
        mensaje: `Cesión de la factura ${a.folio} y su depósito guardados.${d.aviso}`,
        deshacer: async () => {
          await c.send("/v2/commands/remove-cession-payout", { payout_id: str(pago, "payout_id"), note: "Deshecho desde Finanzas (nuevo)." });
          await c.send("/v2/commands/undo-invoice-cession", { cession_id: str(ced, "cession_id"), expected_version: num(ced, "version"), note: "Deshecho desde Finanzas (nuevo)." });
          await quitarDoc(c, d.docId);
        },
      };
    }
    case "f29": {
      const antes = await c.refs.f29(a.periodo);
      await c.send("/v2/commands/record-tax-period", { period: a.periodo, ...(antes ? { expected_version: antes.version } : {}), paid_on: a.fecha, paid_amount: a.monto, note: `Pago del F29 de ${a.periodo}. ${DESDE}` });
      // The command cannot clear a payment once written: nothing takes it back.
      return { mensaje: `F29 de ${a.periodo} guardado.`, deshacer: null };
    }
    case "confirmar": {
      const L = await c.refs.traspasos(a.ids);
      for (const t of L) await c.send("/v2/commands/confirm-partner-transfer", { transfer_id: t.id, expected_version: t.version, note: "Confirmada desde Finanzas (nuevo)." });
      // There is no «unconfirm» command (an edit would leave nobody able to confirm it again).
      return { mensaje: L.length === 1 ? "Traspaso confirmado." : `${L.length} traspasos confirmados.`, deshacer: null };
    }
    case "editar_traspaso": {
      const [t] = await c.refs.traspasos([a.id]);
      if (!t) throw new AccionError("No encuentro ese traspaso.");
      const cuerpo = (fecha: Iso, monto: Clp, version: number, nota: string): Json => ({ transfer_id: t.id, expected_version: version, partner: t.partner, direction: t.direction, transferred_on: fecha, amount_clp: monto, paid_to: t.paid_to, ...(t.notes ? { transfer_notes: t.notes } : {}), note: nota });
      const r = await c.send("/v2/commands/upsert-partner-transfer", cuerpo(a.fecha ?? t.date, a.monto ?? t.amount_clp, t.version, `Traspaso corregido. ${DESDE}`));
      return { mensaje: "Traspaso corregido: vuelve a quedar por confirmar.", deshacer: async () => { await c.send("/v2/commands/upsert-partner-transfer", cuerpo(t.date, t.amount_clp, num(r, "version"), "Deshecho desde Finanzas (nuevo).")); } };
    }
    case "quitar_traspaso": {
      const [t] = await c.refs.traspasos([a.id]);
      if (!t) throw new AccionError("No encuentro ese traspaso.");
      const r = await c.send("/v2/commands/remove-partner-transfer", { transfer_id: t.id, expected_version: t.version, reason: a.motivo, note: a.motivo });
      return { mensaje: "Traspaso quitado.", deshacer: async () => { await c.send("/v2/commands/restore-partner-transfer", { transfer_id: t.id, expected_version: num(r, "version"), note: "Devuelto desde Finanzas (nuevo)." }); } };
    }
    case "adjuntar": {
      const id = await c.attach(a.sujeto, a.id, a.archivo);
      return { mensaje: `Comprobante «${a.archivo.name}» adjuntado.`, deshacer: () => quitarDoc(c, id) };
    }
    case "monto_oc": {
      const v = await c.refs.caso(a.casoId);
      await c.send("/v2/commands/set-won-amount", { opportunity_id: a.casoId, opportunity_version: v.version, won_net: a.neto, note: a.motivo || "Se vuelve al monto de la cotización." });
      return {
        mensaje: a.neto === null ? "Se usa el monto de la cotización." : "Monto según la OC guardado.",
        deshacer: async () => { const n = await c.refs.caso(a.casoId); await c.send("/v2/commands/set-won-amount", { opportunity_id: a.casoId, opportunity_version: n.version, won_net: v.ocNeto, note: "Deshecho desde Finanzas (nuevo)." }); },
      };
    }
    case "repartida": {
      const v = await c.refs.caso(a.casoId);
      await c.send("/v2/commands/set-case-distributed", { opportunity_id: a.casoId, opportunity_version: v.version, distributed_on: a.dia });
      return {
        mensaje: a.dia ? "Venta marcada como repartida." : "La venta vuelve a estar sin repartir.",
        deshacer: async () => { const n = await c.refs.caso(a.casoId); await c.send("/v2/commands/set-case-distributed", { opportunity_id: a.casoId, opportunity_version: n.version, distributed_on: v.repartida }); },
      };
    }
  }
}
