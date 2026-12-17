/** The ONE form sheet of the new Finanzas: a side sheet with a pinned «Guardar» / «Cancelar» footer, the error under the form. */
import type { FormEvent, ReactNode } from "react";
import { Button, Drawer } from "../../ui";

export function FormSheet({ title, subtitle, onClose, onSubmit, submitLabel = "Guardar", busy = false, canSubmit = true, error, children, wide = false }: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel?: string;
  busy?: boolean;
  canSubmit?: boolean;
  error?: string | null;
  children: ReactNode;
  wide?: boolean;
}) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (canSubmit && !busy) onSubmit(); };
  return (
    <Drawer open onClose={onClose} title={title} subtitle={subtitle} width={wide ? "wide" : "default"}
      footer={
        <div className="flex items-center gap-2">
          {error ? <p role="alert" className="min-w-0 flex-1 text-[12px] text-bad">{error}</p> : <span className="flex-1" />}
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button variant="primary" busy={busy} busyLabel="Guardando…" disabled={!canSubmit} onClick={onSubmit}>{submitLabel}</Button>
        </div>
      }>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {children}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Drawer>
  );
}
