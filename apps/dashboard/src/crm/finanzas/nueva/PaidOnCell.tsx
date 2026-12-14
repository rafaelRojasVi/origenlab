/** «Pagado el»: the day a row was paid, edited in the cell. Empty reads «falta dato» and a click opens the date box. */
import { useState } from "react";
import { fmtDate } from "../../ui";

export function PaidOnCell({ value, editable, max, label, disabled, onChange }: { value: string | null; editable: boolean; max: string; label: string; disabled?: boolean; onChange: (day: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editable) return value ? <span>{fmtDate(value)}</span> : <span className="text-ink-faint">—</span>;
  if (!editing && !value) return <button type="button" aria-label={`Poner fecha de pago, ${label}`} disabled={disabled} onClick={(e) => { e.stopPropagation(); setEditing(true); }} className="h-7 rounded-md px-1 text-ink-faint hover:bg-canvas-sunken hover:text-ink">falta dato</button>;
  return (
    <input type="date" aria-label={`Pagado el, ${label}`} value={value ?? ""} max={max} disabled={disabled} autoFocus={editing}
      onClick={(e) => e.stopPropagation()} onBlur={() => setEditing(false)} onKeyDown={(e) => { if (e.key === "Escape") setEditing(false); }}
      onChange={(e) => { setEditing(false); onChange(e.target.value || null); }}
      className="h-7 w-[7.5rem] rounded-md border border-transparent bg-transparent px-1 text-[12px] hover:border-line-strong focus-visible:border-brand-600" />
  );
}
