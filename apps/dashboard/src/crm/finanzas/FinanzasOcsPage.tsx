/**
 * «Ventas» (until its own page) — Finanzas › Ventas, the OCs page. One row per won case: the client's purchase order and our order to the supplier,
 * each with «Ver» / «Descargar», and a button to attach the supplier order (PDF, JPG or PNG from the computer).
 * Both are `crm.opportunity_document` rows (kind `purchase_order` / `supplier_order`); the files are opened with
 * the same signed link as the case drawer.
 */
import { useRef, useState } from "react";
import { ACCEPTED_DOCUMENT_TYPES, attachPurchaseOrder, documentRefusalText, fetchCaseDocumentUrl, useMayAttachCaseDocuments } from "../caseDocuments";
import { keyAfterFailure, newCaseCommandKey } from "../caseCommands";
import { crmHash, type CrmSection } from "../crmRoute";
import { Badge, Button, ResourceGate, fmtDate } from "../ui";
import { useResource } from "../useResource";
import { fetchFinanceOcs, type OcCase, type OcDocument } from "./financeApi";
import { FinanzasHeader } from "./FinanzasTabs";

type Navigate = (section: CrmSection, id?: string | null) => void;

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
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 truncate">{doc.document_number ? `Nº ${doc.document_number} · ` : ""}{doc.original_filename}</span>
      <span className="text-xs text-ink-muted">{fmtDate(doc.attached_at)}</span>
      <Button onClick={() => void open(false)}>Ver</Button>
      <Button onClick={() => void open(true)}>Descargar</Button>
    </li>
  );
}

function CaseRow({ c, onChanged, navigate }: { c: OcCase; onChanged: () => void; navigate: Navigate }) {
  const mayAttach = useMayAttachCaseDocuments();
  const input = useRef<HTMLInputElement>(null);
  const key = useRef(newCaseCommandKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function attach(file: File) {
    setBusy(true);
    setError(null);
    try {
      await attachPurchaseOrder({ kind: "file", file }, { opportunity_id: c.opportunity_id, kind: "supplier_order", note: "Pedido a proveedor adjunto desde Finanzas › OCs" }, key.current);
      key.current = newCaseCommandKey();
      onChanged();
    } catch (err) {
      key.current = keyAfterFailure(err, key.current);
      setError(documentRefusalText(err));
    } finally {
      setBusy(false);
    }
  }

  const group = (title: string, missing: string, docs: OcDocument[]) => (
    <div className="flex-1 min-w-[16rem]">
      <p className="text-[11px] font-medium text-ink-muted">{title}</p>
      {docs.length === 0 ? <Badge tone="warn">{missing}</Badge> : <ul className="flex flex-col gap-1">{docs.map((d) => <DocLine key={d.document_id} caseId={c.opportunity_id} doc={d} onError={setError} />)}</ul>}
    </div>
  );

  return (
    <li className="rounded-xl border border-line bg-raised px-4 py-3" data-testid="oc-row">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[13px] font-bold">{c.title}</h2>
        <span className="text-xs text-ink-muted">{[c.org_name, c.closed_on ? `ganada ${fmtDate(c.closed_on)}` : null].filter(Boolean).join(" · ")}</span>
        <a
          href={crmHash("fin-venta", c.opportunity_id)}
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("fin-venta", c.opportunity_id); }}
          className="ml-auto text-xs font-semibold text-accent underline-offset-2 hover:underline"
        >
          Ver la ficha de la venta
        </a>
      </div>
      <div className="flex flex-wrap gap-4">
        {group("OC del cliente", "falta OC del cliente", c.purchase_orders)}
        {group("Pedido a proveedor", "falta pedido a proveedor", c.supplier_orders)}
      </div>
      {mayAttach ? (
        <div className="mt-2">
          <input ref={input} type="file" accept={ACCEPTED_DOCUMENT_TYPES} className="sr-only" disabled={busy} aria-label={`Archivo del pedido a proveedor de ${c.title}`}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void attach(f); }} />
          <Button onClick={() => input.current?.click()} disabled={busy} busy={busy} busyLabel="Adjuntando…">Adjuntar pedido a proveedor</Button>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-1 text-xs text-bad">{error}</p> : null}
    </li>
  );
}

export function FinanzasOcsPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceOcs);
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <FinanzasHeader active="fin-ventas" navigate={navigate} />
      <ResourceGate state={state} reload={reload} errorTitle="No se pudieron cargar las OCs">
        {(data) => data.items.length === 0
          ? <p className="rounded-xl border border-line bg-raised px-4 py-6 text-center text-[13px] text-ink-muted">No hay ventas ganadas.</p>
          : <ul className="flex flex-col gap-3">{data.items.map((c) => <CaseRow key={c.opportunity_id} c={c} onChanged={reload} navigate={navigate} />)}</ul>}
      </ResourceGate>
    </div>
  );
}
