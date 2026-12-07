/**
 * The 90-day cash line of «Hoy»: a step line of the cumulative balance, the part below $0 hatched, the 30/60/90
 * marks, the lowest point named, and the confirmed-only balance dotted beside the total so an estimate is never
 * read as a fact. Inline SVG on the app's color tokens (they flip in dark mode). Hover/touch reads one day.
 */
import { useState } from "react";
import { dayLabel, niceTicks, tickLabel, type Pt } from "./hoyChart";
import { millions, shortDate } from "./hoyFormat";
import { useWidth } from "./useWidth";

const INK = "var(--color-ink)";
const MUTED = "var(--color-ink-muted)";
const LINE = "var(--color-line)";
const RAISED = "var(--color-canvas-raised)";

export function CashChart({ series, low, label }: { series: Pt[]; low: { amount_clp: number; on: string; day: number }; label: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = W < 420 ? 190 : 176;
  const m = { l: W < 420 ? 44 : 50, r: 12, t: 22, b: 24 };
  const bal = series.map((p) => p.balance);
  const { ticks, lo, hi } = niceTicks(Math.min(0, ...bal, ...series.map((p) => p.confirmed)), Math.max(0, ...bal));
  const x = (d: number) => m.l + (d / 90) * (W - m.l - m.r);
  const y = (v: number) => m.t + ((hi - v) / (hi - lo)) * (H - m.t - m.b);
  const y0 = y(0);
  const step = (key: "balance" | "confirmed") => {
    let d = `M${x(0)} ${y(series[0][key])}`;
    series.forEach((p, i) => { if (i) d += `H${x(p.day)}V${y(p[key])}`; });
    return d;
  };
  const line = step("balance");
  const area = `${line}V${y0}H${x(0)}Z`;
  const hasEstimates = series.some((p) => p.balance !== p.confirmed);
  const at = (d: number) => series[Math.min(90, Math.max(0, d))];
  const firstNeg = series.find((p) => p.balance < 0)?.day;
  const marks = [30, 60, 90].map((d) => ({ d, p: at(d) }));
  const lowPt = low.amount_clp < 0 ? { x: x(low.day), y: y(low.amount_clp) } : null;
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(90, Math.round(((e.clientX - r.left) / r.width) * 90))));
  };
  const h = hover === null ? null : at(hover);
  return (
    <div ref={ref} className="relative px-2.5 pt-1.5">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} className="block h-auto overflow-visible">
        <defs>
          <pattern id="hoy-neg" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--color-warn-bg)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-warn)" strokeWidth="2" />
          </pattern>
          <clipPath id="hoy-pos"><rect x="0" y="0" width={W} height={y0} /></clipPath>
          <clipPath id="hoy-below"><rect x="0" y={y0} width={W} height={H} /></clipPath>
        </defs>
        {ticks.filter((t) => t !== 0).map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={LINE} />
            <text x={m.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill={MUTED}>{tickLabel(t)}</text>
          </g>
        ))}
        <path d={area} fill="var(--color-brand-600)" fillOpacity=".16" clipPath="url(#hoy-pos)" />
        <path d={area} fill="url(#hoy-neg)" clipPath="url(#hoy-below)" />
        {marks.map(({ d }) => (
          <g key={d}>
            <line x1={x(d)} x2={x(d)} y1={m.t} y2={H - m.b} stroke="var(--color-line-strong)" strokeDasharray="3 4" />
            <text x={x(d)} y={m.t - 7} textAnchor={d === 90 ? "end" : "middle"} fontSize="11" fontWeight="700" fill={INK}>{d} días</text>
            <text x={x(d)} y={H - 8} textAnchor={d === 90 ? "end" : "middle"} fontSize="11" fill={MUTED}>{dayLabel(at(d).date)}</text>
          </g>
        ))}
        <line x1={m.l} x2={W - m.r} y1={y0} y2={y0} stroke={INK} strokeWidth="1.5" />
        <text x={m.l - 6} y={y0 + 4} textAnchor="end" fontSize="11" fontWeight="700" fill={INK}>$0</text>
        {firstNeg !== undefined ? (
          <text x={Math.min(x(firstNeg) + 6, W - 170)} y={y0 - 6} fontSize="11" fontWeight="700" fill="var(--color-warn)" stroke={RAISED} strokeWidth="3" paintOrder="stroke">
            {W < 520 ? "Plata de Sebastián" : "Plata de Sebastián invertida"}
          </text>
        ) : null}
        {hasEstimates ? <path d={step("confirmed")} fill="none" stroke={MUTED} strokeWidth="1.25" strokeDasharray="2 3" /> : null}
        <path d={line} fill="none" stroke="var(--color-accent-strong)" strokeWidth="2" strokeLinejoin="round" />
        {lowPt ? (
          <>
            <text x={Math.min(x(low.day) + 4, W - 120)} y={Math.min(lowPt.y + 19, H - m.b)} fontSize="12" fontWeight="700" fill={INK} stroke={RAISED} strokeWidth="3" paintOrder="stroke">{millions(low.amount_clp)}</text>
            <circle cx={lowPt.x} cy={lowPt.y} r="5" fill="var(--color-warn)" stroke={RAISED} strokeWidth="2" />
          </>
        ) : null}
        {marks.map(({ d, p }) => (p.balance >= 0 ? <circle key={d} cx={x(d)} cy={y(p.balance)} r={d === 90 ? 4 : 5} fill="var(--color-brand-600)" stroke={RAISED} strokeWidth="2" /> : null))}
        {h ? <line x1={x(h.day)} x2={x(h.day)} y1={m.t} y2={H - m.b} stroke={INK} opacity=".35" /> : null}
        <rect x={m.l} y="0" width={W - m.l - m.r} height={H} fill="transparent" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {h ? (
        <div
          className="pointer-events-none absolute top-6 z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs text-canvas-raised"
          style={{ left: Math.min(Math.max(x(h.day) + 10, 70), W - 70) }}
        >
          {shortDate(h.date)} · saldo ≈ {millions(h.balance, true)}{h.balance !== h.confirmed ? ` · confirmado ${millions(h.confirmed, true)}` : ""}
        </div>
      ) : null}
    </div>
  );
}
