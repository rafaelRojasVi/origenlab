/**
 * IVA débito vs crédito per month: two series, ONE axis (pesos), grouped bars. Colours are the dashboard's
 * `--chart-cat-3` (débito) and `--chart-cat-4` (crédito), validated per theme with the dataviz script
 * (light: worst pair ΔE 28 normal / 20 CVD, the pink is under 3:1 on white so the bars carry direct labels and
 * the table view; dark: ΔE 20 / 16, all ≥ 3:1). The open month is hollow and dashed («≈»).
 * A legend names both series; «Tabla» shows the same numbers; each month is a focusable bar group with a tooltip.
 */
import { useState } from "react";
import { Panel, Segmented } from "../../../ui";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Fuente } from "../kit/Fuente";
import { Monto, moneyText } from "../kit/Monto";
import { mesLabel } from "../papeles/papelesView";
import type { PanelSnapshot } from "../snapshot/types";
import { serieIva, type PuntoIva } from "./ivaSeries";

const W = 640, X0 = 56, X1 = 636, Y0 = 200, ALTO = 180, BW = 22;
const DEB = "var(--chart-cat-3)", CRE = "var(--chart-cat-4)";
const M = (v: number) => `$ ${(v / 1e6).toFixed(1).replace(".", ",")} M`;

function Barra({ x, ancho, v, y, color, hueco, i }: { x: number; ancho: number; v: number; y: (v: number) => number; color: string; hueco: boolean; i: number }) {
  const h = Y0 - y(v);
  if (h <= 0.5) return null;
  const r = Math.min(4, ancho / 2, h);
  const d = `M${x} ${Y0}v${-(h - r)}a${r} ${r} 0 0 1 ${r} ${-r}h${ancho - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - r}z`;
  return <path d={d} className="chart-bar-y" style={{ animationDelay: `${i * 40}ms`, fill: hueco ? "var(--color-canvas-raised)" : color, stroke: color, strokeWidth: hueco ? 2 : 0, strokeDasharray: hueco ? "4 3" : undefined }} />;
}

function Grafico({ serie }: { serie: PuntoIva[] }) {
  const [sel, setSel] = useState<number | null>(null);
  const max = Math.max(1e6, ...serie.flatMap((p) => [p.debito ?? 0, p.credito ?? 0]));
  const techo = Math.ceil(max / 5e5) * 5e5, y = (v: number) => Y0 - (v / techo) * ALTO, gw = (X1 - X0) / serie.length;
  const ticks = Array.from({ length: Math.floor(techo / 1e6) + 1 }, (_, k) => k * 1e6);
  const maxD = serie.reduce((a, p) => ((p.debito ?? 0) > (a.debito ?? 0) ? p : a), serie[0]), maxC = serie.reduce((a, p) => ((p.credito ?? 0) > (a.credito ?? 0) ? p : a), serie[0]);
  const p = sel !== null ? serie[sel] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} 226`} role="img" aria-label="IVA débito y crédito por mes, en pesos. Los datos están también en la vista de tabla." className="w-full">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={X0} x2={X1} y1={y(t)} y2={y(t)} stroke="var(--color-line)" />
            <text x={48} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--color-ink-faint)">{t === 0 ? "$ 0" : M(t)}</text>
          </g>
        ))}
        {serie.map((pt, k) => {
          const cx = X0 + gw * k + gw / 2;
          return (
            <g key={pt.periodo}>
              {pt.debito !== null ? <Barra x={cx - BW - 1} ancho={BW} v={pt.debito} y={y} color={DEB} hueco={pt.estimado} i={k} /> : null}
              {pt.credito !== null ? <Barra x={cx + 1} ancho={BW} v={pt.credito} y={y} color={CRE} hueco={pt.estimado} i={k} /> : null}
              <text x={cx} y={218} textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">{mesLabel(pt.periodo)?.slice(0, 3)}{pt.estimado ? " ≈" : ""}</text>
              <rect x={X0 + gw * k} y={10} width={gw} height={195} fill="transparent" tabIndex={0} role="img" aria-label={`${mesLabel(pt.periodo)}: débito ${moneyText(pt.debito, { estimado: pt.estimado })}, crédito ${moneyText(pt.credito, { estimado: pt.estimado })}`}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
                onPointerEnter={() => setSel(k)} onFocus={() => setSel(k)} onPointerLeave={() => setSel(null)} onBlur={() => setSel(null)} />
            </g>
          );
        })}
        {maxD.debito ? <text x={X0 + gw * serie.indexOf(maxD) + gw / 2 - BW / 2 - 1} y={y(maxD.debito) - 6} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--color-ink)">{maxD.estimado ? "≈ " : ""}{M(maxD.debito)}</text> : null}
        {maxC.credito && maxC !== maxD ? <text x={X0 + gw * serie.indexOf(maxC) + gw / 2 + BW / 2 + 1} y={y(maxC.credito) - 6} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--color-ink)">{maxC.estimado ? "≈ " : ""}{M(maxC.credito)}</text> : null}
      </svg>
      {p ? (
        <div role="status" className="pointer-events-none absolute top-2 rounded-md border border-line bg-canvas-raised px-2.5 py-1.5 text-[12px] shadow-lg" style={{ left: `${((X0 + gw * (sel ?? 0) + gw / 2) / W) * 100}%`, transform: "translateX(-50%)" }}>
          <b className="text-ink">{mesLabel(p.periodo)}{p.estimado ? " ≈" : ""}</b><br />Débito <b className="tabular-nums"><Monto clp={p.debito} estimado={p.estimado} /></b><br />Crédito <b className="tabular-nums"><Monto clp={p.credito} estimado={p.estimado} /></b>
        </div>
      ) : null}
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-muted">
        <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: DEB }} />IVA débito: de las ventas</li>
        <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: CRE }} />IVA crédito: de las compras e importación</li>
        <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-3.5 rounded-sm border-2 border-dashed border-ink-muted" />≈ mes abierto, estimado</li>
      </ul>
    </div>
  );
}

export function IvaChart({ S }: { S: PanelSnapshot }) {
  const [vista, setVista] = useState<"grafico" | "tabla">("grafico"), serie = serieIva(S);
  const cols: Col<PuntoIva>[] = [
    { key: "mes", label: "Mes", cell: (x) => <>{mesLabel(x.periodo)}{x.estimado ? " ≈ estimado" : ""}</> },
    { key: "deb", label: "IVA débito (ventas)", align: "right", cell: (x) => (x.debito === null ? "sin dato" : <Monto clp={x.debito} estimado={x.estimado} />) },
    { key: "cre", label: "IVA crédito (compras)", align: "right", cell: (x) => (x.credito === null ? "sin dato" : <Monto clp={x.credito} estimado={x.estimado} />) },
  ];
  return (
    <Panel title="IVA de ventas y de compras, mes a mes" aside={<Segmented label="Vista del IVA" value={vista} onChange={setVista} options={[{ value: "grafico", label: "Gráfico" }, { value: "tabla", label: "Tabla" }]} />} bodyClassName="space-y-2 p-3">
      {serie.length === 0 ? <p className="text-[13px] text-ink-muted">Todavía no hay meses declarados.</p>
        : vista === "grafico" ? <Grafico serie={serie} /> : <FinTable label="IVA débito y crédito por mes, en pesos" cols={cols} rows={serie} rowKey={(x) => x.periodo} maxHeight="none" empty="Sin datos" />}
      <Fuente>declaraciones de IVA (F29) registradas en el panel y el cálculo del F29 del mes abierto (≈ estimado). Montos de IVA en pesos.</Fuente>
    </Panel>
  );
}
