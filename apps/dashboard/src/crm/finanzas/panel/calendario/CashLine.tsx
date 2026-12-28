/**
 * The 90-day line of the COMPANY account only (never Sebastián's own money): a step line of the day-end balance,
 * solid while it rests on real dates and amounts, dashed once it leans on an estimate; the zero line, today, the
 * lowest point named. Inline SVG on the dashboard's tokens (they flip in dark mode). Hover or ← → PgUp PgDn Home End
 * read one day (a tooltip for the eye, a live region for a screen reader); a text alternative and a table sit under it.
 * Scale: the whole 90 days, with a very large payment far out clipped at the top and marked (see `lineScale`).
 */
import { useId, useState } from "react";
import { dayLabel } from "../../calendarioWeeks";
import { niceTicks, tickLabel } from "../../hoyChart";
import { useWidth } from "../../useWidth";
import { moneyText } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import type { Calendario } from "../snapshot/types";
import { addDays, diffDays, dow, keyOf, lineScale, type CalModel } from "./calendarioModel";

type Pron = Calendario["pronostico"];

const H = 118, PL = 46, PR = 8, PT = 16, PB = 20;
const INK = "var(--color-ink)", MUTED = "var(--color-ink-muted)", LINE = "var(--color-line)", RAISED = "var(--color-canvas-raised)";
const DOW = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
export const dayName = (iso: string) => `${DOW[dow(iso)]} ${dayLabel(iso)}`;
const money = (v: number, estimado = false) => moneyText(v, { estimado });

export function dayText(m: CalModel, i: number): string {
  const d = addDays(m.today, i), ev = m.byDay.get(d) ?? [];
  return `${dayName(d)}: caja de la empresa ${money(m.bal[i], m.est[i])}${ev.length ? `. ${ev.length} ${ev.length > 1 ? "movimientos" : "movimiento"}` : ""}`;
}

/** The sentence that says where the line bottoms out; also the text alternative. */
export function lowText(m: CalModel): string {
  const low = `${money(m.bal[m.lowI], m.est[m.lowI])}${m.lowI ? ` el ${dayName(addDays(m.today, m.lowI))}` : " hoy"}`;
  return `Lo más bajo de la caja de la empresa en estos ${m.n} días: ${low}${m.negI >= 0 ? `; primer día bajo cero: ${dayName(addDays(m.today, m.negI))}, ${money(m.bal[m.negI], m.est[m.negI])}.` : "; nunca queda bajo cero."}`;
}

/**
 * The verdict under the cash line: two short lines («Caja hoy», then the overdue bills or the lowest point), the rest in `detalle` (folded under it).
 * It never says «✓ no baja de cero» when that rests on something assumed: the lowest point is named, then what the line leaves out
 * (the overdue bills the company still owes) and how many of the entries only have an assumed day. `texto` is all of it in one string.
 */
export function veredictoDe(m: CalModel, pron: Pron): { marca: "✓" | "!" | "✕"; lineas: string[]; detalle: string[]; texto: string } {
  const cuando = (i: number) => (i ? ` el ${dayLabel(addDays(m.today, i))}` : " hoy");
  const vencido = pron?.vencido_a_pagar ?? 0, supuestas = pron?.entradas_con_dia_supuesto_n ?? 0;
  const piso = Math.min(m.open, ...m.bal);
  const lineas = [`Caja hoy: ${money(m.open)}`], detalle: string[] = [];
  if (m.negI >= 0) lineas.push(`Baja de cero el ${dayLabel(addDays(m.today, m.negI))}`);
  else if (vencido > 0) {
    const pagando = piso - vencido;
    lineas.push(`Si se paga lo vencido: ${moneyText(pagando, { estimado: true })}${pagando < 0 ? " (bajo cero)" : ""}`);
    detalle.push(`Con lo ya registrado, el mínimo es ${money(m.bal[m.lowI], m.est[m.lowI])}${cuando(m.lowI)}. Pero la empresa debe ${moneyText(vencido)} ya vencidos (${pron?.vencido_n} giros o cuotas).`);
  } else lineas.push(`Lo más bajo: ${money(m.bal[m.lowI], m.est[m.lowI])}${cuando(m.lowI)}`);
  if (supuestas > 0) detalle.push(`${supuestas} de ${pron?.entradas_n} entradas tienen un día supuesto${pron?.entradas_que_llegan_hoy_o_antes.length ? `, y ${pron.entradas_que_llegan_hoy_o_antes.length === 1 ? "una se supone para hoy" : `${pron.entradas_que_llegan_hoy_o_antes.length} se suponen para hoy o antes`}` : ""}.`);
  return { marca: m.negI >= 0 || (vencido > 0 && piso - vencido < 0) ? "✕" : vencido > 0 || supuestas > 0 ? "!" : "✓", lineas, detalle, texto: [...lineas, ...detalle].join(". ") };
}

export function CashLine({ m, pron }: { m: CalModel; pron?: Pron }) {
  const [ref, W] = useWidth<HTMLDivElement>(288);
  const [hi, setHi] = useState<number | null>(null);
  const uid = useId().replace(/:/g, "");
  const sc = lineScale(m);
  const { ticks, lo, hi: top } = niceTicks(sc.lo, sc.hi);
  const PW = W - PL - PR, PH = H - PT - PB;
  const X = (i: number) => +(PL + (PW * i) / m.n).toFixed(1);
  const Y = (v: number) => +(PT + PH * (1 - (Math.min(v, top) - lo) / (top - lo))).toFixed(1);
  const stepPath = (a: number, b: number, tail: boolean) => {
    let prev = a > 0 ? m.bal[a - 1] : m.open;
    let d = `M${X(a)} ${Y(prev)}`;
    for (let i = a; i <= b; i++) if (m.bal[i] !== prev) { d += `L${X(i)} ${Y(prev)}L${X(i)} ${Y(m.bal[i])}`; prev = m.bal[i]; }
    return `${d}L${X(tail ? b + 1 : b)} ${Y(prev)}`;
  };
  const e0 = m.firstEst;
  const real = e0 === undefined ? stepPath(0, m.n, false) : e0 > 0 ? stepPath(0, e0 - 1, true) : "";
  const plan = e0 === undefined ? "" : stepPath(e0, m.n, false);
  const y0 = Y(0);
  const clipI = sc.clipped ? m.bal.findIndex((v) => v > top) : -1;

  const dot = (i: number, r: number, fill: string, label: string | null, color: string, stroke = RAISED) => {
    const x = X(i), y = Y(m.bal[i]), w = (label?.length ?? 0) * 6.4;
    const tx = Math.max(2, Math.min(x + 8, W - PR - w)), ty = y - PT > 14 ? y - 8 : y + 16;
    return (
      <g key={`${i}-${r}`}>
        <circle cx={x} cy={y} r={r} fill={fill} stroke={stroke} strokeWidth={2} />
        {label ? <text x={tx} y={ty} fontSize="11" fontWeight="700" fill={color} stroke={RAISED} strokeWidth="3" paintOrder="stroke" style={{ fontVariantNumeric: "tabular-nums" }}>{label}</text> : null}
      </g>
    );
  };

  const at = hi === null ? null : Math.max(0, Math.min(m.n, hi));
  const move = (d: number) => setHi((v) => Math.max(0, Math.min(m.n, (v ?? 0) + d)));
  const onKey = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7, Home: -m.n, End: m.n } as Record<string, number>)[e.key];
    if (e.key === "Escape") return setHi(null);
    if (step === undefined) return;
    e.preventDefault();
    move(step);
  };
  const onPointer = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHi(Math.max(0, Math.min(m.n, Math.round(((e.clientX - r.left) / r.width) * m.n))));
  };
  const evs = at === null ? [] : m.byDay.get(addDays(m.today, at)) ?? [];
  const summary = `Caja de la empresa (pesos en cuenta), los próximos ${m.n} días. ${dayText(m, 0)}. ${lowText(m)}${sc.clipped ? ` Una entrada grande sube la línea a ${money(sc.peak, true)} el ${dayName(addDays(m.today, sc.peakI))}; el gráfico la corta arriba.` : ""}`;
  const moved = (d: string) => (m.byDay.get(d) ?? []).filter((e) => m.after.has(keyOf(e)));
  const rows = [0, ...[...m.byDay.keys()].filter((d) => moved(d).length).map((d) => diffDays(m.today, d))];

  const v = veredictoDe(m, pron);
  const veredicto = (
    <span className="text-left text-[11px] leading-snug text-ink">
      <span aria-hidden="true" className={v.marca === "✕" ? "text-bad" : v.marca === "!" ? "text-warn" : "text-good"}>{v.marca} </span>
      {v.lineas.map((l, i) => <span key={l} className={i ? "block pl-3.5" : ""}>{l}</span>)}
    </span>
  );

  // The verdict is one line; the 90-day line and its table are folded under it (closed content leaves the Tab order).
  return (
    <Plegable titulo={veredicto}>
      {v.detalle.map((d) => <p key={d} className="mb-1 text-[11px] text-ink-muted">{d}</p>)}
      <div
        ref={ref}
        tabIndex={0}
        role="group"
        aria-label="Línea de caja de la empresa. Con las flechas izquierda y derecha recorres los días."
        onKeyDown={onKey}
        onBlur={() => setHi(null)}
        onPointerLeave={(e) => { if (document.activeElement !== e.currentTarget) setHi(null); }}
        className="relative rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
      >
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={summary} className="block h-auto overflow-visible">
          <defs>
            <pattern id={`neg-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--color-bad-bg)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-bad)" strokeWidth="1.5" strokeOpacity=".5" />
            </pattern>
          </defs>
          {lo < 0 ? <rect x={PL} y={y0} width={PW} height={PT + PH - y0} fill={`url(#neg-${uid})`} /> : null}
          {ticks.filter((t) => t !== 0).map((t) => (
            <g key={t}>
              <line x1={PL} x2={W - PR} y1={Y(t)} y2={Y(t)} stroke={LINE} />
              <text x={PL - 6} y={Y(t) + 4} textAnchor="end" fontSize="11" fill={MUTED}>{tickLabel(t)}</text>
            </g>
          ))}
          <line x1={PL} x2={W - PR} y1={y0} y2={y0} stroke={INK} strokeWidth="1.25" />
          <text x={PL - 6} y={y0 + 4} textAnchor="end" fontSize="11" fontWeight="700" fill={INK}>$0</text>
          <text x={PL} y={H - 4} textAnchor="start" fontSize="11" fontWeight="700" fill={INK}>hoy</text>
          {Array.from({ length: m.n - 9 }, (_, k) => k + 10).map((i) => {
            const d = addDays(m.today, i);
            return d.endsWith("-01") ? <text key={d} x={X(i)} y={H - 4} textAnchor="middle" fontSize="11" fill={MUTED}>{dayLabel(d)}</text> : null;
          })}
          {real ? <path d={real} fill="none" stroke="var(--color-accent-strong)" strokeWidth="2" strokeLinejoin="round" /> : null}
          {plan ? <path d={plan} fill="none" stroke="var(--color-accent-strong)" strokeWidth="2" strokeLinejoin="round" strokeDasharray="5 4" /> : null}
          {sc.clipped && clipI >= 0 ? (
            <g>
              <line x1={X(clipI) - 5} x2={X(clipI) + 5} y1={Y(top) + 5} y2={Y(top) - 5} stroke={RAISED} strokeWidth="3" />
              <line x1={X(clipI) - 5} x2={X(clipI) + 5} y1={Y(top) + 7} y2={Y(top) - 3} stroke={INK} strokeWidth="1.25" />
              <text x={W - PR} y={PT - 5} textAnchor="end" fontSize="11" fill={INK} fontWeight="700">{`sube a ${money(sc.peak, true)} · fuera de escala`}</text>
            </g>
          ) : null}
          {m.lowI > 0 && m.lowI !== m.negI ? dot(m.lowI, 5, RAISED, `mín. ${money(m.bal[m.lowI], m.est[m.lowI])} · ${dayLabel(addDays(m.today, m.lowI))}`, INK, INK) : null}
          {m.negI >= 0 ? dot(m.negI, 5, "var(--color-bad)", `${money(m.bal[m.negI], m.est[m.negI])} · ${dayLabel(addDays(m.today, m.negI))}`, "var(--color-bad)") : null}
          {dot(0, 4, INK, null, INK)}
          {at !== null ? (
            <g pointerEvents="none">
              <line x1={X(at)} x2={X(at)} y1={PT} y2={PT + PH} stroke={INK} opacity=".35" />
              <circle cx={X(at)} cy={Y(m.bal[at])} r={4} fill={INK} stroke={RAISED} strokeWidth={2} />
            </g>
          ) : null}
          <rect x={PL} y={0} width={PW} height={PT + PH} fill="transparent" onPointerMove={onPointer} onPointerDown={onPointer} />
        </svg>
        {at !== null ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-10 w-max max-w-[13rem] rounded-md bg-ink px-2 py-1 text-[11px] leading-snug text-canvas-raised shadow"
            style={Y(m.bal[at]) < 80
              ? { left: Math.max(70, Math.min(W - 70, X(at))), top: Y(m.bal[at]) + 12, transform: "translateX(-50%)" }
              : { left: Math.max(70, Math.min(W - 70, X(at))), top: Y(m.bal[at]) - 8, transform: "translate(-50%, -100%)" }}
          >
            <b>{dayName(addDays(m.today, at))}</b>
            <br />Caja de la empresa <b className="tabular-nums">{money(m.bal[at], m.est[at])}</b>
            {evs.slice(0, 3).map((e) => (
              <span key={e.id} className="block text-canvas-raised/80">
                {e.direccion === "entra" ? "+ " : e.direccion === "sale" ? "− " : "· "}{e.texto.length > 38 ? `${e.texto.slice(0, 38)}…` : e.texto}{e.monto != null ? ` ${money(e.monto)}` : ""}{e.paga === "sebastian" ? " (Sebastián)" : ""}
              </span>
            ))}
            {evs.length > 3 ? <span className="block text-canvas-raised/80">y {evs.length - 3} más</span> : null}
          </div>
        ) : null}
        <span className="sr-only" role="status" aria-live="polite">{at === null ? "" : dayText(m, at)}</span>
      </div>
      <Plegable titulo="Ver la línea en texto y tabla" className="mt-1">
        <p className="mb-1 text-[11px] text-ink-muted">{lowText(m)}</p>
        <table className="w-full text-[11px]">
          <caption className="sr-only">Caja de la empresa en los días con movimientos</caption>
          <thead>
            <tr className="text-left text-ink-faint">
              <th scope="col" className="py-0.5 pr-2 font-medium">Día</th>
              <th scope="col" className="py-0.5 pr-2 font-medium">Movimientos</th>
              <th scope="col" className="py-0.5 text-right font-medium">Caja</th>
            </tr>
          </thead>
          <tbody>
            {[...new Set(rows)].sort((a, b) => a - b).map((i) => {
              const d = addDays(m.today, i), ev = moved(d);
              return (
                <tr key={i} className="border-t border-line align-top">
                  <th scope="row" className="py-0.5 pr-2 text-left font-normal text-ink">{i === 0 ? "hoy" : dayName(d)}</th>
                  <td className="py-0.5 pr-2 text-ink-muted">{ev.length ? ev.map((e) => e.texto.split(" · ")[0]).join("; ") : "saldo de partida"}</td>
                  <td className="py-0.5 text-right tabular-nums text-ink">{money(m.bal[i], m.est[i])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Plegable>
    </Plegable>
  );
}
