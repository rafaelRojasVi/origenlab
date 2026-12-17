/** Sticky bar over the picked rows: «N filas · $X», «Pagó con» and «Pagado el» for all of them at once, or one case for all. */
import { useEffect, useState } from "react";
import { Button, SelectInput } from "../../ui";
import { DayInput } from "./DayInput";
import { clp } from "./plataCalc";

export interface BulkFailure { name: string; reason: string }

export function BulkBar({ hidden = 0, n, totalClp, today, busy, progress, failures, caseChoices, assignable, onPay, onAssign, onClear }: {
  hidden?: number; n: number; totalClp: number; today: string; busy: boolean;
  progress: { done: number; total: number } | null;
  failures: BulkFailure[];
  /** Cases to pick from, when some picked rows are purchases without a case; null while it loads. */
  caseChoices: Array<{ id: string; label: string }> | null;
  assignable: number;
  onPay: (paidBy: "sebastian" | "tatiana" | undefined, paidOn: string | undefined) => void;
  onAssign: (caseId: string) => void;
  onClear: () => void;
}) {
  const [day, setDay] = useState("");
  const [bad, setBad] = useState(false);
  const [reset, setReset] = useState(0);
  const future = day > today;
  // No rows left: the typed text goes too (a remount clears what a typo left in the box).
  useEffect(() => { if (n === 0) { setDay(""); setBad(false); setReset((k) => k + 1); } }, [n]);
  if (n === 0 && failures.length === 0) return null;
  const on = day && !future ? day : undefined;
  return (
    <section aria-label="Filas elegidas" className="sticky bottom-2 z-20 mt-3 rounded-lg border border-brand-600/40 bg-canvas-raised px-4 py-3 shadow-lg">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <p className="text-[14px] font-bold text-ink" aria-live="polite">{n} {n === 1 ? "fila" : "filas"} · <span className="tabular-nums">{clp(totalClp)}</span> <span className="text-[11px] font-normal text-ink-muted">con IVA</span></p>
        <div className="flex items-center gap-1.5"><span className="text-[12px] text-ink-muted">Pagó con:</span>
          <Button variant="primary" disabled={busy || n === 0 || bad || future} onClick={() => onPay("sebastian", on)}>Sebastián</Button>
          <Button variant="primary" disabled={busy || n === 0 || bad || future} onClick={() => onPay("tatiana", on)}>Tatiana</Button>
        </div>
        <label className="block text-[12px] text-ink-muted">Pagado el (opcional)<div className="w-36"><DayInput key={reset} value={day} onChange={setDay} onBad={setBad} invalid={future} label="Pagado el, para todas" /></div></label>
        {on ? <Button variant="secondary" disabled={busy || n === 0} onClick={() => onPay(undefined, on)}>Solo la fecha</Button> : null}
        {assignable > 0 ? (
          <label className="block text-[12px] text-ink-muted">Caso ({assignable} sin caso)
            <div className="w-56"><SelectInput value="" onChange={(id) => { if (id) onAssign(id); }} disabled={busy || !caseChoices}
              options={[{ value: "", label: caseChoices ? "Elegir el caso…" : "Cargando casos…" }, ...(caseChoices ?? []).map((c) => ({ value: c.id, label: c.label }))]} /></div>
          </label>
        ) : null}
        <span className="flex-1" />
        {hidden > 0 ? <span className="text-[12px] text-warn">{hidden} {hidden === 1 ? "elegida está oculta" : "elegidas están ocultas"} por el filtro y no se toca{hidden === 1 ? "" : "n"}.</span> : null}
        <Button variant="quiet" disabled={busy} onClick={onClear}>Quitar la selección</Button>
      </div>
      {future ? <p className="mt-1 text-[12px] text-bad">La fecha no puede ser futura.</p> : null}
      {progress ? <p role="status" className="mt-2 text-[12px] text-ink-muted">Guardando {progress.done} de {progress.total}…<span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-canvas-sunken"><span className="block h-full bg-brand-600 transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} /></span></p> : null}
      {failures.length ? (
        <div role="alert" className="mt-2 rounded-md border border-bad/40 bg-bad-bg px-3 py-2 text-[12px] text-bad">
          <b>{failures.length} no se pudieron guardar (siguen elegidas):</b>
          <ul className="mt-1 list-disc pl-4">{failures.map((f) => <li key={f.name}>{f.name}: {f.reason}</li>)}</ul>
        </div>
      ) : null}
    </section>
  );
}
