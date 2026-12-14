/** The write of «Hoy»: a factura collected (mark-invoice-paid). */
import { markInvoicePaid, markInvoiceUnpaid } from "../pagos/invoiceApi";
import { newCaseCommandKey } from "../caseCommands";
import type { HoyData, HoyDeben } from "./financeApi";

/** «Hoy» with one owed factura gone (the list, its total and the tab count drop together). */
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

export async function collectInvoice(d: HoyDeben, paidOn: string, key: string = newCaseCommandKey()): Promise<{ invoice_version: number; payment_id: string }> {
  if (!d.invoice_id || d.invoice_version === null) throw new Error("sin factura");
  const r = await markInvoicePaid({ invoice_id: d.invoice_id, invoice_version: d.invoice_version, paid_on: paidOn }, key);
  return { invoice_version: Number(r.invoice_version), payment_id: String(r.payment_id) };
}

export async function undoCollect(d: HoyDeben, receipt: { invoice_version: number; payment_id: string }): Promise<void> {
  await markInvoiceUnpaid({ invoice_id: d.invoice_id as string, invoice_version: receipt.invoice_version, payment_id: receipt.payment_id }, newCaseCommandKey());
}
