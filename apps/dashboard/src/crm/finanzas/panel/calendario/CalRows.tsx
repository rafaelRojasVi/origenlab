/** The rows of the calendar column: one event row, the list by week, and the three-month grid. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Badge } from "../../../ui";
import { prefersReducedMotion } from "../../../useLeave";
import { dayLabel, monthLabel, shiftMonth, weekLabel } from "../../calendarioWeeks";
import { EstBadge } from "../kit/EstBadge";
import { Monto, moneyText } from "../kit/Monto";
import type { Venta } from "../snapshot/types";
import { EnvioHoja } from "../importacion/EnvioAjustes";
import { dayName } from "./CashLine";
import { dateAssumed, destOf, diffDays, isMoney, keyOf, monthWeeks, payer, presetOf, splitOf, visible, weeksOf, type CalModel, type Ev, type Filters } from "./calendarioModel";

const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DOW1 = ["L", "M", "M", "J", "V", "S", "D"];
const FILLS = { tatiana: "var(--color-person-t)", sebastian: "var(--color-person-s)", capital: "var(--color-person-c)", impuestos: "repeating-linear-gradient(45deg, var(--color-person-v) 0 2px, var(--color-canvas-raised) 2px 5px)" };
const SPLIT_NAMES = { tatiana: "Tatiana", sebastian: "Sebastián (su mitad)", capital: "Capital que vuelve a Sebastián", impuestos: "IVA y PPM al SII (no se reparte)" } as const;
const PARTS = ["tatiana", "sebastian", "capital", "impuestos"] as const;
const GLYPH = { entra: "↓", sale: "↑", informativo: "ⓘ" } as const;

export interface Ctx {
  m: CalModel;
  ventas: Venta[];
  f: Filters;
  /** Rows whose «i» (source) is open. */
  shown: Set<string>;
  /** Rows that were not in the last render: they slide in. */
  fresh: Set<string>;
  toggleSrc: (key: string) => void;
  go: (e: Ev) => void;
  reg: (e: Ev) => void;
}

function Row({ e, c, late = false, undated = false, short = false, i }: { e: Ev; c: Ctx; late?: boolean; undated?: boolean; short?: boolean; i?: number }) {
  const key = keyOf(e), uid = useId();
  const [ajusta, setAjusta] = useState(false);
  // the supplier orders behind this event: one unpaid order (its day), or the whole shipment (day + the freight estimate)
  const pedidos = e.pedidos?.length ? e.pedidos : e.pedido && e.pedido.version !== null ? [{ id: e.pedido.id, version: e.pedido.version, fecha_supuesta: e.fecha_supuesta ? e.fecha : null, import_estimate_clp: null }] : [];
  const conEstimacion = e.import_estimate_clp !== undefined;
  const li = useRef<HTMLLIElement>(null);
  const { m, ventas } = c;
  const dir = e.direccion, info = !isMoney(e), seb = payer(e) === "sebastian";
  const dest = destOf(e, ventas), pr = presetOf(e, ventas, m.today), sp = splitOf(e, ventas), ev = m.after.get(key), open = c.shown.has(key);
  const isNew = c.fresh.has(key);
  useEffect(() => {
    if (isNew && !prefersReducedMotion()) li.current?.animate?.([{ opacity: 0, transform: "translateX(18px)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
  }, [isNew]);
  const parts = sp ? PARTS.filter((p) => sp[p] > 0) : [];
  const alt = sp ? `Reparto${e.estimado ? " ≈" : ""}: ${parts.map((p) => `${SPLIT_NAMES[p]} ${moneyText(sp[p])}`).join(", ")}` : "";
  const body = (
    <>
      <span
        className={`flex h-10 w-9 shrink-0 flex-col items-center justify-center rounded-md border text-center leading-none ${late ? "border-bad/40 bg-bad-bg text-bad" : "border-line bg-canvas-sunken text-ink"}`}
        {...(undated || !e.fecha ? { role: "img", "aria-label": "sin día" } : {})}
      >
        {undated || !e.fecha
          ? <span className="text-sm font-bold">?</span>
          : <><b className="text-[13px] tabular-nums">{Number(e.fecha.slice(8))}</b><span className="mt-0.5 text-[10px] uppercase">{dayLabel(e.fecha).split(" ")[1]}</span></>}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="line-clamp-3 text-[13px] leading-snug text-ink" title={e.texto}><span aria-hidden="true" className="mr-1 text-ink-faint">{GLYPH[dir]}</span>{e.texto}</span>
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {e.monto == null ? (
            info ? null : <span className="text-xs font-semibold text-ink-muted">monto sin estimar</span>
          ) : (
            <span className={`text-[13px] font-bold tabular-nums ${info ? "font-semibold text-ink-muted" : "text-ink"}`}>
              {info ? null : <><span aria-hidden="true">{dir === "entra" ? "+" : "−"} </span><span className="sr-only">{dir === "entra" ? "entra " : "sale "}</span></>}
              <Monto clp={e.monto} estimado={e.estimado} />
            </span>
          )}
          {e.monto != null && e.monto_nota ? <span className="text-[11px] text-ink-faint">{e.monto_nota}</span> : null}
          {late ? <EstBadge kind="vencido">vencido</EstBadge> : <EstBadge kind={e.estimado ? "estimado" : "real"} />}
          {dateAssumed(e) ? <Badge tone="warn" glyph={false}>fecha supuesta</Badge> : null}
          {seb ? <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted"><span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-person-s" />lo paga Sebastián</span> : null}
        </span>
        {info && e.monto != null && !late ? <span className="text-[11px] text-ink-muted">No entra ni sale de nuestra cuenta.</span> : null}
        {sp ? (
          <span role="img" aria-label={alt} title={alt} className="mt-0.5 flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-canvas-sunken">
            {parts.map((p) => <span key={p} className="block h-full rounded-[2px]" style={{ flexGrow: Math.max(sp[p], 1), flexBasis: 0, background: FILLS[p] }} />)}
          </span>
        ) : null}
        {ev ? <span className={`text-[11px] tabular-nums ${ev.bal < 0 ? "font-semibold text-bad" : "text-ink-faint"}`}>la caja de la empresa queda en {moneyText(ev.bal, { estimado: ev.est })}</span> : null}
        {e.falta && (undated || late || e.estimado) ? <span className="text-[11px] text-ink-muted">{undated ? "Por qué sin día: " : "Falta: "}{e.falta}</span> : null}
        {short && ev ? <span className="text-xs font-semibold text-bad"><span aria-hidden="true">✕ </span>Aquí la caja de la empresa queda bajo cero · faltan {moneyText(-ev.bal)}</span> : null}
      </span>
    </>
  );
  const pad = "flex min-w-0 flex-1 items-start gap-2 rounded-md p-2 text-left";
  return (
    <li ref={li} className={`rounded-md ${short ? "bg-bad-bg" : ""} ${i !== undefined ? "crm-rise" : ""}`} data-k={key} style={i !== undefined ? ({ "--i": i } as React.CSSProperties) : undefined}>
      <div className="flex items-start">
        {dest ? (
          <button type="button" onClick={() => c.go(e)} className={`${pad} hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600`}>{body}</button>
        ) : (
          <div className={pad}>{body}</div>
        )}
        <span className="flex shrink-0 flex-col gap-0.5 py-1.5 pr-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`src-${uid}`}
            aria-label={`¿De dónde sale este dato? ${e.texto}`}
            title="¿De dónde sale?"
            onClick={() => c.toggleSrc(key)}
            className="grid h-7 w-7 place-items-center rounded-md border border-transparent text-ink-muted hover:border-line hover:bg-canvas-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 aria-expanded:border-line aria-expanded:bg-canvas-raised"
          ><span aria-hidden="true" className="text-[13px] font-semibold italic">i</span></button>
          {pr ? (
            <button
              type="button"
              aria-label={`Registrar: ${e.texto}`}
              title="Registrar"
              onClick={() => c.reg(e)}
              className="grid h-7 w-7 place-items-center rounded-md border border-transparent text-base font-semibold text-accent hover:border-line hover:bg-canvas-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            ><span aria-hidden="true">+</span></button>
          ) : null}
          {pedidos.length && pedidos.every((p) => p.version !== null) ? (
            <button
              type="button"
              aria-label={conEstimacion ? `Fecha supuesta de pago y estimación de flete y aduana: ${e.texto}` : `Fecha supuesta de pago: ${e.texto}`}
              title={conEstimacion ? "Fecha supuesta y estimación del envío" : "Fecha supuesta de pago"}
              onClick={() => setAjusta(true)}
              className="grid h-7 w-7 place-items-center rounded-md border border-transparent text-[13px] text-ink-muted hover:border-line hover:bg-canvas-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            ><span aria-hidden="true">✎</span></button>
          ) : null}
        </span>
      </div>
      {ajusta ? <EnvioHoja titulo={conEstimacion ? "Fecha supuesta de pago y estimación del envío" : "Fecha supuesta de pago"} pedidos={pedidos} modos={conEstimacion ? ["dia", "estimacion"] : ["dia"]} estimacionInicial={e.import_estimate_clp ?? null} onClose={() => setAjusta(false)} /> : null}
      {open ? <p id={`src-${uid}`} className="mb-2 ml-[3.25rem] mr-2 rounded-md bg-canvas-sunken px-2 py-1.5 text-[11px] text-ink-muted"><b>Fuente:</b> {e.fuente || "sin fuente anotada"}{e.detalle ? ` · ${e.detalle}` : ""}</p> : null}
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3 first:mt-0">
      <h3 className="mb-0.5 px-1 text-xs font-semibold text-ink-muted">{title}</h3>
      <ul className="grid gap-0.5">{children}</ul>
    </section>
  );
}

export function CalList({ c }: { c: Ctx }) {
  const { m, f } = c;
  const late = m.late.filter((e) => visible(e, f));
  const weeks = weeksOf(m.dated.filter((e) => visible(e, f)));
  const undated = m.undated.filter((e) => visible(e, f));
  if (!late.length && !weeks.length && !undated.length) return <p className="rounded-lg border border-dashed border-line-strong p-4 text-center text-[13px] text-ink-muted">Nada que mostrar con estos filtros.</p>;
  let n = 0;
  const stagger = () => (n < 8 ? n++ : undefined); // the first eight rows rise in one after another
  const anySplit = [...late, ...weeks.flatMap((w) => w.rows)].some((e) => splitOf(e, c.ventas));
  return (
    <div>
      {late.length ? <Group title="Atrasado">{late.map((e) => <Row key={keyOf(e)} e={e} c={c} late i={stagger()} />)}</Group> : null}
      {weeks.map((w) => (
        <Group key={w.start} title={weekLabel(w.start, m.today)}>
          {w.rows.map((e) => <Row key={keyOf(e)} e={e} c={c} short={keyOf(e) === m.negKey} i={stagger()} />)}
        </Group>
      ))}
      {undated.length ? <Group title="Sin fecha todavía · no están en la línea">{undated.map((e) => <Row key={keyOf(e)} e={e} c={c} undated />)}</Group> : null}
      {anySplit ? (
        <>
          <ul aria-label="Cómo se reparte lo que entra" className="mt-3 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
            {PARTS.map((p) => <li key={p} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-1.5 w-3.5 rounded-[2px]" style={{ background: FILLS[p] }} />{SPLIT_NAMES[p]}</li>)}
          </ul>
          <p className="mt-1 text-[11px] text-ink-faint">Reparto ≈ sobre la ganancia estimada de cada venta. El botón «i» de cada fila dice de dónde sale el dato.</p>
        </>
      ) : null}
    </div>
  );
}

/** Direction by shape as well as colour: a circle comes in, a square goes out, a ring is only a notice. */
function Dot({ e }: { e: Ev }) {
  const base = "inline-block h-2 w-2";
  if (!isMoney(e)) return <i className={`${base} rounded-full border-[1.5px] border-ink-faint`} />;
  if (e.direccion === "entra") return <i className={`${base} rounded-full bg-ink`} />;
  return <i className={`${base} rounded-[2px] ${payer(e) === "sebastian" ? "bg-person-s" : "bg-ink"}`} />;
}

export function MonthView({ c, day, setDay }: { c: Ctx; day: string | null; setDay: (d: string | null) => void }) {
  const { m, f } = c;
  const legend = (dot: ReactNode, text: string) => <li className="inline-flex items-center gap-1.5">{dot}{text}</li>;
  return (
    <div>
      <ul aria-label="Qué significa cada punto" className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
        {legend(<i className="inline-block h-2 w-2 rounded-full bg-ink" />, "entra")}
        {legend(<i className="inline-block h-2 w-2 rounded-[2px] bg-ink" />, "sale de la empresa")}
        {legend(<i className="inline-block h-2 w-2 rounded-[2px] bg-person-s" />, "lo paga Sebastián")}
        {legend(<i className="inline-block h-2 w-2 rounded-full border-[1.5px] border-ink-faint" />, "aviso, sin plata")}
      </ul>
      {[0, 1, 2].map((q) => {
        const ym = shiftMonth(m.today.slice(0, 7), q);
        const [y, mo] = ym.split("-").map(Number) as [number, number];
        const end = `${ym}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
        const until = end > m.last ? m.last : end;
        const bi = diffDays(m.today, until);
        return (
          <section key={ym} className="mt-3">
            <h3 className="flex flex-wrap items-baseline justify-between gap-x-2 text-[13px] font-semibold text-ink">
              <span className="block first-letter:uppercase">{monthLabel(ym)}</span>
              {bi >= 0 ? <small className="whitespace-nowrap text-[11px] font-normal normal-case text-ink-faint">{until === end ? "caja a fin de mes " : `caja al ${dayLabel(until)} `}{moneyText(m.bal[bi], { estimado: m.est[bi] })}</small> : null}
            </h3>
            <div role="group" aria-label={`${MES[mo - 1]} ${y}`} className="mt-1">
              <div className="grid grid-cols-7 gap-0.5" aria-hidden="true">{DOW1.map((d, i) => <span key={i} className="text-center text-[11px] text-ink-faint">{d}</span>)}</div>
              {monthWeeks(ym).map((week, wi) => {
                const openDay = day && week.includes(day) ? day : null;
                const evs = openDay ? (m.byDay.get(openDay) ?? []).filter((e) => visible(e, f)) : [];
                return (
                  <div key={wi}>
                    <div className="grid grid-cols-7 gap-0.5">
                      {week.map((iso, di) => {
                        if (!iso) return <span key={di} />;
                        const inRange = iso >= m.today && iso <= m.last;
                        const list = inRange ? (m.byDay.get(iso) ?? []).filter((e) => visible(e, f)) : [];
                        const ring = iso === m.today ? "border-ink font-extrabold" : inRange && diffDays(m.today, iso) === m.negI ? "border-bad" : "border-transparent";
                        const cls = `grid min-h-10 grid-rows-[auto_8px] place-items-center content-center gap-0.5 rounded-md border-2 text-[13px] tabular-nums ${ring}`;
                        const dots = <span className="flex h-2 items-center gap-0.5">{list.slice(0, 3).map((e) => <Dot key={keyOf(e)} e={e} />)}</span>;
                        const dn = Number(iso.slice(8));
                        return list.length ? (
                          <button
                            key={di}
                            type="button"
                            aria-pressed={day === iso}
                            aria-label={`${dn} de ${MES[mo - 1]}: ${list.length} ${list.length > 1 ? "movimientos" : "movimiento"}`}
                            onClick={() => setDay(day === iso ? null : iso)}
                            className={`${cls} bg-canvas-sunken font-semibold text-ink hover:bg-brand-50 aria-pressed:bg-canvas-raised aria-pressed:ring-2 aria-pressed:ring-ink-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600`}
                          ><span>{dn}</span>{dots}</button>
                        ) : (
                          <span key={di} className={`${cls} ${inRange ? "text-ink" : "text-ink-faint"}`}><span>{dn}</span>{dots}</span>
                        );
                      })}
                    </div>
                    {openDay && evs.length ? (
                      <div role="region" aria-label={`Movimientos del ${dayName(openDay)}`} className="my-1 rounded-lg bg-canvas-sunken p-2 motion-safe:animate-[fade-in-up_220ms_ease-out_both]">
                        <h4 className="mb-1 text-xs font-semibold text-ink">{dayName(openDay)} · caja de la empresa al cierre {moneyText(m.bal[diffDays(m.today, openDay)], { estimado: m.est[diffDays(m.today, openDay)] })}</h4>
                        <ul className="grid gap-0.5">{evs.map((e) => <Row key={keyOf(e)} e={e} c={c} short={keyOf(e) === m.negKey} />)}</ul>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
