/**
 * «Embudo» (canvas `Embudo.dc.html`): the 30-day phone trial, real against goal, all of it from the
 * call log and the cases a call opened. One series, one hue (the brand teal); every number is written
 * beside its bar, so the bars never carry a value alone. The goals are the owner's (2026-12-20).
 */
import { crmHash } from "../crmRoute";
import { CountUp } from "../marketing/charts";
import { buttonClass, EmptyState, PageHeader, ResourceGate, Skeleton, fmtInt } from "../ui";
import { useResource } from "../useResource";
import { CALL_REASONS, fetchFunnel, type Funnel } from "./callsApi";

const STAGES: { key: keyof Funnel; id: string; label: string; def: string; goal: number }[] = [
  { key: "calls", id: "calls", label: "Llamadas", def: "cada intento", goal: 600 },
  { key: "reached", id: "reached", label: "Contactos alcanzados", def: "contestó una persona", goal: 150 },
  { key: "conversations", id: "conversations", label: "Conversaciones", def: "habló con quien usa o decide", goal: 50 },
  { key: "interested", id: "interested", label: "Interesados → caso", def: "pasó a Hoy → «Cotizar»", goal: 15 },
  { key: "quotes", id: "quotes", label: "Cotizaciones enviadas", def: "del caso", goal: 10 },
  { key: "won", id: "won", label: "Ganadas", def: "orden de compra", goal: 2 },
];

export function EmbudoPage() {
  const [state, reload] = useResource(() => fetchFunnel(30), []);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Embudo"
        subtitle="Últimos 30 días. Todo sale del registro de llamadas y de los casos que abrieron."
        actions={<a href={crmHash("llamadas")} className={`${buttonClass()} min-h-11`}>← Llamadas</a>}
      />
      <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={6} />} errorTitle="No se pudo leer el embudo">
        {(f) => <Body f={f} />}
      </ResourceGate>
    </div>
  );
}

function Body({ f }: { f: Funnel }) {
  const reasons = Object.entries(f.no_interesa_reasons);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
      <section aria-label="Prueba de 30 días: real contra meta" className="rounded-lg border border-line bg-canvas-raised p-4 sm:p-5">
        <h2 className="text-[13px] font-semibold text-ink">Prueba de 30 días: real contra meta</h2>
        <ol className="mt-4 space-y-4">
          {STAGES.map((s, i) => {
            const value = f[s.key] as number;
            const pct = Math.min(100, (value / s.goal) * 100);
            return (
              <li key={s.id} data-testid={`stage-${s.id}`} className="crm-rise grid gap-1.5 sm:grid-cols-[14rem_minmax(0,1fr)_7rem] sm:items-center" style={{ ["--i" as string]: i }}>
                <div>
                  <p className="text-[13px] font-medium text-ink">{s.label}</p>
                  <p className="text-[11px] text-ink-faint">{s.def}</p>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-canvas-sunken" title={`${fmtInt(value)} de ${fmtInt(s.goal)}`}>
                  <div className="crm-grow-x h-full rounded-full bg-brand-600" style={{ width: `${Math.max(pct, value ? 2 : 0)}%`, ["--i" as string]: i }} />
                </div>
                <p className="text-[13px] tabular-nums text-ink sm:text-right">
                  <span className="font-semibold"><CountUp value={value} /></span>{" "}
                  <span data-testid="goal" className="text-[11px] text-ink-faint">meta {fmtInt(s.goal)}</span>
                </p>
              </li>
            );
          })}
        </ol>
        <p className="mt-4 max-w-[75ch] text-[11px] text-ink-faint">
          Metas de la prueba: 600 llamadas (unas 30 al día), 150 contactos alcanzables, 50 conversaciones reales, 15 interesados,
          10 cotizaciones y 2 ventas. Se cuentan todos los intentos.
        </p>
      </section>

      <aside className="space-y-4">
        <section aria-label="Por persona" className="rounded-lg border border-line bg-canvas-raised p-4">
          <h2 className="text-[13px] font-semibold text-ink">Por persona</h2>
          {f.per_operator.length === 0 ? (
            <p className="mt-2 text-xs text-ink-faint">Aún no hay llamadas registradas.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-xs">
              {f.per_operator.map((o) => (
                <li key={o.operator} className="flex justify-between gap-2">
                  <span className="truncate text-ink">{o.operator}</span>
                  <span className="tabular-nums text-ink-muted">{fmtInt(o.calls)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Motivos de «No interesa»" className="rounded-lg border border-line bg-canvas-raised p-4">
          <h2 className="text-[13px] font-semibold text-ink">Motivos de «No interesa»</h2>
          {reasons.length === 0 ? (
            <EmptyState title="Aparecerán al registrar llamadas">No compra equipos, ya tiene proveedor, sin presupuesto u otro.</EmptyState>
          ) : (
            <ul className="mt-2 space-y-1 text-xs">
              {reasons.map(([k, n]) => (
                <li key={k} className="flex justify-between gap-2">
                  <span className="text-ink">{CALL_REASONS.find(([r]) => r === k)?.[1] ?? "Otro"}</span>
                  <span className="tabular-nums text-ink-muted">{fmtInt(n)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}
