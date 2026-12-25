/** A money box in whole pesos that formats thousands as you type («1.190.000») and keeps the caret where the digits are. */
import { useLayoutEffect, useRef } from "react";

export const conPuntos = (n: number): string => (n ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "");
const soloDigitos = (s: string): number => parseInt(s.replace(/\D/g, ""), 10) || 0;

export function MontoInput({ id, value, onChange, label, describedBy, invalid }: { id: string; value: number; onChange: (n: number) => void; label: string; describedBy?: string; invalid?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const digitosAntesDelCursor = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const c = digitosAntesDelCursor.current;
    if (!el || c === null || document.activeElement !== el) return;
    digitosAntesDelCursor.current = null;
    let n = 0;
    let pos = 0;
    for (let i = 0; i < el.value.length && n < c; i++) if (/\d/.test(el.value[i])) { n++; pos = i + 1; }
    el.setSelectionRange(pos, pos);
  });
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-ink">
      <span aria-hidden="true">$</span>
      <input ref={ref} id={id} inputMode="numeric" autoComplete="off" aria-label={label} aria-describedby={describedBy} aria-invalid={invalid || undefined} placeholder="0" value={conPuntos(value)}
        onChange={(e) => {
          const pos = e.target.selectionStart ?? e.target.value.length;
          digitosAntesDelCursor.current = (e.target.value.slice(0, pos).match(/\d/g) ?? []).length;
          onChange(soloDigitos(e.target.value));
        }}
        className="h-10 w-36 min-w-0 rounded-md border border-line-strong bg-canvas-raised px-2.5 text-right text-[14px] tabular-nums text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600" />
    </span>
  );
}
