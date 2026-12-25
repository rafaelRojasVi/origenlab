/**
 * Usage: `<Plegable titulo="Detalle" defaultOpen={false}>…</Plegable>`. A button toggles the content;
 * closed content is `hidden`, so it leaves the Tab order and the accessibility tree.
 */
import { useId, useState, type ReactNode } from "react";

export function Plegable({ titulo, defaultOpen = false, children, className = "" }: { titulo: ReactNode; defaultOpen?: boolean; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 rounded text-xs font-medium text-ink-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
      >
        <span aria-hidden="true" className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
        {titulo}
      </button>
      <div id={id} hidden={!open} className="mt-1">
        {children}
      </div>
    </div>
  );
}
