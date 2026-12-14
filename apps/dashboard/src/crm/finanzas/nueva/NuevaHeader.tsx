/**
 * The head of the new Finanzas: title, the six tabs (Mi plata · Gastos · Ventas · Facturas · Impuestos · Calendario),
 * «Registro» and «Descargar Excel». A tab whose new screen is not built yet opens the old page that holds its data,
 * marked «anterior»; «Vista anterior» always leads to the old Hoy.
 */
import type { ReactNode } from "react";
import { operatorApiUrl } from "../../../api/operatorClient";
import { crmHash, type CrmSection } from "../../crmRoute";
import { buttonClass } from "../../ui";

type Navigate = (section: CrmSection, id?: string | null) => void;
export type NuevaTab = "plata" | "gastos" | "ventas" | "facturas" | "impuestos" | "calendario";

interface TabDef { id: NuevaTab; label: string; section: CrmSection; pane?: string; built: boolean }
const TABS: TabDef[] = [
  { id: "plata", label: "Mi plata", section: "fin-plata", built: true },
  { id: "gastos", label: "Gastos", section: "fin-movimientos", pane: "pagar", built: false },
  { id: "ventas", label: "Ventas", section: "fin-ventas", built: false },
  { id: "facturas", label: "Facturas", section: "fin-impuestos", built: false },
  { id: "impuestos", label: "Impuestos", section: "fin-impuestos", built: false },
  { id: "calendario", label: "Calendario", section: "fin-movimientos", built: false },
];

export function NuevaHeader({ active, navigate, actions, onRegistro }: { active: NuevaTab; navigate: Navigate; actions?: ReactNode; onRegistro?: () => void }) {
  return (
    <header className="sticky top-0 z-20 -mx-4 border-b border-line bg-canvas px-4 pt-1 sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-[20px] font-bold tracking-tight text-ink">Finanzas</h1>
        <nav aria-label="Pestañas de Finanzas" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <a key={t.id} href={crmHash(t.section, t.pane)}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(t.section, t.pane); }}
              aria-current={active === t.id ? "page" : undefined}
              title={t.built ? undefined : "Esta pestaña todavía abre la pantalla anterior"}
              className={`-mb-px inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[14px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 ${active === t.id ? "border-accent text-accent-strong" : "border-transparent text-ink-muted hover:text-ink"}`}>
              {t.label}
              {t.built ? null : <span className="rounded border border-line px-1 text-[10px] font-medium text-ink-faint">anterior</span>}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2 py-1">
          <a className="px-1 text-[12px] text-ink-faint underline-offset-2 hover:text-ink hover:underline" href={crmHash("fin-hoy")} onClick={(e) => { e.preventDefault(); navigate("fin-hoy"); }}>Vista anterior</a>
          {onRegistro ? <button type="button" className={buttonClass("secondary")} onClick={onRegistro}>Registro</button> : <span className={`${buttonClass("secondary")} opacity-50`} title="El Registro llega en el paso 3" aria-disabled="true">Registro</span>}
          <a className={buttonClass("primary")} href={operatorApiUrl("/v2/workspace/finance/export.xlsx")} download>Descargar Excel</a>
          {actions}
        </div>
      </div>
    </header>
  );
}

/** The quiet link on every old page back to the new Finanzas. */
export function VistaAnteriorNote({ navigate }: { navigate: Navigate }) {
  return (
    <p className="mb-2 text-[12px] text-ink-faint">
      Vista anterior ·{" "}
      <a className="font-medium text-accent underline underline-offset-2" href={crmHash("fin-plata")} onClick={(e) => { e.preventDefault(); navigate("fin-plata"); }}>ir a la nueva Finanzas</a>
    </p>
  );
}
