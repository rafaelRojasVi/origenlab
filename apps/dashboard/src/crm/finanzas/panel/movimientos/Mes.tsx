/**
 * One month of «Movimientos» as a fold: «Diciembre 2026 · 42 movimientos · entró $… · salió $…». The newest month starts open, the older ones
 * closed; a search or a filter opens every month that has a match. A long month shows its first rows and «Ver más». Closed rows are not
 * rendered, so they leave the Tab order and the page stays short.
 */
import { useId, useState } from "react";
import { Monto } from "../kit/Monto";
import { TablaMovimientos, type Acciones } from "./TablaMovimientos";
import type { MesDeMovimientos } from "./movimientosModelo";

export const FILAS_POR_TANDA = 20;
export const mesTexto = (m: string) => new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric" }).format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));

export function Mes({ m, sinTope = false, abierto, alternar, acc, abiertas, alternarFila }: {
  /** A search or a filter is on: every match shows, whatever the month's cap. */
  m: MesDeMovimientos; sinTope?: boolean; abierto: boolean; alternar: () => void; acc: Acciones; abiertas: ReadonlySet<string>; alternarFila: (k: string) => void;
}) {
  const id = useId();
  const [tandas, setTandas] = useState(1);
  const filas = sinTope ? m.filas : m.filas.slice(0, tandas * FILAS_POR_TANDA);
  return (
    <section aria-label={mesTexto(m.mes)} className="rounded-lg border border-line bg-canvas-raised">
      <h3>
        <button type="button" aria-expanded={abierto} aria-controls={id} onClick={alternar}
          className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-3 py-2 text-left text-[13px] hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
          <span aria-hidden="true" className={`inline-block text-xs text-ink-muted transition-transform ${abierto ? "rotate-90" : ""}`}>▸</span>
          <b className="text-[14px] font-semibold text-ink first-letter:uppercase">{mesTexto(m.mes)}</b>
          <span className="text-xs text-ink-muted">{m.n} {m.n === 1 ? "movimiento" : "movimientos"} · entró <b className="font-semibold text-ink"><Monto clp={m.entro} /></b> · salió <b className="font-semibold text-ink"><Monto clp={m.salio} /></b>
            {m.fuera ? <> · <Monto clp={m.fuera} /> pagados directo por un socio (no pasaron por la caja)</> : null}</span>
        </button>
      </h3>
      <div id={id} hidden={!abierto} className="px-1 pb-2 sm:px-2">
        {abierto ? (
          <>
            <TablaMovimientos rows={filas} acc={acc} abiertas={abiertas} alternar={alternarFila} />
            {m.filas.length > filas.length ? (
              <p className="mt-2 px-2 text-xs text-ink-muted" role="status">Se ven {filas.length} de {m.filas.length} movimientos de este mes; faltan {m.filas.length - filas.length}.</p>
            ) : null}
            {m.filas.length > filas.length ? (
              <button type="button" onClick={() => setTandas((t) => t + 1)} className="mt-2 min-h-11 w-full rounded-lg border border-line text-[13px] font-semibold text-accent hover:bg-canvas-sunken">
                Ver {Math.min(FILAS_POR_TANDA, m.filas.length - filas.length)} más (quedan {m.filas.length - filas.length})
              </button>
            ) : null}
            <p className="mt-1 px-2 text-xs text-ink-faint">Pesos; con IVA donde lo lleva. «Entró» y «salió» cuentan lo que pasó por la cuenta de la empresa.</p>
          </>
        ) : null}
      </div>
    </section>
  );
}
