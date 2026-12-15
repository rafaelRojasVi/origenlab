/** «Pagado el»: the day a row was paid, edited in the cell. Always day-first (dd-mm-aaaa), whatever the browser's language. */
import { useState } from "react";
import { fmtDate } from "../../ui";
import { dayFirst, parseDayFirst } from "./DayInput";

export { parseDayFirst };

export function PaidOnCell({ value, editable, max, label, disabled, onChange }: { value: string | null; editable: boolean; max: string; label: string; disabled?: boolean; onChange: (day: string | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  if (!editable) return value ? <span>{fmtDate(value)}</span> : <span className="text-ink-faint">—</span>;
  if (text === null) {
    return <button type="button" aria-label={`Pagado el, ${label}`} disabled={disabled} onClick={(e) => { e.stopPropagation(); setBad(false); setText(value ? dayFirst(value) : ""); }}
      className={`h-7 rounded-md px-1 hover:bg-canvas-sunken ${value ? "text-ink" : "text-ink-faint hover:text-ink"}`}>{value ? fmtDate(value) : "falta dato"}</button>;
  }
  const commit = () => {
    const t = text.trim();
    if (t === "") { setText(null); if (value) onChange(null); return; }
    const iso = parseDayFirst(t);
    if (!iso || iso > max) { setBad(true); return; }
    setText(null);
    if (iso !== value) onChange(iso);
  };
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <input aria-label={`Escribir fecha de pago, ${label}`} value={text} autoFocus placeholder="dd-mm-aaaa" inputMode="numeric" aria-invalid={bad} title={bad ? "Escribe un día real que no sea futuro, como 10-12-2026" : undefined}
        onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setText(null); }}
        className={`h-7 w-[7.5rem] rounded-md border bg-transparent px-1 text-[12px] focus-visible:border-brand-600 ${bad ? "border-bad" : "border-line-strong"}`} />
    </span>
  );
}
