/** A whole number between `min` and `max` (the number of instalments: 1 to 48), judged as it is typed. */
import { useId, useState } from "react";
import { leerEntero } from "./monto";

export function EnteroInput({ id, value, onChange, label, min = 1, max = 48, className = "" }: { id: string; value: number; onChange: (n: number) => void; label: string; min?: number; max?: number; className?: string }) {
  const [texto, setTexto] = useState(value ? String(value) : "");
  const [error, setError] = useState<string | null>(null);
  const hint = useId();
  if (value !== (leerEntero(texto, min, max).valor ?? 0)) { setTexto(value ? String(value) : ""); setError(null); } // the parent changed it
  return (
    <span className="inline-flex flex-col gap-1">
      <input id={id} aria-label={label} aria-invalid={!!error || undefined} aria-describedby={error ? hint : undefined} inputMode="numeric" autoComplete="off" value={texto}
        onChange={(e) => { const r = leerEntero(e.target.value, min, max); setTexto(e.target.value); setError(r.error); onChange(r.valor ?? 0); }}
        className={`h-11 w-20 rounded-md border bg-canvas-raised px-2.5 text-[14px] text-ink focus:outline-none focus:ring-1 focus:ring-brand-600 ${error ? "border-bad" : "border-line-strong focus:border-brand-600"} ${className}`} />
      {error ? <span id={hint} role="alert" className="max-w-48 text-xs font-normal text-bad">{error}</span> : null}
    </span>
  );
}
