/** The «Gastos» read: every outflow once. Mi plata uses it as the list of purchases an entrega can be split into. */
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import type { FinDocument } from "./plataApi";

export interface GastoRow {
  id: string;
  kind: "caso" | "empresa" | "impuesto";
  date: string | null;
  supplier: string | null;
  description: string | null;
  currency: string;
  neto: number | null; exento: number | null; iva: number | null; total: number;
  amount_kind: string;
  case: { id: string; title: string; org_name: string | null } | null;
  /** `ambos`: both partners paid (read from the payments). */
  paid_by: RowPaidBy | null;
  paid_on: string | null;
  paid_on_source?: string | null;
  /** Pesos of this row by who paid (a split entrega counts as Sebastián's); null on tax rows. */
  paid: { sebastian: number; tatiana: number; sin_dato: number } | null;
  estado: Estado;
  group: Group;
  estimado: boolean;
  /** What was paid so far (capped at the total), the payments, and «hay pagos pero no llegan al total». */
  pagado_clp?: number;
  pagado_en_parte?: boolean;
  payments?: RowPayment[];
  nota_credito?: boolean;
  /** The discount of a factoring cession: a cost of the sale that never left a partner's pocket. */
  descuento?: boolean;
  /** Company expenses: the category, the withholding of a boleta de honorarios and «sin IVA», as stored (an edit must send them back). */
  categoria?: string;
  retencion_clp?: number | null;
  sin_iva?: boolean;
  version: number;
  source: string;
  refs: { invoice_cession_id?: string | null; supplier_order_id: string | null; purchase_document_ids: string[]; expense_id: string | null; tax_giro_id: string | null; transfer_id: string | null };
  allocated_clp: number;
  pending_clp: number;
  documents: FinDocument[];
  links?: Array<{ id: string; kind: string; supplier_order_id: string; purchase_document_id: string; version?: number }>;
  match?: "enlace" | "supuesto" | null;
}
export interface RowPayment { id: string; payment_group: string; paid_on: string; amount_clp: number; paid_by: PaidBy | null; document_id: string | null; subject_kind: string; subject_id: string }
export type PaidSubject = "supplier_order" | "expense" | "purchase_document";
export type Estado = "pagado" | "sin_fecha_de_pago" | "por_pagar" | "estimado" | "aduana";
export type Group = "caso" | "falta_el_caso" | "empresa" | "impuestos" | "estimado" | "aduana";
export interface GastoReview { order_id: string; purchase_document_id: string; supplier: string; order_total: number; document_total: number; folio: number | string | null }
type Money = { total: number; count: number };
export interface GastosTotals { total: number; count: number; dinero_salido: Money; notas_credito: Money; paid_by: { sebastian: Money; tatiana: Money; sin_dato: Money }; estado: Record<Estado, Money> }
export interface GastosData { period: string | null; rows: GastoRow[]; reviews?: GastoReview[]; totals: GastosTotals }

export const fetchGastos = (period?: string) => fetchJsonGet<GastosData>(operatorApiUrl("/v2/workspace/finance/gastos", period ? { period } : undefined));

import { newCaseCommandKey } from "../../caseCommands";
import { post } from "../financeApi";

export type PaidBy = "sebastian" | "tatiana";
export type RowPaidBy = PaidBy | "ambos";
/** The one place a payer reads as words; `ambos` is «Tatiana y Sebastián». */
export const PAID_WORDS: Record<RowPaidBy, string> = { sebastian: "Sebastián", tatiana: "Tatiana", ambos: "Tatiana y Sebastián" };
/** What a payer picker starts with: a row paid by both has no single payer to pick. */
export const singlePayer = (p: RowPaidBy | null | undefined): PaidBy | "" => (p === "sebastian" || p === "tatiana" ? p : "");

/** «Pagó con»: who paid a supplier order or a manual expense. Creates and moves no transfer. */
export const setPaidBy = (kind: PaidSubject, id: string, version: number, paidBy: PaidBy | null, key = newCaseCommandKey()) =>
  post("/v2/commands/set-paid-by", { subject_kind: kind, subject_id: id, expected_version: version, paid_by: paidBy, note: "Cambiado desde Gastos." }, key);

/** «Es la misma compra» (factura) / «Son compras distintas» (distinta): one explicit link decides the sale's cost. */
export const linkOrderDocument = (orderId: string, docId: string, kind: "factura" | "aduana" | "distinta", key = newCaseCommandKey()) =>
  post("/v2/commands/link-order-document", { supplier_order_id: orderId, purchase_document_id: docId, kind, note: kind === "distinta" ? "Son compras distintas." : "Es la misma compra." }, key);

/** Takes a link back (the undo of a decision); `version` is the link's version from the answer that created it. */
export const unlinkOrderDocument = (linkId: string, version: number, key = newCaseCommandKey()) =>
  post("/v2/commands/unlink-order-document", { link_id: linkId, expected_version: version, reason: "Deshecho desde Gastos.", note: "Deshecho desde Gastos." }, key);

/** «Pagado el»: the day a supplier order or a manual expense was paid; null clears it. */
export const setPaidOn = (kind: PaidSubject, id: string, version: number, paidOn: string | null, key = newCaseCommandKey()) =>
  post("/v2/commands/set-paid-on", { subject_kind: kind, subject_id: id, expected_version: version, paid_on: paidOn, note: "Fecha de pago cambiada desde Gastos." }, key);

/** The undo of every removal. `version` is the row's version AFTER it was removed. */
export const restoreExpense = (id: string, version: number, key = newCaseCommandKey()) =>
  post("/v2/commands/restore-expense", { expense_id: id, expected_version: version, note: "Devuelto desde Finanzas." }, key);
export const restoreDocument = (id: string, key = newCaseCommandKey()) =>
  post("/v2/commands/restore-finance-document", { document_id: id, note: "Devuelto desde Finanzas." }, key);
export const restoreAllocation = (id: string, key = newCaseCommandKey()) =>
  post("/v2/commands/restore-purchase-allocation", { allocation_id: id, note: "Devuelta desde Finanzas." }, key);

export interface PaymentLine { subject_kind: PaidSubject; subject_id: string; amount_clp: number }
/** One payment (a transfer) that covers one or several rows; the lines add up to what was paid. */
export const addRowPayment = (a: { paid_on: string; paid_by?: PaidBy; finance_document_id?: string; lines: PaymentLine[] }, key = newCaseCommandKey()) =>
  post("/v2/commands/add-row-payment", { ...a, note: "Pago registrado desde Gastos." }, key);
export const removeRowPayment = (paymentGroup: string, key = newCaseCommandKey()) =>
  post("/v2/commands/remove-row-payment", { payment_group: paymentGroup, note: "Pago quitado desde Gastos." }, key);
/** «Quitar pedido»: the reason is the note. */
export const removeSupplierOrder = (id: string, version: number, reason: string, key = newCaseCommandKey()) =>
  post("/v2/commands/remove-supplier-order", { order_id: id, expected_version: version, note: reason }, key);
/** Factoring: ceder a sales invoice, record what the factor paid, release a retention, remove a payout, undo the cession. */
export const cedeInvoice = (a: { invoice_id: string; expected_version: number; ceded_on: string; factor_name: string; factor_rut?: string; amount_ceded?: number }, key = newCaseCommandKey()) =>
  post("/v2/commands/cede-invoice", { ...a, note: "Cedida a factoring desde Facturas." }, key);
export const undoInvoiceCession = (cessionId: string, version: number, reason: string, key = newCaseCommandKey()) =>
  post("/v2/commands/undo-invoice-cession", { cession_id: cessionId, expected_version: version, note: reason }, key);
export const recordCessionPayout = (a: { cession_id: string; paid_on: string; amount_received: number; retained_amount?: number; finance_document_id?: string }, key = newCaseCommandKey()) =>
  post("/v2/commands/record-cession-payout", { ...a, note: "Liquidación registrada desde Facturas." }, key);
export const recordCessionRelease = (a: { cession_id: string; paid_on: string; amount_received: number; finance_document_id?: string }, key = newCaseCommandKey()) =>
  post("/v2/commands/record-cession-release", { ...a, note: "Retención liberada registrada desde Facturas." }, key);
/** A client payment that was really the factoring's deposit: one transaction removes the payment and records the settlement. Undone with remove-cession-payout. */
export const convertPaymentToPayout = (paymentId: string, key = newCaseCommandKey()) =>
  post("/v2/commands/convert-payment-to-payout", { payment_id: paymentId, note: "Era la liquidación del factoring (desde Facturas)." }, key);
export const removeCessionPayout = (payoutId: string, reason: string, key = newCaseCommandKey()) =>
  post("/v2/commands/remove-cession-payout", { payout_id: payoutId, note: reason }, key);
/** The undo of remove-row-payment: the whole payment (all its rows) comes back. */
export const restoreRowPayment = (paymentGroup: string, key = newCaseCommandKey()) =>
  post("/v2/commands/restore-row-payment", { payment_group: paymentGroup, note: "Devuelto desde Finanzas." }, key);
export const restoreSupplierOrder = (id: string, version: number, key = newCaseCommandKey()) =>
  post("/v2/commands/restore-supplier-order", { order_id: id, expected_version: version, note: "Devuelto desde Gastos." }, key);
