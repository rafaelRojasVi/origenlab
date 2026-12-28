/**
 * The ONE date box of «Finanzas (nuevo)»: the day typed as dd-mm-aaaa (whatever the browser's language; «10122026» becomes
 * «10-12-2026»), an ISO day on the way out (`""` while it is not a real day). A day that is probably a typo (more than 60 days
 * ahead, or before last year) says «¿Seguro? <día en palabras>» and waits for a tick; a day before the accounts' start says what
 * that means (`antesDelInicio`). Reuses the day-first reading of the current section.
 */
import { useEffect, useId, useState } from "react";
import { dayFirst, parseDayFirst } from "../../nueva/DayInput";
import { avisoFecha, diaEnPalabras } from "./monto";

export function FechaInput({ id, value, onChange, label, hoy, invalid, inicioCuentas, antesDelInicio, onConfirmada, onError }: {
  id: string; value: string; onChange: (iso: string) => void; label: string;
  /** Today (ISO): the «¿Seguro?» check counts from it. */
  hoy: string; invalid?: boolean;
  /** The accounts' first day (ISO) and what a day before it means for the figures (shown only then). */
  inicioCuentas?: string; antesDelInicio?: string;
  /** `true` when the day is normal or the person ticked «Sí, es esa fecha». */
  onConfirmada?: (ok: boolean) => void; onError?: (mensaje: string | null) => void;
}) {
  const [texto, setTexto] = useState(dayFirst(value));
  const [sure, setSure] = useState(false);
  const aviso = value ? avisoFecha(value, hoy) : null;
  const malo = texto.trim() !== "" && parseDayFirst(texto) === null;
  const hint = useId();
  if (value !== (parseDayFirst(texto) ?? "") && (value !== "" || !malo)) setTexto(dayFirst(value)); // the parent changed it
  useEffect(() => { onConfirmada?.(!aviso || sure); }, [aviso, sure]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onError?.(malo ? "Escribe un día real, como 10-12-2026" : null); }, [malo]); // eslint-disable-line react-hooks/exhaustive-deps
  const cambiar = (raw: string) => {
    const t = /^\d{8}$/.test(raw.trim()) ? `${raw.slice(0, 2)}-${raw.slice(2, 4)}-${raw.slice(4)}` : raw;
    setTexto(t); setSure(false);
    onChange(parseDayFirst(t) ?? "");
  };
  return (
    <span className="inline-flex flex-col gap-1">
      <input id={id} aria-label={label} aria-describedby={hint} aria-invalid={invalid || malo || undefined} value={texto} placeholder="dd-mm-aaaa" inputMode="numeric" autoComplete="off" onChange={(e) => cambiar(e.target.value)}
        className={`h-11 w-full rounded-md border bg-canvas-raised px-3 text-[14px] text-ink focus:outline-none focus:ring-1 focus:ring-brand-600 ${invalid || malo ? "border-bad" : "border-line-strong focus:border-brand-600"}`} />
      <span id={hint} className="text-xs font-normal text-ink-muted">
        {malo ? <span role="alert" className="text-bad">Escribe un día real, como 10-12-2026.</span> : value ? (aviso ? "" : diaEnPalabras(value)) : "día-mes-año"}
      </span>
      {aviso ? (
        <label className="flex cursor-pointer items-start gap-2 text-xs font-normal text-ink">
          <input type="checkbox" className="mt-0.5 size-4" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          <span><b className="font-semibold">{aviso}</b> Marca «Sí, es esa fecha» para poder guardar.</span>
        </label>
      ) : null}
      {inicioCuentas && antesDelInicio && value && value < inicioCuentas ? <span role="note" className="max-w-64 text-xs font-normal text-warn">Es antes del {diaEnPalabras(inicioCuentas)}, cuando empiezan las cuentas de los socios: {antesDelInicio}</span> : null}
    </span>
  );
}
