/**
 * «Ventas» — Finanzas › Ventas: one card per won sale, once, with its 7-step pipeline, the single next thing it needs and the amount.
 * «En curso» (default) / «Terminadas» (fully collected). The documents, their buttons and the money live in the sale's detail (FinanzasVentaPage).
 */
import { useState } from "react";
import { crmHash, type CrmSection } from "../crmRoute";
import { Badge, ResourceGate, Skeleton } from "../ui";
import { useResource } from "../useResource";
import { fetchFinanceOcs, type OcCase } from "./financeApi";
import { FinanzasHeader } from "./FinanzasTabs";
import { clp, shortDate } from "./hoyFormat";
import { PipelineStrip } from "./VentaPipeline";
import { wonAmountLine } from "./WonAmount";
import { filterSales, saleName, type VentasFilter } from "./ventasView";

type Navigate = (section: CrmSection, id?: string | null) => void;

function SaleCard({ c, navigate }: { c: OcCase; navigate: Navigate }) {
  const href = crmHash("fin-venta", c.opportunity_id);
  const f = c.falta;
  return (
    <li>
      <a href={href} data-testid="sale-card"
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("fin-venta", c.opportunity_id); }}
        className="block rounded-lg border border-line bg-canvas-raised px-4 py-4 text-ink no-underline transition-[border-color,box-shadow] hover:border-brand-600 hover:shadow-(--tile-shadow-hover) focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 sm:px-[18px]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold leading-snug">{saleName(c)}</h3>
            <p className="mt-0.5 text-[12.5px] text-ink-muted">{[c.org_name ? c.title : null, c.closed_on ? `ganada ${shortDate(c.closed_on)}` : null].filter(Boolean).join(" · ")}</p>
            {c.terminada ? <p className="mt-1.5"><Badge tone="good">Terminada</Badge></p> : null}
          </div>
          <div className="flex-none text-right">
            <b className="block text-base tabular-nums tracking-tight">{c.total_con_iva === null ? "-" : clp(c.total_con_iva)}</b>
            <span className="text-[11.5px] text-ink-faint">con IVA</span>
            {c.sin_monto && <span className="mt-0.5 block text-[11.5px] font-semibold text-warn" data-testid="sin-monto-card">Sin monto: anota el monto según la OC</span>}
            {c.won_amount?.oc_net != null && c.won_amount.oc_net !== c.won_amount.quoted_net && <span className="mt-0.5 block text-[11.5px] text-ink-muted" data-testid="won-amount-card">{wonAmountLine(c.won_amount)}</span>}
          </div>
        </div>
        <PipelineStrip steps={c.steps} />
        <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-line pt-3 text-[13px]">
          {f ? (
            <p><span aria-hidden="true" className="mr-1.5 inline-block w-3 text-center font-bold text-warn">!</span><b className="font-semibold">Falta:</b> {f.text}</p>
          ) : c.terminada ? (
            <p className="text-ink-muted"><b className="font-semibold text-ink">Cobrada completa.</b> {c.ganancia_real === null ? "Sin costo registrado: no se calcula la ganancia." : `Ganancia ${c.cost_kind === "estimado" ? "estimada" : "real"} ${clp(c.ganancia_real)}.`}</p>
          ) : <p className="text-ink-muted">Nada pendiente.</p>}
          <span className="ml-auto text-[12.5px] font-semibold text-accent">Abrir detalle →</span>
        </div>
      </a>
    </li>
  );
}

function Toggle({ value, onChange, counts }: { value: VentasFilter; onChange: (v: VentasFilter) => void; counts: Record<VentasFilter, number> }) {
  const opts: Array<[VentasFilter, string]> = [["curso", "En curso"], ["terminadas", "Terminadas"]];
  return (
    <div role="group" aria-label="Filtrar ventas" className="inline-flex rounded-lg border border-line bg-canvas-sunken p-0.5">
      {opts.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`h-10 rounded-md px-4 text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 ${value === v ? "bg-canvas-raised text-ink shadow-[0_1px_2px_rgb(28_25_23/0.12)]" : "text-ink-muted hover:text-ink"}`}>
          {label} <span className="ml-1 tabular-nums text-ink-faint">{counts[v]}</span>
        </button>
      ))}
    </div>
  );
}

export function FinanzasOcsPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceOcs);
  const [filter, setFilter] = useState<VentasFilter>("curso");
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <FinanzasHeader active="fin-ventas" navigate={navigate} />
      <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={3} cards />} errorTitle="No se pudieron cargar las ventas">
        {(data) => {
          const shown = filterSales(data.items, filter);
          const counts = { curso: filterSales(data.items, "curso").length, terminadas: filterSales(data.items, "terminadas").length };
          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold tracking-tight">Ventas</h2>
                  <p className="text-[13px] text-ink-muted">Cada venta aparece una sola vez, con su camino de la OC hasta el reparto.</p>
                </div>
                <Toggle value={filter} onChange={setFilter} counts={counts} />
              </div>
              {data.items.length === 0 ? <p className="rounded-lg border border-line bg-canvas-raised px-4 py-6 text-center text-[13px] text-ink-muted">No hay ventas ganadas.</p>
                : shown.length === 0 ? <p className="rounded-lg border border-line bg-canvas-raised px-4 py-6 text-center text-[13px] text-ink-muted">{filter === "curso" ? "No hay ventas en curso." : "Todavía no hay ventas terminadas."}</p>
                : <ul className="grid gap-3">{shown.map((c) => <SaleCard key={c.opportunity_id} c={c} navigate={navigate} />)}</ul>}
            </>
          );
        }}
      </ResourceGate>
    </div>
  );
}
