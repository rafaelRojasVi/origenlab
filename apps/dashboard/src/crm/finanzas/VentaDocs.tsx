/** «Documentos» of a sale: the client's OC and our order to the supplier, each with «Ver» / «Descargar» (the case drawer's signed link),
 *  «Falta» when missing, and the buttons that attach either one (PDF, JPG or PNG from the computer). */
import { useRef, useState } from "react";
import { ACCEPTED_DOCUMENT_TYPES, attachPurchaseOrder, documentRefusalText, fetchCaseDocumentUrl, useMayAttachCaseDocuments } from "../caseDocuments";
import { keyAfterFailure, newCaseCommandKey } from "../caseCommands";
import { Badge, Button, fmtDate } from "../ui";
import type { OcCase, OcDocument } from "./financeApi";

function DocLine({ caseId, doc, onError }: { caseId: string; doc: OcDocument; onError: (m: string) => void }) {
  async function open(download: boolean) {
    // The tab opens on the click itself (a later window.open would be blocked as a pop-up).
    const tab = download ? null : window.open("about:blank", "_blank");
    try {
      const url = await fetchCaseDocumentUrl(caseId, doc.document_id);
      if (download) window.location.assign(`${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(doc.original_filename)}`);
      else if (tab) { tab.opener = null; tab.location.href = url; } else window.location.assign(url);
    } catch (err) {
      tab?.close();
      onError(documentRefusalText(err));
    }
  }
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
      <span className="min-w-0 flex-1 basis-40 break-words">{doc.document_number ? `Nº ${doc.document_number} · ` : ""}{doc.original_filename}
        <span className="block text-xs text-ink-muted">{fmtDate(doc.attached_at)}</span></span>
      <Button onClick={() => void open(false)} className="!h-10 !text-[13px]">Ver<span className="sr-only"> {doc.original_filename}</span></Button>
      <Button onClick={() => void open(true)} className="!h-10 !text-[13px]">Descargar<span className="sr-only"> {doc.original_filename}</span></Button>
    </li>
  );
}

export function AttachButton({ c, kind, label, ariaLabel, onChanged, onError, variant }: {
  c: OcCase; kind: "purchase_order" | "supplier_order"; label: string; ariaLabel: string; onChanged: () => void; onError: (m: string | null) => void; variant?: "primary";
}) {
  const input = useRef<HTMLInputElement>(null);
  const key = useRef(newCaseCommandKey());
  const [busy, setBusy] = useState(false);
  async function attach(file: File) {
    setBusy(true);
    onError(null);
    try {
      await attachPurchaseOrder({ kind: "file", file }, { opportunity_id: c.opportunity_id, kind, note: kind === "supplier_order" ? "Pedido a proveedor adjunto desde Finanzas › Ventas" : "OC del cliente adjunta desde Finanzas › Ventas" }, key.current);
      key.current = newCaseCommandKey();
      onChanged();
    } catch (err) {
      key.current = keyAfterFailure(err, key.current);
      onError(documentRefusalText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <input ref={input} type="file" accept={ACCEPTED_DOCUMENT_TYPES} className="sr-only" disabled={busy} aria-label={ariaLabel}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void attach(f); }} />
      <Button onClick={() => input.current?.click()} disabled={busy} busy={busy} busyLabel="Adjuntando…" variant={variant} className="!h-10 !text-[13px]">{label}</Button>
    </>
  );
}

export function VentaDocs({ c, onChanged }: { c: OcCase; onChanged: () => void }) {
  const mayAttach = useMayAttachCaseDocuments();
  const [error, setError] = useState<string | null>(null);
  const group = (title: string, docs: OcDocument[], kind: "purchase_order" | "supplier_order", attachLabel: string, attachAria: string) => (
    <div>
      <h4 className="mb-1.5 text-[12.5px] font-semibold text-ink-muted">{title}</h4>
      {docs.length === 0 ? <p className="mb-1.5"><Badge tone="bad">Falta {title.toLowerCase()}</Badge></p> : (
        <ul className="mb-1.5 flex flex-col gap-2">{docs.map((d) => <DocLine key={d.document_id} caseId={c.opportunity_id} doc={d} onError={setError} />)}</ul>
      )}
      {mayAttach ? <AttachButton c={c} kind={kind} label={attachLabel} ariaLabel={attachAria} onChanged={onChanged} onError={setError} /> : null}
    </div>
  );
  return (
    <div className="grid gap-4">
      {group("OC del cliente", c.purchase_orders, "purchase_order", "Adjuntar OC del cliente", `Archivo de la OC del cliente de ${c.title}`)}
      {group("Pedido al proveedor", c.supplier_orders, "supplier_order", "Adjuntar pedido a proveedor", `Archivo del pedido a proveedor de ${c.title}`)}
      {error ? <p role="alert" className="text-xs text-bad">{error}</p> : null}
    </div>
  );
}
