/** The two writes of «Hoy», both through existing commands: a supplier order paid (upsert-supplier-order) and a factura collected (mark-invoice-paid). */
import { markInvoicePaid, markInvoiceUnpaid } from "../pagos/invoiceApi";
import { newCaseCommandKey } from "../caseCommands";
import { upsertSupplierOrder, type HoyData, type HoyDeben, type HoyPart, type HoyTransfer } from "./financeApi";

/** «Hoy» with one transfer gone: the list, its total and the tab's count drop together (the rest waits for the reload). */
export function withoutTransfer(d: HoyData, id: string): HoyData {
  const item = d.sebastian.transferir.find((t) => t.id === id);
  if (!item) return d;
  return { ...d, pending_count: d.pending_count - 1,
    sebastian: { ...d.sebastian, transferir: d.sebastian.transferir.filter((t) => t.id !== id), transferir_total: d.sebastian.transferir_total - item.amount_clp } };
}

/** The transfer back where the server lists it (oldest order first, then the biggest). */
export function withTransfer(d: HoyData, item: HoyTransfer): HoyData {
  if (d.sebastian.transferir.some((t) => t.id === item.id)) return d;
  const list = [...d.sebastian.transferir, item].sort((a, b) => a.ordered_on.localeCompare(b.ordered_on) || b.amount_clp - a.amount_clp || a.supplier.localeCompare(b.supplier));
  return { ...d, pending_count: d.pending_count + 1, sebastian: { ...d.sebastian, transferir: list, transferir_total: d.sebastian.transferir_total + item.amount_clp } };
}

/** «Hoy» with one owed factura gone (same rule as `withoutTransfer`). */
export function withoutDeben(d: HoyData, invoiceId: string | null): HoyData {
  const item = d.tatiana.le_deben.find((x) => x.invoice_id === invoiceId);
  if (!item) return d;
  return { ...d, pending_count: d.pending_count - 1,
    tatiana: { ...d.tatiana, le_deben: d.tatiana.le_deben.filter((x) => x.invoice_id !== invoiceId), le_deben_total: d.tatiana.le_deben_total - item.amount_clp } };
}

export function withDeben(d: HoyData, item: HoyDeben): HoyData {
  if (d.tatiana.le_deben.some((x) => x.invoice_id === item.invoice_id)) return d;
  const list = [...d.tatiana.le_deben, item].sort((a, b) => a.due_on.localeCompare(b.due_on) || a.label.localeCompare(b.label));
  return { ...d, pending_count: d.pending_count + 1, tatiana: { ...d.tatiana, le_deben: list, le_deben_total: d.tatiana.le_deben_total + item.amount_clp } };
}

const orderArgs = (p: HoyPart) => ({
  order_id: p.order_id,
  supplier_name: p.supplier_name,
  ordered_on: p.ordered_on,
  amount_original: p.amount_original,
  currency: p.currency,
  amount_clp: p.amount_clp,
  ...(p.case_id ? { opportunity_id: p.case_id } : {}),
  ...(p.quote_id ? { quote_id: p.quote_id } : {}),
  ...(p.expected_arrival_on ? { expected_arrival_on: p.expected_arrival_on } : {}),
  ...(p.received_on ? { received_on: p.received_on } : {}),
  ...(p.notes ? { order_notes: p.notes } : {}),
});

/**
 * Marks every order of the item paid on `paidOn`, all at once (each is its own order at its own version); returns the
 * versions the rows are at now (for «Deshacer»). `keyOf` gives the Idempotency-Key of an order: the same one on a retry.
 */
export function payTransfer(item: HoyTransfer, paidOn: string, keyOf: (orderId: string) => string = newCaseCommandKey): Promise<{ order_id: string; version: number }[]> {
  return Promise.all(item.parts.map(async (p) => {
    const r = await upsertSupplierOrder({ ...orderArgs(p), expected_version: p.version, paid_on: paidOn }, keyOf(p.order_id));
    return { order_id: r.order_id, version: r.version };
  }));
}

/** Takes the payment date off again (a save without `paid_on`), at the versions `payTransfer` returned. */
export async function undoTransfer(item: HoyTransfer, versions: { order_id: string; version: number }[]): Promise<void> {
  for (const p of item.parts) {
    const v = versions.find((x) => x.order_id === p.order_id);
    if (v) await upsertSupplierOrder({ ...orderArgs(p), expected_version: v.version }, newCaseCommandKey());
  }
}

export async function collectInvoice(d: HoyDeben, paidOn: string, key: string = newCaseCommandKey()): Promise<{ invoice_version: number; payment_id: string }> {
  if (!d.invoice_id || d.invoice_version === null) throw new Error("sin factura");
  const r = await markInvoicePaid({ invoice_id: d.invoice_id, invoice_version: d.invoice_version, paid_on: paidOn }, key);
  return { invoice_version: Number(r.invoice_version), payment_id: String(r.payment_id) };
}

export async function undoCollect(d: HoyDeben, receipt: { invoice_version: number; payment_id: string }): Promise<void> {
  await markInvoiceUnpaid({ invoice_id: d.invoice_id as string, invoice_version: receipt.invoice_version, payment_id: receipt.payment_id }, newCaseCommandKey());
}
