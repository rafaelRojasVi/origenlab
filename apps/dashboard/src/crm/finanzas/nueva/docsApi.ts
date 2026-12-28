/** Documents on a finance row (PDF, JPG, PNG): attach, remove, and the 10-minute signed link. Shared by every tab. */
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import { newCaseCommandKey } from "../../caseCommands";
import { post } from "../financeApi";
import type { FinDocument } from "./plataApi";

export type DocSubject = "partner_transfer" | "expense" | "supplier_order" | "purchase_document" | "invoice" | "tax_giro" | "invoice_cession";
export type DocKind = "factura" | "boleta" | "comprobante" | "oc" | "aduana" | "otro";

export const MAX_DOC_BYTES = 20 * 1024 * 1024;
export const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png"];

/** What the file picker offers: PDF and images for every kind, plus a bank notice as text or e-mail (a comprobante). */
export const DOC_ACCEPT = "application/pdf,image/jpeg,image/png,.txt,.eml,text/plain,message/rfc822";
export const MAX_TEXT_BYTES = 256 * 1024;
export const NOT_ALLOWED = "Solo se aceptan archivos PDF, JPG o PNG, o un aviso del banco como texto (.txt o .eml).";
/** A bank notice saved as text or as an e-mail: the API takes it only as a comprobante. */
export const isTextFile = (f: { type: string; name?: string }) => f.type === "text/plain" || f.type === "message/rfc822" || /\.(txt|eml)$/i.test(f.name ?? "");

/** A plain reason to refuse a file before it leaves the browser; null when it can go. */
export function docProblem(file: { size: number; type: string; name?: string }): string | null {
  if (isTextFile(file)) return file.size > MAX_TEXT_BYTES ? "El aviso en texto pesa más de 256 KB." : null;
  if (!DOC_TYPES.includes(file.type)) return NOT_ALLOWED;
  if (file.size > MAX_DOC_BYTES) return "El archivo pesa más de 20 MB.";
  return null;
}

export async function attachDocument(subject: DocSubject, subjectId: string, file: File, kind: DocKind, key = newCaseCommandKey()): Promise<FinDocument> {
  const form = new FormData();
  form.append("subject_kind", subject);
  form.append("subject_id", subjectId);
  form.append("kind", isTextFile(file) ? "comprobante" : kind); // text is accepted only as a comprobante
  form.append("note", file.name); // the API still requires a note: the file name stands in until it is optional
  form.append("file", file, file.name);
  const out = (await post("/v2/commands/attach-finance-document", form, key)) as { document: Record<string, unknown> };
  const d = out.document;
  return { id: String(d.document_id), kind: String(d.kind), filename: String(d.original_filename), content_type: String(d.content_type), byte_size: Number(d.byte_size), attached_at: String(d.attached_at), attached_by: "" };
}

export const removeDocument = (documentId: string, note: string, key = newCaseCommandKey()) =>
  post("/v2/commands/remove-finance-document", { document_id: documentId, note }, key);

/** The signed link of a file. With `subject` (the row it hangs on) the API opens it only for that row: an id from another row opens nothing. */
export const documentUrl = (documentId: string, subject?: { kind: string; id: string }) =>
  fetchJsonGet<{ url: string; expires_in: number; filename: string }>(
    operatorApiUrl(`/v2/workspace/finance/finance-documents/${documentId}/url`, subject ? { subject_kind: subject.kind, subject_id: subject.id } : undefined));

export interface RegistroItem {
  at: string;
  who: string;
  what: string;
  event_type: string;
  subject: { kind: string; id: string };
  changes: Array<{ field: string; label: string; before: unknown; after: unknown }>;
  reason: string | null;
  restore?: { command: string; id: string } | null;
}

export interface QuitadaItem { kind: "supplier_order" | "expense" | "row_payment"; id: string; label: string; amount_clp: number; removed_at: string; removed_by: string | null; reason: string | null; restore: { command: string; id: string; expected_version?: number } }
/** Everything removed and still removed, not limited by the Registro's window. */
export const fetchQuitadas = () => fetchJsonGet<{ items: QuitadaItem[] }>(operatorApiUrl("/v2/workspace/finance/quitadas"));
/** The whole financial history, newest first, or one row's history when a subject is given. */
export const fetchRegistro = (subject?: { kind: string; id: string }, offset = 0) =>
  fetchJsonGet<{ items: RegistroItem[]; total?: number; has_more?: boolean }>(operatorApiUrl("/v2/workspace/finance/registro", { ...(subject ? { subject_kind: subject.kind, subject_id: subject.id, limit: "200" } : { limit: "300" }), ...(offset ? { offset: String(offset) } : {}) }));
