/**
 * The one client for «Pagos»: the SII sales register (`GET /v2/workspace/invoices`), the CSV upload
 * (`import-invoices`, multipart) and three JSON commands — a document's case, «Pagada» and its undo.
 *
 * The commands need an `Idempotency-Key`; the JSON ones also a non-blank `note` (always `PAGOS_NOTE`)
 * and the version shown. This module owns their paths (pinned by `src/test/noWritePolicy.test.ts`)
 * through one internal `post()`. A stale document is refused as `invoice_version_conflict`.
 */
import { OperatorApiError, fetchJsonGet, notifyIfSessionRefused, operatorApiUrl } from "../../api/operatorClient";
import { refusalOfError } from "../../api/refusalEnvelope";
import { newCaseCommandKey } from "../caseCommands";

export const PAGOS_NOTE = "Desde «Pagos».";
export const MAX_SII_CSV_BYTES = 2 * 1024 * 1024;

export type InvoiceStatus = "unpaid" | "paid" | "credited" | "nota";
export type AgeBucket = "0-30" | "31-60" | "61-90" | "90+";

export interface InvoiceCase {
  id: string;
  title: string;
  stage: string;
  quote_number: string | null;
}

export interface InvoiceNote {
  invoice_id: string;
  doc_type: number;
  folio: number;
  issued_on: string;
  total_amount: number;
}

export interface InvoicePayment {
  payment_id: string;
  paid_on: string;
  amount: number;
  recorded_by: string | null;
}

export interface Invoice {
  invoice_id: string;
  version: number;
  /** 33 factura, 34 exenta, 56 nota de débito, 61 nota de crédito. */
  doc_type: number;
  folio: number;
  issued_on: string;
  days_open: number;
  age_bucket: AgeBucket | null;
  client_rut: string;
  client_name: string;
  organization: { id: string; name: string } | null;
  net_amount: number;
  vat_amount: number;
  exempt_amount: number;
  total_amount: number;
  /** Total less its notas de crédito, plus its notas de débito; null on a nota. Absent from an older API. */
  billed?: number | null;
  /** What its payments (abonos) add up to; null on a nota. Absent from an older API. */
  paid_amount?: number | null;
  /** What is still owed: billed less its payments; null on a nota. */
  balance: number | null;
  /** The payments recorded against it, oldest first. Absent from an older API. */
  payments?: InvoicePayment[];
  /** Average days this client takes to pay, based on their paid facturas (default 30 when no history). */
  avg_days_client: number;
  /** Expected payment date = issued_on + avg_days_client. Present only on unpaid facturas. */
  expected_pay_date: string | null;
  reference: { doc_type: number; folio: number } | null;
  notes: InvoiceNote[];
  status: InvoiceStatus;
  paid_on: string | null;
  /** «machine» when the upload attached the case by its quote's total. */
  case_link: "machine" | "operator" | null;
  opportunity: InvoiceCase | null;
}

export interface InvoiceList {
  items: Invoice[];
  summary: {
    por_cobrar: number;
    unpaid_count: number;
    by_age: Record<AgeBucket, number>;
    without_case: number;
    last_issued_on: string | null;
    /** Average payment days across all paid facturas; 0 when no history. */
    avg_days_overall: number;
    avg_days_overall_count: number;
  };
  /** The day in Santiago, as the API counted ages. */
  today: string;
}

/** The factura as the server will show it after a payment on `paidOn` of `amount` (all that is left when absent). */
export function withPayment(i: Invoice, paidOn: string, amount?: number): Invoice {
  const left = i.balance ?? i.total_amount;
  const pay = amount !== undefined && amount < left ? amount : left;
  const settled = pay >= left;
  return { ...i, balance: left - pay, paid_amount: (i.paid_amount ?? 0) + pay, status: settled ? "paid" : i.status, paid_on: settled ? paidOn : i.paid_on };
}

/** The list with one factura changed, its «por cobrar» summary following (the ages wait for the reload). */
export function withInvoice(list: InvoiceList, id: string, change: (i: Invoice) => Invoice): InvoiceList {
  const old = list.items.find((x) => x.invoice_id === id);
  if (!old) return list;
  const now = change(old);
  const owed = (x: Invoice) => (x.status === "unpaid" ? (x.balance ?? x.total_amount) : 0);
  return { ...list, items: list.items.map((x) => (x === old ? now : x)),
    summary: { ...list.summary, por_cobrar: list.summary.por_cobrar - owed(old) + owed(now),
      unpaid_count: list.summary.unpaid_count - Number(old.status === "unpaid") + Number(now.status === "unpaid") } };
}

export interface ImportResult {
  imported: number;
  already_on_record: number;
  attached_to_case: number;
  without_organization: number;
  skipped_types: Record<string, number>;
}

/** The API's refusal (code, message, status) behind an error; null for an error that is not the API's. */
export const invoiceRefusal = refusalOfError;

export const fetchInvoices = (opportunityId?: string) =>
  fetchJsonGet<InvoiceList>(operatorApiUrl("/v2/workspace/invoices", opportunityId ? { opportunity_id: opportunityId } : undefined));

async function post(path: string, init: { body: BodyInit; json: boolean }, idempotencyKey: string): Promise<Record<string, unknown>> {
  const res = await fetch(operatorApiUrl(path), {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "application/json",
      "Idempotency-Key": idempotencyKey,
      ...(init.json ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body,
  });
  if (!res.ok) {
    notifyIfSessionRefused(res.status);
    const text = await res.text().catch(() => "");
    throw new OperatorApiError(text || res.statusText || `HTTP ${res.status}`, res.status);
  }
  return (await res.json()) as Record<string, unknown>;
}

const json = (body: Record<string, unknown>) => ({ body: JSON.stringify({ ...body, note: PAGOS_NOTE }), json: true });

interface InvoiceRef {
  invoice_id: string;
  invoice_version: number;
}

/** «Subir CSV del SII»: one month's «Registro de Ventas» detail (RCV_VENTA_…). */
export async function importInvoices(file: File, idempotencyKey: string = newCaseCommandKey()): Promise<ImportResult> {
  if (file.size > MAX_SII_CSV_BYTES) {
    throw new OperatorApiError(JSON.stringify({ detail: { code: "sii_file_too_large", message: "the file is larger than 2 MiB" } }), 413);
  }
  const form = new FormData();
  form.append("file", file, file.name);
  return (await post("/v2/commands/import-invoices", { body: form, json: false }, idempotencyKey)) as unknown as ImportResult;
}

export const setInvoiceCase = (body: InvoiceRef & { opportunity_id: string | null }, idempotencyKey: string = newCaseCommandKey()) =>
  post("/v2/commands/set-invoice-case", json({ ...body }), idempotencyKey);

/** A payment: all that is left, or `amount` (an abono). */
export const markInvoicePaid = (body: InvoiceRef & { paid_on: string; amount?: number }, idempotencyKey: string = newCaseCommandKey()) =>
  post("/v2/commands/mark-invoice-paid", json({ ...body }), idempotencyKey);

/** Remove a payment recorded by mistake: `payment_id`, else the latest. */
export const markInvoiceUnpaid = (body: InvoiceRef & { payment_id?: string }, idempotencyKey: string = newCaseCommandKey()) =>
  post("/v2/commands/mark-invoice-unpaid", json({ ...body }), idempotencyKey);
