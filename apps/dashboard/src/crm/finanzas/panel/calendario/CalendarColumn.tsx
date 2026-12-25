/**
 * STUB — owned by the calendar builder. The right-hand «Lo que viene» column shown on every tab;
 * receives the snapshot by prop (it is rendered by `FinShell`, outside any tab). Replace the body, keep the signature.
 */
import { Monto } from "../kit/Monto";
import type { PanelSnapshot } from "../snapshot/types";

export function CalendarColumn({ S }: { S: PanelSnapshot }) {
  const c = S.calendario;
  return (
    <section aria-label="Calendario" className="rounded-lg border border-line bg-canvas-raised p-4">
      <h2 className="text-[13px] font-semibold text-ink">Lo que viene</h2>
      <p className="mt-1 text-xs text-ink-muted">Calendario: en construcción</p>
      <p className="mt-2 text-[13px] text-ink">
        {c.eventos.length} eventos · caja de la empresa <Monto clp={c.caja_empresa.inicial} />
      </p>
    </section>
  );
}
