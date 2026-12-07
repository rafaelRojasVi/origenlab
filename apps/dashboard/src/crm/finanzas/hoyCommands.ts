/** The two writes of «Hoy», both through existing commands: a supplier order paid (upsert-supplier-order) and a factura collected (mark-invoice-paid). */
import { markInvoicePaid, markInvoiceUnpaid } from "../pagos/invoiceApi";
import { newCaseCommandKey } from "../caseCommands";
import { upsertSupplierOrder, type HoyDeben, type HoyPart, type HoyTransfer } from "./financeApi";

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

/** Marks every order of the item paid on `paidOn`; returns the versions the rows are at now (for «Deshacer»). */
export async function payTransfer(item: HoyTransfer, paidOn: string): Promise<{ order_id: string; version: number }[]> {
  const done: { order_id: string; version: number }[] = [];
  for (const p of item.parts) {
    const r = await upsertSupplierOrder({ ...orderArgs(p), expected_version: p.version, paid_on: paidOn }, newCaseCommandKey());
    done.push({ order_id: r.order_id, version: r.version });
  }
  return done;
}

/** Takes the payment date off again (a save without `paid_on`), at the versions `payTransfer` returned. */
export async function undoTransfer(item: HoyTransfer, versions: { order_id: string; version: number }[]): Promise<void> {
  for (const p of item.parts) {
    const v = versions.find((x) => x.order_id === p.order_id);
    if (v) await upsertSupplierOrder({ ...orderArgs(p), expected_version: v.version }, newCaseCommandKey());
  }
}

export async function collectInvoice(d: HoyDeben, paidOn: string): Promise<{ invoice_version: number; payment_id: string }> {
  if (!d.invoice_id || d.invoice_version === null) throw new Error("sin factura");
  const r = await markInvoicePaid({ invoice_id: d.invoice_id, invoice_version: d.invoice_version, paid_on: paidOn }, newCaseCommandKey());
  return { invoice_version: Number(r.invoice_version), payment_id: String(r.payment_id) };
}

export async function undoCollect(d: HoyDeben, receipt: { invoice_version: number; payment_id: string }): Promise<void> {
  await markInvoiceUnpaid({ invoice_id: d.invoice_id as string, invoice_version: receipt.invoice_version, payment_id: receipt.payment_id }, newCaseCommandKey());
}
