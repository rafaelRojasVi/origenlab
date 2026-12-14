/** Documents on a finance row (PDF, JPG, PNG): attach, remove, and the 10-minute signed link. Shared by every tab. */
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import { newCaseCommandKey } from "../../caseCommands";
import { toast } from "../../ui";
import { post } from "../financeApi";
import type { FinDocument } from "./plataApi";

export type DocSubject = "partner_transfer" | "expense" | "supplier_order" | "purchase_document" | "invoice" | "tax_giro";
export type DocKind = "factura" | "boleta" | "comprobante" | "oc" | "aduana" | "otro";

export const MAX_DOC_BYTES = 20 * 1024 * 1024;
export const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png"];

/** A plain reason to refuse a file before it leaves the browser; null when it can go. */
export function docProblem(file: { size: number; type: string }): string | null {
  if (!DOC_TYPES.includes(file.type)) return "Solo se aceptan archivos PDF, JPG o PNG.";
  if (file.size > MAX_DOC_BYTES) return "El archivo pesa más de 20 MB.";
  return null;
}

export async function attachDocument(subject: DocSubject, subjectId: string, file: File, kind: DocKind, key = newCaseCommandKey()): Promise<FinDocument> {
  const form = new FormData();
  form.append("subject_kind", subject);
  form.append("subject_id", subjectId);
  form.append("kind", kind);
  form.append("note", "Adjuntado desde Finanzas.");
  form.append("file", file, file.name);
  const out = (await post("/v2/commands/attach-finance-document", form, key)) as { document: Record<string, unknown> };
  const d = out.document;
  return { id: String(d.document_id), kind: String(d.kind), filename: String(d.original_filename), content_type: String(d.content_type), byte_size: Number(d.byte_size), attached_at: String(d.attached_at), attached_by: "" };
}

export const removeDocument = (documentId: string, note: string, key = newCaseCommandKey()) =>
  post("/v2/commands/remove-finance-document", { document_id: documentId, note }, key);

export const documentUrl = (documentId: string) =>
  fetchJsonGet<{ url: string; expires_in: number; filename: string }>(operatorApiUrl(`/v2/workspace/finance/finance-documents/${documentId}/url`));

/** Opens a document in a new tab through its 10-minute signed link (the side viewer replaces this in step 3). */
export function openDocument(d: { id: string }): void {
  const w = window.open("", "_blank");
  documentUrl(d.id).then((r) => { if (w) w.location.href = r.url; }).catch(() => { w?.close(); toast("No se pudo abrir el archivo.", "bad"); });
}
