/** «Revisión del contador»: the fixed controls after each SII read, worst first. The rules live in `finance/contador.py`; this only shows them. */
import { crmHash, type CrmSection } from "../crmRoute";
import type { HoyData, HoyFinding } from "./financeApi";
import { clp, plural, readLabel } from "./hoyFormat";
import { Badge } from "../ui";

type Navigate = (section: CrmSection, id?: string | null) => void;
const SEVERITY = { grave: { tone: "bad", text: "Grave" }, alto: { tone: "warn", text: "Alto" }, medio: { tone: "info", text: "Medio" } } as const;
const TARGET: Record<HoyFinding["route"], { section: CrmSection; button: string }> = {
  ventas: { section: "fin-ventas", button: "Ver ventas" },
  impuestos: { section: "fin-impuestos", button: "Ver impuestos" },
  movimientos: { section: "fin-movimientos", button: "Ver movimientos" },
};

export function ContadorPanel({ data, today, navigate }: { data: HoyData["contador"]; today: string; navigate: Navigate }) {
  const n = data.findings.length;
  return (
    <section className="mt-6 min-w-0 rounded-lg border border-line bg-canvas-raised" aria-labelledby="hoy-contador">
      <div className="px-[18px] pb-2 pt-4">
        <h2 id="hoy-contador" className="text-[17px] font-bold text-ink">Revisión del contador</h2>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">
          {data.checked_at ? `Revisado con la lectura del SII de ${readLabel(data.checked_at, today)}` : "Sin lectura del SII todavía"} · {data.controls} controles · {plural(n, "hallazgo", "hallazgos")}
        </p>
        <p className="mt-1 text-[12.5px] text-ink-muted">Ordenado de más grave a menos grave, y dentro de cada nivel por plata involucrada. Reglas fijas, sin opinión.</p>
      </div>
      {n === 0 ? <p className="border-t border-line px-[18px] py-3.5 text-[13px] font-semibold text-good">Todos los controles pasaron.</p> : (
        <ol>
          {data.findings.map((f) => {
            const sev = SEVERITY[f.severity];
            const t = TARGET[f.route];
            return (
              <li key={f.rule} className="grid gap-2.5 border-t border-line px-[18px] py-3.5 sm:grid-cols-[1fr_auto] sm:gap-5">
                <div className="min-w-0">
                  <div className="mb-1.5"><Badge tone={sev.tone}>{sev.text}</Badge></div>
                  <h3 className="text-sm font-semibold leading-snug text-ink">{f.title}</h3>
                  <p className="mt-0.5 text-[12.5px] text-ink-muted">{f.why}</p>
                  {f.labels.length ? <p className="mt-1 text-xs text-ink-faint">{f.labels.join(" · ")}{f.count > f.labels.length ? ` y ${f.count - f.labels.length} más` : ""}</p> : null}
                </div>
                <div className="flex items-center justify-between gap-3 sm:min-w-[170px] sm:flex-col sm:items-end sm:justify-start sm:gap-2">
                  <span className="text-[17px] font-bold tracking-tight tabular-nums">{f.amount_clp === null ? plural(f.count, "venta", "ventas") : clp(f.amount_clp)}</span>
                  <a href={crmHash(t.section)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(t.section); }}
                    className={`inline-flex h-8 items-center rounded-md px-3 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 ${f.severity === "grave" ? "bg-brand-700 text-white hover:bg-brand-900" : "border border-line-strong bg-canvas-raised text-ink hover:bg-canvas-sunken"}`}>
                    {t.button}
                  </a>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {data.passed.length ? (
        <details className="border-t border-line px-[18px] py-1.5">
          <summary className="flex min-h-10 cursor-pointer items-center gap-2 text-[13px] font-semibold text-good">✓ {plural(data.passed.length, "control sin problemas", "controles sin problemas")}</summary>
          <ul className="pb-2">{data.passed.map((p) => <li key={p} className="relative py-1.5 pl-[22px] text-[12.5px] text-ink-muted"><span aria-hidden="true" className="absolute left-1 font-bold text-good">✓</span>{p}</li>)}</ul>
        </details>
      ) : null}
    </section>
  );
}
