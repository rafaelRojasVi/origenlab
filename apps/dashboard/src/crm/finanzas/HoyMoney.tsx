/** «Resumen de plata»: the 90-day cash line with its 30/60/90 cells, and the month's goal. */
import { crmHash } from "../crmRoute";
import { Badge } from "../ui";
import { GananciaTile } from "./HoyGanancia";
import { CashChart } from "./CashChart";
import { GoalBar } from "./GoalBar";
import { cashHeadline } from "./hoyChart";
import { clp, millions, shortDate } from "./hoyFormat";
import type { HoyData } from "./financeApi";

const SECTION = "min-w-0 rounded-lg border border-line bg-canvas-raised";
const KICKER = "flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs font-bold uppercase tracking-wider text-ink-muted";

function Cell({ c, max, year }: { c: HoyData["money"]["cells"][number]; max: number; year: number }) {
  const short = c.saldo < 0;
  const bar = (v: number, cls: string) => <i className={`block h-1.5 min-w-0.5 rounded-r-[3px] ${cls}`} style={{ width: `${Math.min(100, (v / max) * 100)}%` }} />;
  return (
    <div className="min-w-0 border-t border-line px-3 pb-3 pt-2.5 first:border-t-0 min-[521px]:border-l min-[521px]:border-t-0 min-[521px]:first:border-l-0">
      <p className="text-xs font-bold text-ink">{c.days} días<span className="block text-[11.5px] font-medium text-ink-muted">hasta el {shortDate(c.until, year)}</span></p>
      <div className="mt-1.5 grid grid-cols-2 gap-x-3 min-[521px]:grid-cols-1">
        {([["Entra", c.entra, "bg-brand-600"], ["Sale", c.sale, "bg-ink-faint"]] as const).map(([k, v, cls]) => (
          <div key={k} className="mt-1 grid grid-cols-[34px_1fr] items-center gap-1.5 text-[11.5px] text-ink-muted">
            <span>{k}</span>
            <div><b className="block text-[11.5px] font-semibold text-ink">≈ {millions(v)}</b>{bar(v, cls)}</div>
          </div>
        ))}
      </div>
      <p className={`mt-2 text-[15px] font-bold tracking-tight ${short ? "text-warn" : "text-good"}`}>
        <span aria-hidden="true">{short ? "▼ " : "▲ "}</span>{clp(c.saldo)}
        <small className="block text-[11.5px] font-semibold tracking-normal">{short ? "Sebastián tiene puestos" : "Quedan libres"} ≈ {millions(Math.abs(c.saldo))}</small>
      </p>
    </div>
  );
}

export function CashPanel({ money, today }: { money: HoyData["money"]; today: string }) {
  const { cells, low, series, events } = money;
  const year = Number(today.slice(0, 4));
  const max = Math.max(...cells.flatMap((c) => [c.entra, c.sale]), 1);
  const headline = cashHeadline(low, cells[2], today, millions, (d) => shortDate(d));
  const alt = `Saldo de caja acumulado a 90 días. ${headline} Estimado.`;
  return (
    <section className={SECTION} aria-labelledby="hoy-cash">
      <div className="px-[18px] pt-4">
        <p className={KICKER}>¿Cuánto tiene que poner Sebastián y cuándo le vuelve? <span className="rounded-full border border-dashed border-warn/60 bg-warn-bg px-2 text-[11.5px] font-medium normal-case leading-[18px] tracking-normal text-warn">≈ Estimado</span><Badge glyph={false}>Con IVA</Badge></p>
        <h2 id="hoy-cash" className="mt-1 text-lg font-bold leading-snug tracking-tight text-ink">{headline}</h2>
      </div>
      <CashChart series={series} low={low} label={alt} />
      <p className="mx-[18px] flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-ink-muted">
        <span><i className="mr-1.5 inline-block h-0.5 w-4 bg-accent-strong align-middle" />Todo lo esperado</span>
        <span><i className="mr-1.5 inline-block h-0 w-4 border-t border-dotted border-ink-muted align-middle" />Sólo lo confirmado</span>
      </p>
      {low.amount_clp < 0 ? (
        <p className="mx-[18px] mt-2 rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-[12.5px] text-ink">
          <b className="text-warn">Lo máximo que Sebastián tiene puesto: ≈ {millions(-low.amount_clp)} {low.on === today ? "hoy" : `hacia el ${shortDate(low.on)}`}.</b>{" "}
          Es plata suya invertida en las compras: le vuelve con lo que paguen los clientes{low.recovers_on ? `, hacia el ${shortDate(low.recovers_on)}` : ""}.
        </p>
      ) : null}
      <div className="mt-2.5 grid min-[521px]:grid-cols-3 border-t border-line">
        {cells.map((c) => <Cell key={c.days} c={c} max={max} year={year} />)}
      </div>
      <details className="mx-[18px] my-2 text-[12.5px]">
        <summary className="flex min-h-8 cursor-pointer items-center font-semibold text-accent">Cómo se estima y qué movimientos forman la línea</summary>
        <p className="mt-1 text-ink-muted">Facturas abiertas en su fecha esperada de pago, lo ganado sin facturar cuando toque, y sale el costo del proveedor. Lo vencido cuenta hoy. No cuenta lo que está en negociación. Lo marcado ≈ es una estimación.</p>
        <table className="mt-1.5 w-full border-collapse">
          <caption className="sr-only">Movimientos de los próximos 90 días</caption>
          <tbody>
            {events.map((e, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1.5 pr-1.5 align-top">{shortDate(e.date)}</td>
                <td className="py-1.5 pr-1.5 align-top">{e.label}{e.estimated ? <span className="text-warn"> (≈)</span> : null}</td>
                <td className={`whitespace-nowrap py-1.5 text-right align-top ${e.amount_clp < 0 ? "text-ink" : "text-good"}`}>{millions(e.amount_clp, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

export function GoalPanel({ money }: { money: HoyData["money"] }) {
  const g = money.meta;
  const max = Math.max(...g.sales.map((s) => s.net), 1);
  const reached = g.ganado_net >= g.meta_net;
  const monthName = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${g.month}T00:00:00Z`));
  return (
    <section className={SECTION} aria-labelledby="hoy-goal">
      <div className="px-[18px] pt-4">
        <p className={KICKER}>¿Llegamos a la meta? {monthName}{reached ? <Badge tone="good">Meta superada</Badge> : <Badge tone="warn" glyph={false}>Faltan {clp(g.meta_net - g.ganado_net)}</Badge>}</p>
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5">
          <b id="hoy-goal" className="text-[32px] font-bold leading-none tracking-tight text-ink">{g.pct} %</b>
          <span className="text-[13px] text-ink-muted">{clp(g.ganado_net)} ganado de {clp(g.meta_net)} netos</span>
        </p>
        <p className="mt-1 text-xs text-ink-muted">Neto, sin IVA. <a className="font-semibold text-accent underline-offset-2 hover:underline" href={crmHash("ajustes-meta")}>Cambiar meta</a></p>
      </div>
      <GoalBar ganado={g.ganado_net} facturado={g.facturado_net} meta={g.meta_net}
        label={`Ganado del mes ${clp(g.ganado_net)} frente a una meta de ${clp(g.meta_net)}: ${g.pct} por ciento. Facturado ${clp(g.facturado_net)}.`} />
      <p className="mx-[18px] flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-ink-muted">
        <span><i className="mr-1.5 inline-block h-2.5 w-3.5 rounded-sm bg-brand-600 align-middle" />Facturado {clp(g.facturado_net)}</span>
        <span><i className="mr-1.5 inline-block h-2.5 w-3.5 rounded-sm border border-brand-600 align-middle" style={{ background: "repeating-linear-gradient(45deg,var(--color-brand-600) 0 2px,var(--color-canvas-raised) 2px 5px)" }} />Ganado sin facturar {clp(g.sin_facturar_net)}</span>
      </p>
      <ul className="grid gap-1.5 px-[18px] pt-3" aria-label="De qué se compone el mes">
        {g.sales.map((s) => (
          <li key={s.case_id} className="grid grid-cols-[minmax(78px,30%)_1fr] items-center gap-2.5 text-[12.5px]">
            <span className="min-w-0 break-words">{s.label}</span>
            <span className="flex min-w-0 items-center gap-2">
              <span className="flex h-3 flex-none gap-0.5" style={{ width: `${(s.net / max) * 62}%` }} aria-hidden="true">
                {s.facturado_net > 0 ? <i className="block h-full bg-brand-600" style={{ flex: s.facturado_net }} /> : null}
                {s.net > s.facturado_net ? <i className="block h-full rounded-r border border-brand-600" style={{ flex: s.net - s.facturado_net, background: "repeating-linear-gradient(45deg,var(--color-brand-600) 0 2px,var(--color-canvas-raised) 2px 5px)" }} /> : null}
              </span>
              <b className="whitespace-nowrap font-semibold text-ink">{clp(s.net)}</b>
            </span>
          </li>
        ))}
      </ul>
      <GananciaTile g={money.ganancia} />
      <p className="px-[18px] pt-2 text-xs text-ink-muted">Ganado sin facturar de todos los meses: <b className="text-ink">{clp(g.ganado_sin_facturar_total_net)}</b></p>
      <div className="mx-[18px] mb-4 mt-3.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg border border-dashed border-line-strong px-3 py-2 text-[12.5px] text-ink-muted">
        <span><b className="font-semibold">En negociación (posible)</b> · no se suma a lo ganado</span>
        <b className="font-semibold">{clp(g.en_negociacion_net)}</b>
        <span className="basis-full text-xs">{g.en_negociacion_count} casos abiertos. No cabe en la escala de arriba.</span>
      </div>
    </section>
  );
}
