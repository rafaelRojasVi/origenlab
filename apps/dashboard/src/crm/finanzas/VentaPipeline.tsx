/** The 7-step pipeline of a sale: a strip on the list card (dots with labels from sm up; dots and one summary line on a phone) and the vertical «Camino de la venta». Every state has a glyph and a word. */
import type { StepState, VentaStep } from "./financeApi";
import { SHORT_LABEL, STATE_VIEW, pipelineSummary, stateWord, stepLine } from "./ventasView";

const DOT: Record<StepState, string> = {
  hecho: "border-brand-700 bg-brand-700 text-white",
  parcial: "border-brand-700 bg-brand-100 text-accent-strong",
  siguiente: "border-brand-700 bg-brand-100 text-accent-strong ring-4 ring-brand-100",
  pendiente: "border-line-strong bg-canvas-raised text-ink-faint",
};
/** The line between two dots is teal only when the step before is finished and the next one is not a «sin dato»: no progress is drawn through missing data. */
const link = (before: VentaStep, after: VentaStep): string => (before.state === "hecho" && !after.sin_dato ? "bg-brand-600" : "bg-line-strong");

export function Dot({ state, size = 24 }: { state: StepState; size?: number }) {
  return (
    <span aria-hidden="true" style={{ width: size, height: size }}
      className={`relative z-[1] grid flex-none place-items-center rounded-full border-2 text-[12px] font-extrabold leading-none ${DOT[state]}`}>
      {STATE_VIEW[state].glyph}
    </span>
  );
}

/** The strip of the list card. */
export function PipelineStrip({ steps }: { steps: VentaStep[] }) {
  return (
    <div className="mt-4">
      <ol aria-label="Avance de la venta" className="grid grid-cols-7">
        {steps.map((s, i) => (
          <li key={s.key} title={`${s.label}: ${stateWord(s)}`}
            className={`relative flex min-w-0 flex-col items-center gap-1.5 px-0.5 text-center ${s.state === "pendiente" ? "text-ink-muted" : "text-ink"}`}>
            {i > 0 ? <span aria-hidden="true" className={`absolute left-[-50%] top-[11px] h-0.5 w-full ${link(steps[i - 1], s)}`} /> : null}
            <Dot state={s.state} />
            <span className="hidden text-[12px] font-semibold leading-tight sm:block">{SHORT_LABEL[s.key] ?? s.label}</span>
            <span className="sr-only">{s.label}: {stateWord(s)}</span>
            <span className="hidden min-h-[2.4em] break-words text-[11px] font-normal leading-tight text-ink-faint sm:block">{stepLine(s) || stateWord(s)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2.5 text-[12.5px] text-ink-muted sm:hidden">{pipelineSummary(steps)}</p>
    </div>
  );
}

/** «Camino de la venta»: the seven steps, one under the other, each with its state in words and its date or note. */
export function PipelineVertical({ steps }: { steps: VentaStep[] }) {
  return (
    <ol className="grid" aria-label="Camino de la venta">
      {steps.map((s, i) => (
        <li key={s.key} className="relative grid grid-cols-[28px_1fr] gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 ? <span aria-hidden="true" className={`absolute bottom-0 left-[11px] top-[26px] w-0.5 ${link(s, steps[i + 1])}`} /> : null}
          <Dot state={s.state} />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] font-bold text-ink">
              {s.label}
              <span className={`rounded-full border px-2 text-[11.5px] font-medium leading-[18px] ${s.state === "hecho" ? "border-good/30 bg-good-bg text-good" : s.state === "pendiente" ? "border-line-strong text-ink-muted" : "border-info/30 bg-info-bg text-info"}`}>
                {stateWord(s)}
              </span>
            </p>
            {stepLine(s) && !s.sin_dato ? <p className="text-[12.5px] text-ink-muted">{stepLine(s)}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
