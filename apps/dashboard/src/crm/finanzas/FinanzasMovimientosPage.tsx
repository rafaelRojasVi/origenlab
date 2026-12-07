/**
 * «Movimientos» — Finanzas › Movimientos. Until its own redesign it holds the calendar, «Cobrar» (the facturas
 * of the SII and their payments) and «Pagar» (supplier orders and operating expenses) as three sub-views
 * (`#/finanzas/movimientos[/cobrar|/pagar]`), so nothing the old tabs did is out of reach.
 */
import { useId } from "react";
import { crmHash, type CrmSection, type MovimientosPane } from "../crmRoute";
import { useResource } from "../useResource";
import { fetchFinanceResumen } from "./financeApi";
import { FinanzasCalendarioPage } from "./FinanzasCalendarioPage";
import { FinanzasCobrarPage } from "./FinanzasCobrarPage";
import { FinanzasPagarPage } from "./FinanzasPagarPage";
import { FinanzasHeader } from "./FinanzasTabs";
import { IndicadoresSection } from "./FinanzasIndicadores";

type Navigate = (section: CrmSection, id?: string | null) => void;

const PANES: Array<{ id: MovimientosPane; label: string }> = [
  { id: "calendario", label: "Calendario" },
  { id: "cobrar", label: "Cobrar" },
  { id: "pagar", label: "Pagar" },
];

function Indicadores() {
  const [state] = useResource(fetchFinanceResumen);
  return state.kind === "ready" ? <IndicadoresSection data={state.data.indicadores} /> : null;
}

export function FinanzasMovimientosPage({ navigate, pane }: { navigate: Navigate; pane: MovimientosPane }) {
  const panelId = useId();
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <FinanzasHeader active="fin-movimientos" navigate={navigate} />
      <nav className="inline-flex gap-0.5 self-start rounded-lg bg-sunken p-0.5" aria-label="Vista de Movimientos">
        {PANES.map((p) => (
          <a
            key={p.id}
            href={crmHash("fin-movimientos", p.id === "calendario" ? null : p.id)}
            onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("fin-movimientos", p.id === "calendario" ? null : p.id); }}
            aria-current={pane === p.id ? "page" : undefined}
            aria-controls={panelId}
            className={[
              "inline-flex min-h-9 items-center rounded-md px-3.5 text-[13px] font-semibold transition-colors",
              pane === p.id ? "bg-raised text-ink shadow-sm" : "text-ink-muted hover:text-ink",
            ].join(" ")}
          >
            {p.label}
          </a>
        ))}
      </nav>
      <div id={panelId} className="flex flex-col gap-3.5">
        {pane === "calendario" ? <FinanzasCalendarioPage navigate={navigate} /> : null}
        {pane === "cobrar" ? <><Indicadores /><FinanzasCobrarPage navigate={navigate} /></> : null}
        {pane === "pagar" ? <FinanzasPagarPage navigate={navigate} /> : null}
      </div>
    </div>
  );
}
