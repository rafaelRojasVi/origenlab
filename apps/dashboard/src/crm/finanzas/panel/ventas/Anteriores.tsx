/**
 * «Antes del 1 de diciembre»: the sales won and settled before the partners' accounts began. They are out of every figure, but a person can open
 * one and mark it «repartida» (the profit was already shared out). Folded, so the page stays short; closed content leaves the Tab order.
 */
import { Plegable } from "../kit/Plegable";
import { VentasTable, type Tier } from "./VentasTable";
import type { VentaVM } from "./ventasView";

export function Anteriores({ ms, total, nota, tier, hoy, onOpen }: { ms: VentaVM[]; total: number; nota: string | null; tier: Tier; hoy: string; onOpen: (m: VentaVM) => void }) {
  if (!total) return null;
  const porRepartir = ms.filter((m) => m.v.estado_reparto === "por_repartir").length;
  return (
    <section className="mt-6" aria-label="Ventas de antes del 1 de diciembre">
      <Plegable titulo={<span className="text-[15px] font-bold text-ink">Antes del 1 de diciembre <span className="text-xs font-normal text-ink-muted">· {total} {total === 1 ? "venta" : "ventas"}{porRepartir ? `, ${porRepartir} por repartir` : ""}</span></span>}>
        {nota ? <p className="mb-2 max-w-[80ch] text-xs text-ink-muted">{nota}</p> : null}
        <VentasTable ms={ms} etiqueta="Antes del 1 de diciembre" tier={tier} hoy={hoy} onOpen={onOpen} />
      </Plegable>
    </section>
  );
}
