/** «Pagado el»: the day a row was paid, edited in the cell. Always day-first (dd-mm-aaaa), whatever the browser's language. */
import { useState } from "react";
import { fmtDate } from "../../ui";

/** «10-12-2026» or «10/12/26» → «2026-12-10»; null when it is not a real day. */
export function parseDayFirst(text: string): string | null {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(text.trim());
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
  if (d.getFullYear() !== y || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[1])) return null;
  return `${y}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
}
const dayFirst = (iso: string) => iso.split("-").reverse().join("-");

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
