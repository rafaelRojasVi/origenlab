/**
 * A real link (`<a href>`, so middle-click and «copy link» work) that goes through the panel's `ir()`:
 * `<IrLink tab="ventas" id={venta.caso_id}>Ver la venta</IrLink>`. `quiet` gives it the dashboard's text-button look.
 */
import type { ReactNode } from "react";
import { crmHash, type CrmSection } from "../../../crmRoute";
import { buttonClass } from "../../../ui";
import { usePanel } from "../shell/store";
import type { PanelTab } from "../snapshot/types";

const SECTION: Record<PanelTab, CrmSection> = { resumen: "fn-resumen", ventas: "fn-ventas", movimientos: "fn-movimientos", papeles: "fn-papeles", impuestos: "fn-impuestos" };

export function IrLink({ tab, id, children, quiet = false, label }: { tab: PanelTab; id?: string | null; children: ReactNode; quiet?: boolean; label?: string }) {
  const { ir } = usePanel();
  return (
    <a
      href={crmHash(SECTION[tab], id)}
      aria-label={label}
      onClick={(e) => {
        e.preventDefault();
        ir(tab, id);
      }}
      className={quiet ? buttonClass("quiet") : "rounded text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"}
    >
      {children}
    </a>
  );
}
