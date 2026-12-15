/** The ONE date control of the new Finanzas screens: day-first text (dd-mm-aaaa), whatever the browser's language. */
import { useState } from "react";

/** «10-12-2026» or «10/12/26» → «2026-12-10»; null when it is not a real day. */
export function parseDayFirst(text: string): string | null {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(text.trim());
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
  if (d.getFullYear() !== y || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[1])) return null;
  return `${y}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
}
export const dayFirst = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "");

/**
 * Controlled by an ISO day. A text that is not a real day reports "" (so a form's «required» blocks saving) and
 * keeps what was typed, marked red; a form that wants a «not in the future» rule passes `invalid`.
 */
export function DayInput({ id, value, onChange, invalid, label, className = "", onBad }: { id?: string; value: string; onChange: (iso: string) => void; invalid?: boolean; onBad?: (bad: boolean) => void; label?: string; className?: string }) {
  const [text, setText] = useState(dayFirst(value));
  const typedOk = text.trim() === "" || parseDayFirst(text) !== null;
  // The parent changed the value (reset, edit another row): show it, unless it is what the text already says.
  if (value !== (parseDayFirst(text) ?? "") && (value !== "" || typedOk)) setText(dayFirst(value));
  return (
    <>
    <input id={id} aria-label={label} value={text} placeholder="dd-mm-aaaa" inputMode="numeric" autoComplete="off" aria-invalid={invalid || !typedOk}
      title={!typedOk ? "Escribe un día real, como 10-12-2026" : undefined}
      onChange={(e) => { const iso = parseDayFirst(e.target.value); setText(e.target.value); onBad?.(e.target.value.trim() !== "" && iso === null); onChange(iso ?? ""); }}
      className={`h-10 w-full rounded-md border bg-canvas-raised px-3 text-[14px] focus-visible:border-brand-600 ${invalid || !typedOk ? "border-bad" : "border-line-strong"} ${className}`} />
    {!typedOk ? <p role="alert" className="mt-1 text-[12px] text-bad">Escribe un día real, como 10-12-2026.</p> : null}
    </>
  );
}
