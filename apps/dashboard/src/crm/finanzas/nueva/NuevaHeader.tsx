/**
 * The head of the new Finanzas: title, the six tabs (Mi plata · Gastos · Ventas · Facturas · Impuestos · Calendario),
 * «Registro» and «Descargar Excel». «Vista anterior» leads to the old Hoy and its pages; «Registro» shows only when its panel exists.
 */
import type { ReactNode } from "react";
import { operatorApiUrl } from "../../../api/operatorClient";
import { crmHash, type CrmSection } from "../../crmRoute";
import { buttonClass } from "../../ui";

type Navigate = (section: CrmSection, id?: string | null) => void;
export type NuevaTab = "plata" | "gastos" | "ventas" | "facturas" | "impuestos" | "calendario";

interface TabDef { id: NuevaTab; label: string; section: CrmSection }
const TABS: TabDef[] = [
  { id: "plata", label: "Mi plata", section: "fin-plata" },
  { id: "gastos", label: "Gastos", section: "fin-gastos" },
  { id: "ventas", label: "Ventas", section: "fin-casos" },
  { id: "facturas", label: "Facturas", section: "fin-facturas" },
  { id: "impuestos", label: "Impuestos", section: "fin-iva" },
  { id: "calendario", label: "Calendario", section: "fin-calendario" },
];

export function NuevaHeader({ active, navigate, actions, onRegistro }: { active: NuevaTab; navigate: Navigate; actions?: ReactNode; onRegistro?: () => void }) {
  return (
    <header className="sticky top-0 z-20 -mx-4 border-b border-line bg-canvas px-4 pt-1 sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-[20px] font-bold tracking-tight text-ink">Finanzas</h1>
        <nav aria-label="Pestañas de Finanzas" className="hidden min-w-0 flex-1 gap-1 overflow-x-auto sm:flex">
          {TABS.map((t) => (
            <a key={t.id} href={crmHash(t.section)}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(t.section); }}
              aria-current={active === t.id ? "page" : undefined}
              className={`-mb-px inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[14px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 ${active === t.id ? "border-accent text-accent-strong" : "border-transparent text-ink-muted hover:text-ink"}`}>
              {t.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2 py-1">
          <a className="px-1 text-[12px] text-ink-faint underline-offset-2 hover:text-ink hover:underline" href={crmHash("fin-hoy")} onClick={(e) => { e.preventDefault(); navigate("fin-hoy"); }}>Vista anterior</a>
          {onRegistro ? <button type="button" className={buttonClass("secondary")} onClick={onRegistro}>Registro</button> : null}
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

/** The root of every new Finanzas page: on a phone every button, select and box is at least 44 px tall (the shell's own header is not ours). */
export const FIN_ROOT = "pb-10 max-sm:[&_button]:min-h-11 max-sm:[&_select]:min-h-11 max-sm:[&_input:not([type=checkbox]):not([type=file])]:min-h-11 max-sm:[&_a]:inline-flex max-sm:[&_a]:min-h-11 max-sm:[&_a]:items-center";
