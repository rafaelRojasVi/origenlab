/**
 * «Llamadas» (canvas `Main.dc.html`, owner-approved 2026-12-20): the caller's day. A KPI row
 * (today's calls against the goal of 30, overdue call-backs, callable organisations, those without a
 * phone), the queue in the API's order (overdue → today → never called, labs and fit first) as a
 * side rail, and the selected organisation's card with the outcome panel. «Guardar y siguiente»
 * slides the row out and opens the next one.
 */
import { useMemo, useState } from "react";
import { crmHash } from "../crmRoute";
import { CountUp } from "../marketing/charts";
import { usePresence } from "../motion";
import { useAuthSession } from "../../context/AuthSessionContext";
import { useMayRunCaseCommands } from "../caseCommands";
import { Button, EmptyState, buttonClass, PageHeader, ResourceGate, Skeleton, fmtInt, toast } from "../ui";
import { useResource } from "../useResource";
import { CallCard } from "./CallCard";
import { FIT_LABEL, QUEUE_PAGE, SEGMENTS, fetchCallQueue, fetchFunnel, segmentLabel, type CallQueue, type QueueItem } from "./callsApi";
import { OutcomePanel } from "./OutcomePanel";

export const DAILY_GOAL = 30;

const CHIP = "min-h-11 rounded-full border px-3.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";

export function LlamadasPage({ id = null, now = new Date() }: { id?: string | null; now?: Date }) {
  const [segment, setSegment] = useState<string | null>(null);
  const [queue, reload] = useResource(() => fetchCallQueue(segment), [segment]);
  // «Llamadas hoy» is your own calls today: the funnel of today, the entry whose author is you
  // (a PIN profile writes its own operator id as the note's author).
  const [funnel, reloadFunnel] = useResource(() => fetchFunnel(0), []);
  const { session } = useAuthSession();
  const me = session.kind === "signed_in" ? session.operator.operatorId : null;
  // re-read after each save rather than adding to a snapshot that may already hold the call
  const doneToday = funnel.kind === "ready" ? funnel.data.per_operator.find((o) => o.operator_id === me)?.calls ?? 0 : 0;
  const mayWrite = useMayRunCaseCommands();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Llamadas de hoy"
        subtitle="Laboratorios primero. De martes a jueves, entre 10 y 11 h, contestan más."
        actions={
          <>
            <a href={crmHash("buscar-telefono")} className={`${buttonClass()} min-h-11`}>Buscar teléfono</a>
            <a href={crmHash("embudo")} className={`${buttonClass()} min-h-11`}>Embudo</a>
          </>
        }
      />
      <ResourceGate state={queue} reload={reload} skeleton={<Skeleton rows={8} />} errorTitle="No se pudo leer la cola de llamadas">
        {(data) => (
          <Body
            key={segment ?? "all"}
            data={data}
            segment={segment}
            onSegment={setSegment}
            focusId={id}
            doneToday={doneToday}
            now={now}
            mayWrite={mayWrite}
            onSaved={reloadFunnel}
          />
        )}
      </ResourceGate>
    </div>
  );
}

function Kpi({ testId, label, children, sub }: { testId: string; label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div data-testid={testId} className="crm-rise rounded-lg border border-line bg-canvas-raised px-4 py-3">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tracking-tight text-ink">{children}</dd>
      {sub ? <dd className="mt-1 text-[11px] text-ink-faint">{sub}</dd> : null}
    </div>
  );
}

function Body({ data, segment, onSegment, focusId, doneToday, now, mayWrite, onSaved }: {
  mayWrite: boolean;
  data: CallQueue;
  segment: string | null;
  onSegment: (s: string | null) => void;
  focusId: string | null;
  doneToday: number;
  now: Date;
  onSaved: () => void;
}) {
  const { counts } = data;
  const [more, setMore] = useState<QueueItem[]>([]);
  const [nextOffset, setNextOffset] = useState(QUEUE_PAGE);
  const [hasMore, setHasMore] = useState(data.has_more);
  const [loadingMore, setLoadingMore] = useState(false);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(focusId);

  const items = useMemo(() => {
    const seen = new Set<string>();
    return [...data.items, ...more].filter((i) => !removed.has(i.finding_id) && !seen.has(i.finding_id) && seen.add(i.finding_id));
  }, [data.items, more, removed]);
  const rows = usePresence(items, (i) => i.finding_id);
  const selected = items.find((i) => i.finding_id === selectedId) ?? (focusId && selectedId === focusId ? null : items[0] ?? null);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const page = await fetchCallQueue(segment, nextOffset);
      setMore((m) => [...m, ...page.items]);
      setNextOffset((o) => o + QUEUE_PAGE);
      // an empty page is not the end (blocked rows leave after the LIMIT): the API says when it is
      setHasMore(page.has_more);
    } catch {
      toast("No se pudo leer más de la cola. Intenta de nuevo.", "bad");
    } finally {
      setLoadingMore(false);
    }
  }

  function saved(item: QueueItem, outcome: string) {
    const at = items.findIndex((i) => i.finding_id === item.finding_id);
    const next = items[at + 1] ?? items[at - 1] ?? null;
    setRemoved((r) => new Set(r).add(item.finding_id));
    // advance only if it is still the one on screen: another card may hold a draft by now
    setSelectedId((cur) => (cur === item.finding_id ? next?.finding_id ?? null : cur));
    onSaved();
    toast(outcome === "interesado" ? `${item.name} pasó a Hoy → «Cotizar».` : `Llamada guardada: ${item.name}.`);
  }

  const pct = Math.min(100, (doneToday / DAILY_GOAL) * 100);
  return (
    <div className="space-y-4">
      <dl data-testid="calls-kpis" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi testId="kpi-hoy" label="Llamadas hoy" sub={
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-canvas-sunken" aria-hidden="true">
            <span className="crm-grow-x block h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
          </span>}>
          <CountUp value={doneToday} /> <span className="text-base font-normal text-ink-faint">/ {DAILY_GOAL}</span>
        </Kpi>
        <Kpi testId="kpi-vencidas" label="Vencidas" sub={counts.hoy ? `${fmtInt(counts.hoy)} para hoy` : "volver a llamar atrasado"}>
          <span className={counts.vencidas ? "text-warn" : undefined}><CountUp value={counts.vencidas} /></span>
        </Kpi>
        <Kpi testId="kpi-llamables" label="Laboratorios llamables" sub={`${fmtInt(counts.llamables_alta)} con encaje alta`}>
          <CountUp value={counts.llamables} />
        </Kpi>
        <Kpi testId="kpi-sin-telefono" label="Sin teléfono" sub={
          <a href={crmHash("buscar-telefono")} className="font-medium text-accent hover:underline">Buscar teléfono →</a>}>
          <CountUp value={counts.sin_telefono} />
        </Kpi>
      </dl>

      <div role="group" aria-label="Segmento" className="flex flex-wrap gap-1.5">
        {[[null, "Todos"] as const, ...SEGMENTS].map(([key, label]) => (
          <button key={key ?? "all"} type="button" aria-pressed={segment === key} onClick={() => onSegment(key)}
            className={`${CHIP} ${segment === key ? "border-brand-700 bg-brand-700 text-white" : "border-line-strong bg-canvas-raised text-ink hover:border-brand-600"}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
        <aside className="min-w-0 rounded-lg border border-line bg-canvas-raised xl:sticky xl:top-16 xl:max-h-[calc(100dvh-5rem)] xl:overflow-y-auto">
          {items.length === 0 && rows.length === 0 ? (
            <div className="p-4">
              <EmptyState title={segment ? `Nada por llamar en ${segmentLabel(segment)}` : "Nada por llamar ahora"}>
                Las que esperan teléfono están en «Buscar teléfono».
              </EmptyState>
            </div>
          ) : (
            <ul aria-label="Cola de llamadas" className="divide-y divide-line">
              {rows.map(({ item, key, leaving }, i) => {
                const on = !leaving && selected?.finding_id === key;
                return (
                  <li key={key} className={leaving ? "crm-row-out" : "crm-rise"} style={{ ["--i" as string]: Math.min(i, 12) }}>
                    <button type="button" aria-current={on || undefined} onClick={() => setSelectedId(key)} disabled={leaving}
                      className={`block w-full px-3 py-2.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 ${
                        on ? "bg-brand-50 shadow-[inset_3px_0_0_var(--color-brand-700)]" : "hover:bg-canvas-sunken/60"}`}>
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{item.name}</span>
                        {item.fit ? <span className={`shrink-0 text-[11px] font-medium ${item.fit === "alta" ? "text-good" : "text-ink-faint"}`}>{FIT_LABEL[item.fit].replace("Encaje ", "")}</span> : null}
                      </span>
                      <span className="block truncate text-[11px] text-ink-muted">{segmentLabel(item.segment)}{item.place ? `, ${item.place}` : ""}</span>
                      <span className="block truncate text-[11px] text-ink-faint">{item.reason}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="space-y-2 border-t border-line px-3 py-2.5 text-[11px] text-ink-faint">
            <p>Orden: vencidas, hoy, laboratorios por encaje y señales.</p>
            {hasMore ? <Button className="min-h-11 w-full" busy={loadingMore} busyLabel="Leyendo…" onClick={() => void loadMore()}>Ver más</Button> : null}
          </div>
        </aside>

        <section aria-label="Llamada" className="min-w-0 rounded-lg border border-line bg-canvas-raised p-4 sm:p-5">
          {selected ? (
            <div key={selected.finding_id} className="crm-drawer-in space-y-5">
              <CallCard item={selected} mayCall={mayWrite} />
              {mayWrite ? (
                <OutcomePanel item={selected} now={now} onSaved={(outcome) => saved(selected, outcome)} />
              ) : (
                <p className="text-xs text-ink-muted">Solo ventas o administración registran llamadas.</p>
              )}
            </div>
          ) : focusId ? (
            <EmptyState title="Esa institución no está en la cola ahora">
              Puede no tener teléfono (está en «Buscar teléfono»), tener una llamada agendada para otro día o estar más abajo en la cola.
            </EmptyState>
          ) : (
            <EmptyState title="Elige una institución de la cola" />
          )}
        </section>
      </div>
    </div>
  );
}
