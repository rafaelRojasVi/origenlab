/** The «Comprobante» cell of every table: a chip per file that opens, or «falta el archivo · + Adjuntar». */
import { useRef } from "react";
import { DOC_ACCEPT } from "./docsApi";
import type { FinDocument } from "./plataApi";

/** `contexto` says what a file is attached to («la factura N.º 12»): it names the button for a screen reader and shows on hover. */
export function DocCell({ docs, onOpen, onAttach, disabled, contexto }: { docs: FinDocument[]; onOpen: (d: FinDocument) => void; onAttach?: (f: File) => void; disabled?: boolean; contexto?: string }) {
  const pick = useRef<HTMLInputElement>(null);
  const add = onAttach ? (
    <>
      <button type="button" disabled={disabled} onClick={(e) => { e.stopPropagation(); pick.current?.click(); }} aria-label={contexto ? `Adjuntar archivo a ${contexto}` : "Adjuntar archivo"} title={contexto ? `Adjuntar archivo a ${contexto}` : undefined}
        className={docs.length ? "h-6 w-6 rounded-md border border-dashed border-brand-600 text-[14px] leading-none text-accent hover:bg-brand-50" : "h-7 rounded-md border border-dashed border-brand-600 px-2 text-[12px] font-semibold text-accent hover:bg-brand-50"}>
        {docs.length ? "+" : "+ Adjuntar"}
      </button>
      <input ref={pick} type="file" accept={DOC_ACCEPT} className="hidden" aria-hidden="true" tabIndex={-1} onClick={(e) => e.stopPropagation()}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onAttach(f); }} />
    </>
  ) : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {docs.length === 0 ? <span className="text-ink-faint">falta el archivo</span> : (
        <>
          <button type="button" onClick={() => onOpen(docs[0])} title={docs[0].filename} className="inline-flex h-7 items-center gap-1 rounded-md border border-line-strong bg-canvas-raised px-2 text-[12px] hover:border-brand-600">
            <b className="font-semibold capitalize">{docs[0].kind}</b><span className="text-ink-muted">{docs[0].content_type.includes("pdf") ? "PDF" : /^(text|message)\//.test(docs[0].content_type) ? "texto" : "imagen"}</span>
          </button>
          {docs.length > 1 ? <span className="rounded-md border border-line px-1.5 text-[12px] text-ink-muted">+{docs.length - 1}</span> : null}
        </>
      )}
      {add}
    </span>
  );
}
