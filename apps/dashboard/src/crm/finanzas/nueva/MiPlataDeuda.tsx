/** «Le debes a Sebastián»: one headline backed by papers, beside the figure if every purchase without data were his; the capital as a bar whose parts open their rows. */
import type { CrmSection } from "../../crmRoute";
import { Badge } from "../../ui";
import { deudaOf, negativeText, plainWarning, stepNotes, stepsOf } from "./deudaCalc";
import type { Chip } from "./gastosCalc";
import type { MiPlata } from "./plataApi";
import { clp } from "./plataCalc";

const gastos = (chip: Chip) => { window.location.hash = `#/finanzas/gastos?ver=${chip}`; };
const BAR: Record<string, string> = { probado: "bg-brand-600", tatiana: "bg-ink-muted", sin_respaldo: "bg-warn", estimado: "border-2 border-dashed border-warn bg-transparent" };
const link = "font-medium text-accent underline underline-offset-2";

export function MiPlataDeuda({ data, navigate }: { data: MiPlata; navigate: (s: CrmSection, id?: string | null) => void }) {
  const f = data.falta_entregar;
  const d = deudaOf(f);
  const headline = d.probado ?? d.fallback;
  const total = d.parts.reduce((a, p) => a + p.amount, 0);
  const notes = stepNotes(f);
  const sv = stepsOf(f);
  const stepLink = (key: string) => key === "capital" ? <button type="button" className={link} onClick={() => gastos("paga_sebastian")}>ver compras</button>
    : key === "ganancia" ? <button type="button" className={link} onClick={() => navigate("fin-casos")}>ver ventas</button>
    : key === "gastos" ? <button type="button" className={link} onClick={() => gastos("empresa")}>ver gastos</button> : null;
  return (
    <section aria-label="Cuánto le debes a Sebastián" className="rounded-lg border border-brand-600/30 bg-brand-50 px-5 py-4">
      <div className="flex flex-wrap items-start gap-x-10 gap-y-3">
        <div>
          <p className="text-[12px] text-ink-muted">{d.probado !== null ? "Le debes a Sebastián, con respaldo" : "Le debes a Sebastián, estimado"}</p>
          <p className={`text-[30px] font-bold leading-tight tabular-nums ${headline < 0 ? "text-bad" : "text-accent-strong"}`}>{clp(headline)}</p>
          <p className="max-w-xs text-[12px] text-ink-muted">{d.probado !== null ? "Solo cuenta las compras que se probó que pagó él. Después de gastos de la empresa y PPM." : "Supone que Sebastián pagó todas las compras sin «pagó con». Después de gastos de la empresa y PPM."}</p>
          {headline < 0 ? <p className="mt-1 max-w-xs text-[12px] text-bad">{negativeText(f)} <button type="button" className={link} onClick={() => gastos("paga_falta")}>Asignar las compras sin dato</button></p> : null}
        </div>
        {d.siTodoFueraSuyo !== null ? (
          <div>
            <p className="text-[12px] text-ink-muted">Si todas las compras sin dato fueran suyas</p>
            <p className="text-[22px] font-bold leading-tight tabular-nums text-ink">{clp(d.siTodoFueraSuyo)}</p>
            <p className="max-w-xs text-[12px] text-ink-muted">Lo más que podrías deberle. Baja cuando asignas esas compras a quien las pagó.</p>
          </div>
        ) : null}
      </div>
      {d.hasParts ? (
        <div className="mt-4">
          <p className="text-[12px] font-semibold text-ink">De dónde sale su capital <span className="font-normal text-ink-muted">(compras, con IVA) · toca una parte para ver sus filas y papeles</span></p>
          <div className="mt-1.5 flex h-7 w-full overflow-hidden rounded-md border border-line bg-canvas-raised" role="img" aria-label={d.parts.map((p) => `${p.label}: ${clp(p.amount)}`).join("; ")}>
            {d.parts.filter((p) => p.amount > 0).map((p) => (
              <button key={p.key} type="button" title={`${p.label}: ${clp(p.amount)}`} onClick={() => gastos(p.chip)} style={{ width: `${(p.amount / (total || 1)) * 100}%` }} className={`min-w-[4px] ${BAR[p.key]} transition-opacity hover:opacity-80`} />
            ))}
          </div>
          <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-2">
            {d.parts.map((p) => (
              <li key={p.key} className="flex items-start gap-2">
                <span aria-hidden="true" className={`mt-1 h-3 w-3 shrink-0 rounded-sm ${BAR[p.key]}`} />
                <span className="min-w-0"><button type="button" onClick={() => gastos(p.chip)} className={link}>{p.label}</button> <b className="tabular-nums text-ink">{clp(p.amount)}</b><span className="block text-ink-muted">{p.hint}</span></span>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="mt-3 text-[12px] text-ink-muted"><Badge tone="warn">falta separar el capital</Badge> Cuando el sistema separe lo que probó Sebastián de lo que no, aparecerá aquí con sus filas.</p>}
      <details className="mt-3 text-[12px]" open>
        <summary className="cursor-pointer text-ink-muted underline underline-offset-2">Cómo se calcula{sv.proven ? " (con lo probado)" : ""}</summary>
        <ul className="mt-2 max-w-xl divide-y divide-line tabular-nums">
          {sv.main.map((s) => (
            <li key={s.key} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1"><span className="text-ink-muted">{s.label} {stepLink(s.key)}</span><span className="text-ink">{clp(s.amount_clp)}</span></li>
          ))}
        </ul>
        {sv.ceiling ? (
          <details className="mt-2 max-w-xl rounded-md border border-warn/30 bg-warn-bg/30 px-3 py-2">
            <summary className="cursor-pointer text-warn">Si todo lo sin dato fuera suyo</summary>
            <ul className="mt-1 divide-y divide-line tabular-nums">{sv.ceiling.map((s) => <li key={s.key} className="flex flex-wrap justify-between gap-x-3 py-1"><span className="text-ink-muted">{s.label}</span><span className="text-ink">{clp(s.amount_clp)}</span></li>)}</ul>
          </details>
        ) : null}
        {notes.map((n) => <p key={n} className="mt-1.5 max-w-xl text-ink-muted">{n}</p>)}
        <p className="mt-1.5 max-w-xl text-ink-faint">Montos en pesos. El capital y los gastos son con IVA (lo que salió de la cuenta); la ganancia es neta de IVA.</p>
      </details>
      {f.warnings.length ? (
        <ul className="mt-2 space-y-0.5 text-[12px] text-warn">{f.warnings.map((w) => <li key={w}>{plainWarning(w)}{/sin «pagó con»/i.test(w) ? <> <button type="button" className={link} onClick={() => gastos("paga_falta")}>Asignarlos</button></> : null}</li>)}</ul>
      ) : null}
    </section>
  );
}
