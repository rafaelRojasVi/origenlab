/** The ONE document viewer: the files of one row in a side panel (PDF or image), previous / next, download, attach, remove. */
import { useEffect, useRef, useState } from "react";
import { Button, Drawer } from "../../ui";
import { documentUrl, DOC_ACCEPT } from "./docsApi";
import type { FinDocument } from "./plataApi";

const isImage = (d: FinDocument) => d.content_type.startsWith("image/");
/** A bank notice as text is downloaded, never opened in the browser. */
const isText = (d: FinDocument) => /^(text|message)\//.test(d.content_type);

export function DocViewer({ title, docs, docId, onSelect, onClose, onAttach, onRemove, busy, getUrl }: {
  title: string;
  docs: FinDocument[];
  docId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  onAttach?: (f: File) => void;
  onRemove?: (d: FinDocument) => void;
  busy?: boolean;
  /** The signed link of a document; finance files by default (with the document's own row), case documents (OC) for Ventas. */
  getUrl?: (id: string) => Promise<string>;
}) {
  const found = docs.findIndex((d) => d.id === docId);
  const i = found < 0 ? 0 : found;
  const d = docs[i];
  const [link, setLink] = useState<{ id: string; url: string } | { id: string; error: true; status: number } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const id = d?.id;
  useEffect(() => {
    if (!id || id.startsWith("tmp-")) return;
    let live = true;
    const own = docs.find((x) => x.id === id);
    (getUrl ? getUrl(id) : documentUrl(id, { kind: own?.subject_kind ?? "", id: own?.subject_id ?? "" }).then((r) => r.url)).then((url) => live && setLink({ id, url })).catch((e: unknown) => live && setLink({ id, error: true, status: (e as { status?: number })?.status ?? 0 }));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- getUrl is a stable choice per page
  }, [id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === "ArrowLeft" && i > 0) onSelect(docs[i - 1].id);
      if (e.key === "ArrowRight" && i < docs.length - 1) onSelect(docs[i + 1].id);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [i, docs, onSelect]);

  // Last file removed: nothing left to show.
  useEffect(() => { if (docs.length === 0) onClose(); }, [docs.length, onClose]);
  if (!d) return null;
  const ready = link && link.id === d.id ? link : null;
  const nav = "h-9 w-9 rounded-md border border-line text-[16px] hover:bg-canvas-sunken disabled:opacity-40";
  return (
    <Drawer open onClose={onClose} width="wide" busy={busy} title={d.filename} subtitle={`${title} · ${d.kind} · archivo ${i + 1} de ${docs.length}`}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="Archivo anterior" className={nav} disabled={i === 0} onClick={() => onSelect(docs[i - 1].id)}>←</button>
          <button type="button" aria-label="Archivo siguiente" className={nav} disabled={i >= docs.length - 1} onClick={() => onSelect(docs[i + 1].id)}>→</button>
          {ready && "url" in ready ? <a href={ready.url} download={d.filename} className="inline-flex h-11 sm:h-9 items-center rounded-md border border-line px-3 text-[13px] font-semibold hover:bg-canvas-sunken">Descargar</a> : null}
          <span className="flex-1" />
          {onAttach ? <><Button variant="secondary" onClick={() => pick.current?.click()} disabled={busy}>+ Adjuntar otro</Button>
            <input ref={pick} type="file" accept={DOC_ACCEPT} className="hidden" aria-label="Adjuntar archivo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onAttach(f); }} /></> : null}
          {onRemove ? <Button variant="danger" onClick={() => onRemove(d)} disabled={busy}>Quitar</Button> : null}
        </div>
      }>
      <div className="-m-5 h-[calc(100%+2.5rem)] min-h-[60vh] bg-canvas-sunken">
        {!ready ? <p role="status" className="p-6 text-[13px] text-ink-muted">{d.id.startsWith("tmp-") ? "Subiendo el archivo…" : "Abriendo el archivo…"}</p>
          : "error" in ready ? <p role="alert" className="p-6 text-[13px] text-bad">{ready.status === 503 ? "El archivo no está en el almacenamiento del servidor, aunque el sistema lo tiene anotado. Avísale a Rafael para que lo vuelva a subir." : ready.status === 404 ? "Este archivo ya no existe." : ready.status === 0 ? "No se pudo abrir el archivo: revisa tu conexión y prueba de nuevo." : "No se pudo abrir el archivo. Prueba de nuevo en un momento."}</p>
          : isText(d) ? <div className="p-6 text-[13px] text-ink-muted"><p className="mb-3">Es un aviso en texto: se descarga, no se abre aquí.</p><a href={ready.url} download={d.filename} className="inline-flex h-11 items-center rounded-md border border-line bg-canvas-raised px-4 font-semibold text-ink hover:bg-canvas-sunken">Descargar {d.filename}</a></div>
          : isImage(d) ? <img src={ready.url} alt={d.filename} className="mx-auto max-h-full max-w-full object-contain" />
          : <iframe title={d.filename} src={ready.url} className="h-full min-h-[60vh] w-full border-0" />}
      </div>
    </Drawer>
  );
}
