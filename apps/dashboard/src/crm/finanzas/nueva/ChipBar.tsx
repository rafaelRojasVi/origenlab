/** The filter chips of every tab: «Label (n)», one pressed at a time. */
export function ChipBar<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: Array<{ id: T; label: string; count?: number }> }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={`min-h-8 rounded-full border px-3 text-[13px] font-semibold transition-colors ${value === o.id ? "border-brand-600 bg-brand-50 text-accent-strong" : "border-line bg-canvas-raised text-ink-muted hover:text-ink"}`}>
          {o.label}{o.count === undefined ? null : <> <span className="tabular-nums">({o.count})</span></>}
        </button>
      ))}
    </div>
  );
}
