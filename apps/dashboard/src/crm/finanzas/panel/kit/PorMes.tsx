/**
 * Phone only: a list folded by month, like «Movimientos» — the newest month open, older months closed with their count and total.
 * `children(rows, celular)` draws the rows. From 640 px (and where there is no `matchMedia`) it gets every row at once, so the desktop table is unchanged.
 */
import { useId, useState, type ReactNode } from "react";
import { useMediaQuery } from "../../../motion";
import { mesTexto } from "../movimientos/Mes";

type Dibujo<R> = (rows: R[], celular: boolean) => ReactNode;

const POR_TANDA = 6;

/** The first rows of a list and «Ver más»: on a phone a month of cards stays short. */
function Tandas<R>({ filas, children }: { filas: R[]; children: Dibujo<R> }) {
  const [n, setN] = useState(POR_TANDA);
  return (
    <>
      {children(filas.slice(0, n), true)}
      {filas.length > n ? <button type="button" onClick={() => setN((x) => x + POR_TANDA)} className="mt-2 min-h-11 w-full rounded-lg border border-line text-[13px] font-semibold text-accent hover:bg-canvas-sunken">Ver {Math.min(POR_TANDA, filas.length - n)} más (quedan {filas.length - n})</button> : null}
    </>
  );
}

function Pliegue<R>({ mes, filas, abierto, alternar, children, resumen, unidad }: {
  mes: string; filas: R[]; abierto: boolean; alternar: () => void; children: Dibujo<R>; resumen?: (rows: R[]) => ReactNode; unidad: [string, string];
}) {
  const id = useId();
  return (
    <section aria-label={mesTexto(mes)} className="rounded-lg border border-line bg-canvas-raised">
      <h3>
        <button type="button" aria-expanded={abierto} aria-controls={id} onClick={alternar}
          className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-3 py-2 text-left text-[13px] hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
          <span aria-hidden="true" className={`inline-block text-xs text-ink-muted transition-transform ${abierto ? "rotate-90" : ""}`}>▸</span>
          <b className="text-[14px] font-semibold text-ink first-letter:uppercase">{mesTexto(mes)}</b>
          <span className="text-xs text-ink-muted">{filas.length} {filas.length === 1 ? unidad[0] : unidad[1]}{resumen ? <> · {resumen(filas)}</> : null}</span>
        </button>
      </h3>
      <div id={id} hidden={!abierto} className="px-1 pb-2">{abierto ? <Tandas filas={filas}>{children}</Tandas> : null}</div>
    </section>
  );
}

export function PorMes<R>({ filas, fecha, unidad, resumen, children }: {
  filas: R[]; fecha: (r: R) => string | null; unidad: [string, string]; resumen?: (rows: R[]) => ReactNode; children: Dibujo<R>;
}) {
  const celular = useMediaQuery("(max-width: 639px)");
  // The months the user flipped from their default (newest open, the rest closed).
  const [alterno, setAlterno] = useState<ReadonlySet<string>>(new Set());
  if (!celular || filas.length === 0) return <>{children(filas, false)}</>;
  const meses = new Map<string, R[]>();
  for (const r of filas) { const m = (fecha(r) ?? "").slice(0, 7) || "sin-fecha"; meses.set(m, [...(meses.get(m) ?? []), r]); }
  const orden = [...meses.keys()].sort().reverse();
  const toggle = (m: string) => setAlterno((s) => { const n = new Set(s); if (!n.delete(m)) n.add(m); return n; });
  return (
    <div className="space-y-2">
      {orden.map((m, i) => m === "sin-fecha"
        ? <div key={m}><Tandas filas={meses.get(m)!}>{children}</Tandas></div>
        : <Pliegue key={m} mes={m} filas={meses.get(m)!} abierto={(i === 0) !== alterno.has(m)} alternar={() => toggle(m)} resumen={resumen} unidad={unidad}>{children}</Pliegue>)}
    </div>
  );
}
