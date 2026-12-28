/**
 * The chips of Papeles, ordered by use. From 640 px every chip shows; on a phone the first ones show (plus the open one) and a clear
 * «Más (n)» opens the rest. The hidden chips are only `display: none` (no script needed), so they also leave the Tab order.
 */
import { useState } from "react";

export function Chips<T extends string>({ label, value, onChange, options, visibles = 3 }: {
  label: string; value: T; onChange: (v: T) => void; options: Array<{ id: T; label: string; count?: number }>; visibles?: number;
}) {
  const [mas, setMas] = useState(false);
  const ocultas = options.filter((o, i) => i >= visibles && o.id !== value).length;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      {options.map((o, i) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={`min-h-11 items-center rounded-full border px-3 text-[13px] font-semibold transition-colors sm:min-h-8 ${i >= visibles && o.id !== value && !mas ? "hidden sm:inline-flex" : "inline-flex"} ${value === o.id ? "border-brand-600 bg-brand-50 text-accent-strong" : "border-line bg-canvas-raised text-ink-muted hover:text-ink"}`}>
          {o.label}{o.count === undefined ? null : <>&nbsp;<span className="tabular-nums">({o.count})</span></>}
        </button>
      ))}
      {ocultas > 0 ? (
        <button type="button" aria-expanded={mas} onClick={() => setMas((v) => !v)}
          className="inline-flex min-h-11 items-center rounded-full border border-dashed border-line-strong px-3 text-[13px] font-semibold text-accent hover:bg-canvas-sunken sm:hidden">
          {mas ? "Menos" : `Más (${ocultas})`}
        </button>
      ) : null}
    </div>
  );
}
