/** «Revisión del contador» under Impuestos, in a closed fold like «Meta del mes y cobro»: it reads only once opened. Its buttons land on the new tabs. */
import { useState } from "react";
import type { CrmSection } from "../../../crmRoute";
import { crmHash } from "../../../crmRoute";
import { RevisionContador } from "../../nueva/RevisionContador";

/** The old section each finding points to → the tab of the new Finanzas that replaces it. */
export const SECCION_NUEVA: Partial<Record<CrmSection, CrmSection>> = { "fin-casos": "fn-ventas", "fin-iva": "fn-impuestos", "fin-calendario": "fn-movimientos" };

export function RevisionPlegable() {
  const [opened, setOpened] = useState(false);
  const navigate = (s: CrmSection, id?: string | null) => { window.location.hash = crmHash(SECCION_NUEVA[s] ?? s, id); window.scrollTo?.({ top: 0 }); };
  return (
    <details className="rounded-lg border border-line bg-canvas-raised" onToggle={(e) => { if (e.currentTarget.open) setOpened(true); }}>
      <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-ink">Revisión del contador</summary>
      {opened ? <RevisionContador navigate={navigate} /> : null}
    </details>
  );
}
