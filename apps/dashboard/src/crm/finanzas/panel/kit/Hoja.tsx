/** A small side sheet with a form for the new facts (a bank reading, an agreement, a day, an estimate): labelled fields, plain errors, «Guardar». */
import { useId, type FormEvent, type ReactNode } from "react";
import { Button, Drawer } from "../../../ui";

export const INPUT = "h-10 w-full rounded-md border border-line-strong bg-canvas-raised px-2.5 text-[14px] text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600";

export function Campo({ label, ayuda, children, htmlFor }: { label: string; ayuda?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-ink">{label}</label>
      {children}
      {ayuda ? <p className="text-[11px] text-ink-muted">{ayuda}</p> : null}
    </div>
  );
}

export function Hoja({ titulo, subtitulo, onClose, onSubmit, guardando, error, boton = "Guardar", children }: {
  titulo: string; subtitulo?: string; onClose: () => void; onSubmit: () => void; guardando: boolean; error: string | null; boton?: string; children: ReactNode;
}) {
  const form = useId();
  const enviar = (e: FormEvent) => { e.preventDefault(); onSubmit(); };
  return (
    <Drawer open onClose={onClose} title={titulo} subtitle={subtitulo} busy={guardando}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose} disabled={guardando}>Cancelar</Button><Button variant="primary" type="submit" form={form} disabled={guardando}>{guardando ? "Guardando…" : boton}</Button></div>}>
      <form id={form} noValidate onSubmit={enviar} className="space-y-4">
        {children}
        {error ? <div role="alert" className="rounded-md border border-bad/30 bg-bad-bg px-3 py-2 text-[13px] text-bad">{error}</div> : null}
      </form>
    </Drawer>
  );
}
