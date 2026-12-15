/**
 * The head of the new Finanzas: title,
 * «Registro» and «Descargar Excel». «Registro» shows only when its panel exists.
 */
import type { ReactNode } from "react";
import { operatorApiUrl } from "../../../api/operatorClient";
import type { CrmSection } from "../../crmRoute";
import { buttonClass } from "../../ui";
import { useWarmOtherTabs } from "./warm";

type Navigate = (section: CrmSection, id?: string | null) => void;
export type NuevaTab = "plata" | "gastos" | "ventas" | "facturas" | "impuestos" | "calendario";

export function NuevaHeader({ active, actions, onRegistro }: { active: NuevaTab; navigate: Navigate; actions?: ReactNode; onRegistro?: () => void }) {
  useWarmOtherTabs(active);
  return (
    <header className="sticky top-0 z-20 -mx-4 border-b border-line bg-canvas px-4 pt-1 sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-[20px] font-bold tracking-tight text-ink">Finanzas</h1>
        {/* the six tabs are the shell's own area tabs (nav.ts): repeating them here showed them twice */}
        <span className="flex-1" />
        <div className="flex items-center gap-2 py-1">
          {onRegistro ? <button type="button" className={buttonClass("secondary")} onClick={onRegistro}>Registro</button> : null}
          <a className={`${buttonClass("primary")} max-sm:min-h-11`} href={operatorApiUrl("/v2/workspace/finance/export.xlsx")} download>Descargar Excel</a>
          {actions}
        </div>
      </div>
    </header>
  );
}

/** The root of every new Finanzas page: on a phone every button, select and box is at least 44 px tall (the shell's own header is not ours). */
export const FIN_ROOT = "pb-10 max-sm:[&_button]:min-h-11 max-sm:[&_select]:min-h-11 max-sm:[&_input:not([type=checkbox]):not([type=file])]:min-h-11";
