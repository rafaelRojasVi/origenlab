/** The month's goal as one bar: facturado (solid) + ganado sin facturar (hatched) against the goal marker. Inline SVG. */
import { millions } from "./hoyFormat";
import { niceTicks, tickLabel } from "./hoyChart";
import { useWidth } from "./useWidth";

const INK = "var(--color-ink)";
const BRAND = "var(--color-brand-600)";

export function GoalBar({ ganado, facturado, meta, label }: { ganado: number; facturado: number; meta: number; label: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const { ticks, hi } = niceTicks(0, Math.max(ganado, meta) * 1.05);
  const H = 84;
  const pad = { l: 6, r: 12 };
  const x = (v: number) => pad.l + (v / hi) * (W - pad.l - pad.r);
  const over = ganado > meta;
  return (
    <div ref={ref} className="px-2.5">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} className="block h-auto overflow-visible">
        <defs>
          <pattern id="hoy-goal-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--color-canvas-raised)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke={BRAND} strokeWidth="2" />
          </pattern>
        </defs>
        {over ? (
          <>
            <path d={`M${x(meta)} 22V28M${x(meta)} 22H${x(ganado)}V28`} fill="none" stroke={INK} strokeWidth="1.5" />
            <text x={(x(meta) + x(ganado)) / 2} y="14" textAnchor="middle" fontSize="12" fontWeight="700" fill={INK}>{millions(ganado - meta, true)} sobre la meta</text>
          </>
        ) : null}
        <rect x={x(0)} y="30" width={Math.max(0, x(facturado) - x(0) - (ganado > facturado ? 1 : 0))} height="22" fill={BRAND} />
        {ganado > facturado ? (
          <rect x={x(facturado) + 1} y="30" width={Math.max(0, x(ganado) - x(facturado) - 1)} height="22" fill="url(#hoy-goal-hatch)" stroke={BRAND} strokeWidth="1.5" />
        ) : null}
        <line x1={x(meta)} x2={x(meta)} y1="24" y2="60" stroke={INK} strokeWidth="2.5" />
        <text x={x(meta) - 5} y="68" textAnchor="end" fontSize="11" fontWeight="700" fill={INK}>Meta {tickLabel(meta)}</text>
        {ticks.map((v) => (
          <text key={v} x={x(v)} y={H - 4} fontSize="11" fill="var(--color-ink-muted)" textAnchor={v === 0 ? "start" : v === hi ? "end" : "middle"}>{v === 0 ? "$0" : tickLabel(v)}</text>
        ))}
      </svg>
    </div>
  );
}
