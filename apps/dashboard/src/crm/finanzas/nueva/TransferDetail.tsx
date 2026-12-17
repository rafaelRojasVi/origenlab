/** One transfer opened: its facts, who registered and confirmed it, its split, its documents, and every action. */
import { DOC_ACCEPT } from "./docsApi";
import { useRef } from "react";
import { Badge, Button, Drawer, fmtDate } from "../../ui";
import { clp, noCuentaText, STATUS_TEXT, transferTitle } from "./plataCalc";
import type { FinDocument, Transfer } from "./plataApi";

const who = (p: { name: string } | string) => (typeof p === "string" ? p : p.name);

export function TransferDetail({ t, desde, pending, canConfirm, onClose, onConfirm, onSeparar, onEdit, onRemove, onRestore, onAttach, onRemoveDoc, onOpenDoc }: {
  t: Transfer;
  /** The accounts' start day (ISO), for the «no cuenta» reason. */
  desde?: string | null;
  pending: boolean;
  canConfirm: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onSeparar: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onRestore: () => void;
  onAttach: (file: File) => void;
  onRemoveDoc: (d: FinDocument) => void;
  onOpenDoc: (d: FinDocument) => void;
}) {
  const pick = useRef<HTMLInputElement>(null);
  const removed = t.status === "quitada";
  return (
    <Drawer open onClose={onClose} title={`${transferTitle(t)} · ${clp(t.amount_clp)}`} subtitle={fmtDate(t.date)} busy={pending}
      footer={
        <div className="flex flex-wrap gap-2">
          {removed ? <Button onClick={onRestore} disabled={pending}>Restaurar</Button> : (
            <>
              {t.status === "por_confirmar" && canConfirm ? <Button variant="primary" onClick={onConfirm} disabled={pending}>Confirmar</Button> : null}
              {t.kind === "entrega" ? <Button onClick={onSeparar} disabled={pending}>Separar</Button> : null}
              <Button onClick={onEdit} disabled={pending}>Editar</Button>
              <Button variant="danger" onClick={onRemove} disabled={pending}>Quitar</Button>
            </>
          )}
        </div>
      }>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 text-[13px]">
        <dt className="text-ink-muted">Estado</dt>
        <dd><Badge tone={removed ? "bad" : t.status === "confirmada" ? "good" : "warn"}>{STATUS_TEXT[t.status]}</Badge></dd>
        <dt className="text-ink-muted">Anotada por</dt><dd>{t.registered_by.name}</dd>
        {noCuentaText(t, desde) ? <><dt className="text-ink-muted">En Mi plata</dt><dd>{noCuentaText(t, desde)}</dd></> : null}
        {t.confirmed ? (<><dt className="text-ink-muted">Confirmada por</dt><dd>{t.confirmed.by.name}</dd></>) : null}
        {t.status === "por_confirmar" && !canConfirm ? <><dt /><dd className="text-[12px] text-ink-muted">Todavía no cuenta (por eso Mi plata la deja en $0): la tiene que confirmar otra persona, no quien la anotó. Con un solo usuario, pídele a Tatiana o a Sebastián que entre y la confirme.</dd></> : null}
        {t.kind === "entrega" ? (<><dt className="text-ink-muted">Se pagó</dt><dd>{t.paid_to === "proveedor" ? "Directo al proveedor" : "A la empresa"}</dd></>) : null}
        <dt className="text-ink-muted">Nota</dt><dd className={t.notes ? "" : "text-ink-faint"}>{t.notes ?? "sin nota"}</dd>
        {t.removed ? (<><dt className="text-ink-muted">Quitada</dt><dd>{who(t.removed.by)}: «{t.removed.reason}»</dd></>) : null}
      </dl>
      {t.kind === "entrega" ? (
        <section aria-label="En qué se fue">
          <h3 className="mb-1 text-[13px] font-bold text-ink">En qué se fue</h3>
          <p className="mb-2 text-[12px] text-ink-muted">Ya en gastos {clp(t.allocated_clp)} · Sin asignar {clp(t.por_separar_clp)}</p>
          {t.allocations.length === 0 ? <p className="text-[12px] text-ink-faint">Todavía no se separó nada.</p> : (
            <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
              {t.allocations.map((a) => <li key={a.id} className="flex justify-between gap-3 px-3 py-1.5"><span className="truncate">{a.target.label}</span><span className="tabular-nums">{clp(a.amount_clp)}</span></li>)}
            </ul>
          )}
        </section>
      ) : null}
      <section aria-label="Comprobantes">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-[13px] font-bold text-ink">Comprobantes</h3>
          <button type="button" onClick={() => pick.current?.click()} disabled={pending} className="text-[12px] font-medium text-accent underline underline-offset-2">+ Adjuntar</button>
          <input ref={pick} type="file" accept={DOC_ACCEPT} className="hidden" aria-label="Adjuntar comprobante"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onAttach(f); }} />
        </div>
        {t.documents.length === 0 ? <p className={`text-[12px] ${t.kind === "entrega" || t.kind === "te_volvio" ? "text-warn" : "text-ink-faint"}`}>Sin comprobante.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
            {t.documents.map((d) => (
              <li key={d.id} className="flex items-center gap-2 px-3 py-1.5">
                <button type="button" onClick={() => onOpenDoc(d)} className="min-w-0 flex-1 truncate text-left font-medium text-accent hover:underline">{d.filename}</button>
                <span className="shrink-0 text-[11px] text-ink-faint">{d.attached_by}</span>
                <button type="button" aria-label={`Quitar ${d.filename}`} onClick={() => onRemoveDoc(d)} className="h-8 w-8 shrink-0 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Drawer>
  );
}
