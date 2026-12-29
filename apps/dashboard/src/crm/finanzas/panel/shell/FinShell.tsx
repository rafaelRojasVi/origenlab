/**
 * The frame every tab of «Finanzas (nuevo)» renders inside: header with the single primary «Registrar»
 * button, the tab's content, and the calendar as a right-hand column (20 rem from `xl`; below it a
 * closed «Lo que viene» fold above the content). Usage in a tab:
 *   `<FinShell active="resumen">{({ S }) => <div>…</div>}</FinShell>`
 * The content is only rendered once the snapshot is loaded; until then the shell shows the dashboard's skeleton, and a
 * failed read shows its own error state with «Reintentar» (`ResourceGate`).
 */
import type { ReactNode } from "react";
import { useMediaQuery } from "../../../motion";
import { PageHeader, Button, ResourceGate, Skeleton, fmtDate } from "../../../ui";
import { FIN_ROOT } from "../../nueva/NuevaHeader";
import { CalendarColumn } from "../calendario/CalendarColumn";
import { Registrar } from "../registrar/Registrar";
import type { PanelTab } from "../snapshot/types";
import { Fuentes } from "./Fuentes";
import { usePanelStore, type Panel } from "./store";

export function FinShell({ active, children }: { active: PanelTab; children: (panel: Panel) => ReactNode }) {
  const store = usePanelStore();
  const wide = useMediaQuery("(min-width: 1280px)");
  const telefono = useMediaQuery("(max-width: 767px)"); // on a phone «Registrar» is the bar at the bottom: one button, not two
  const { S } = store;
  const body = (
    <ResourceGate state={store.carga} reload={store.recargar} skeleton={<Skeleton rows={6} />} errorTitle="No se pudo leer el panel de Finanzas">
      {() => children(store as Panel)}
    </ResourceGate>
  );
  return (
    <div className={`${FIN_ROOT} fin-tap`} data-fin-tab={active}>
      <PageHeader
        title="Finanzas (nuevo)"
        subtitle={S ? `Cuentas desde el ${fmtDate(S.meta.inicio_cuentas)} · ${S.meta.datos_al ? `el dato más antiguo es del ${fmtDate(S.meta.datos_al)}` : `sin lecturas del SII ni del banco todavía`}` : undefined}
        actions={telefono ? undefined : <Button variant="primary" onClick={() => store.registrarAbrir()} disabled={!S}>Registrar</Button>}
      />
      {S ? <Fuentes fuentes={S.meta.fuentes} /> : null}
      <div className="mt-3 grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {S && !wide ? (
            <details className="mb-3 rounded-lg border border-line bg-canvas-raised">
              <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium text-ink">Lo que viene ({S.calendario.eventos.length})</summary>
              <div className="px-3 pb-3"><CalendarColumn S={S} /></div>
            </details>
          ) : null}
          {body}
        </div>
        {S && wide ? (
          <aside aria-label="Lo que viene" className="min-w-0 xl:sticky xl:top-16 xl:z-30 xl:max-h-[calc(100dvh-5rem)] xl:overflow-y-auto">
            <CalendarColumn S={S} />
          </aside>
        ) : null}
      </div>
      {S ? <Registrar /> : null}
    </div>
  );
}
