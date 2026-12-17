/**
 * «Calendario» — Finanzas fourth tab: when each cobro and pago is expected, as a month grid (a week list on phones).
 *
 * Answer first: the month's strip (entra, sale, IVA, saldo) and what is already overdue. Each day shows its movements
 * as chips coloured by type with who acts; «estimado» chips are dashed. The dates come from the case's payment terms
 * (`PaymentTermsSelect`) and the factura rule, in the API (`finance/calendario.py`); «estimado» marks a
 * date that rests on an assumption (a delivery day nobody entered, a factura not yet issued).
 */
import { useState } from "react";
import { crmHash, type CrmSection } from "../crmRoute";
import { formatMoney } from "../money";
import { ResourceGate, Segmented } from "../ui";
import { useResource } from "../useResource";
import {
  capitalHeadline, chipActor, chipTone, clpShort, dayLabel, groupByWeek, headerFor, monthGrid, monthLabel, shiftMonth,
  weekLabel, type ChipTone, type GridDay,
} from "./calendarioWeeks";
import {
  fetchFinanceCalendario,
  fetchFinancePronostico,
  type CalendarioData,
  type CalendarMovement,
  type PronosticoData,
  type PronosticoMonth,
} from "./financeApi";

type Navigate = (section: CrmSection, id?: string | null) => void;

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const KIND_LABEL: Record<CalendarMovement["kind"], string> = {
  factura: "Cobro de factura",
  anticipo: "Anticipo 50 %",
  saldo: "Saldo 50 %",
  en_cuenta: "Ya en la cuenta",
  pedido_proveedor: "Pedido a proveedor",
  costo_estimado: "Pedido por registrar (estimado)",
  iva: "IVA al SII",
};

function MovementRow({ m, navigate }: { m: CalendarMovement; navigate: Navigate }) {
  const entra = m.direction === "entra";
  return (
    <li className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
      <span className="w-14 shrink-0 text-xs text-ink-muted">{dayLabel(m.date)}</span>
      <div className="min-w-0 flex-1">
        {m.case_id ? (
          <a
            className="block truncate py-3 text-[13px] font-semibold text-accent underline-offset-2 hover:underline sm:py-0"
            href={crmHash("oportunidades", m.case_id)}
            onClick={(e) => { e.preventDefault(); navigate("oportunidades", m.case_id); }}
          >
            {m.label}
          </a>
        ) : (
          <span className="block truncate text-[13px] font-semibold">{m.label}</span>
        )}
        <span className="text-xs text-ink-faint">
          {KIND_LABEL[m.kind]}
          {m.estimated || m.estimado ? " · estimado" : ""}
          {m.original ? ` (${m.original.currency} ${m.original.amount.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} al cambio de hoy)` : ""}
        </span>
      </div>
      <span className={`whitespace-nowrap text-[14px] font-semibold ${entra ? "" : "text-ink-muted"}`}>
        {entra ? "+" : "−"}{clp(m.amount_clp)}
      </span>
    </li>
  );
}

const CHIP: Record<ChipTone, string> = {
  entra: "bg-good-bg text-good border-good/30",
  sale: "bg-info-bg text-info border-info/30",
  iva: "bg-warn-bg text-warn border-warn/30",
};
const TONE_LABEL: Record<ChipTone, string> = { entra: "Entra", sale: "Sale", iva: "IVA" };
const WEEKDAYS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const signed = (n: number) => `${n < 0 ? "−" : ""}${clp(Math.abs(n))}`;

function Chip({ m }: { m: CalendarMovement }) {
  const tone = chipTone(m);
  return (
    <span
      title={`${m.label} · ${KIND_LABEL[m.kind]}${m.estimated || m.estimado ? " · estimado" : ""}${m.original ? ` (${m.original.currency} ${m.original.amount})` : ""}`}
      className={`block truncate rounded border px-1 py-0.5 text-left text-[11px] leading-tight ${CHIP[tone]} ${m.estimated || m.estimado ? "border-dashed" : ""} ${m.overdue ? "ring-1 ring-bad" : ""}`}
    >
      <span className="block truncate">{m.estimated || m.estimado ? "~ " : ""}{chipActor(m)}</span>
      <span className="block font-semibold tabular-nums">{m.direction === "entra" ? "+" : "−"}{clpShort(m.amount_clp)}</span>
    </span>
  );
}

function Strip({ ym, movements, today, months }: { ym: string; movements: CalendarMovement[]; today: string; months?: PronosticoMonth[] }) {
  const s = headerFor(movements, ym, today, months);
  const items = [
    { label: "Entra", value: clp(s.entra), bar: "border-good" },
    { label: "Sale a proveedores", value: clp(s.sale), bar: "border-info" },
    { label: "IVA al SII", value: clp(s.iva), bar: "border-warn" },
    { label: "Saldo del mes", value: signed(s.saldo), bar: "border-line-strong", bad: s.saldo < 0 },
  ];
  return (
    <div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-line bg-raised px-4 py-3 sm:grid-cols-4" aria-label={`Resumen de ${monthLabel(ym)}`}>
        {items.map((i) => (
          <div key={i.label} className={`border-l-[3px] pl-3 ${i.bar}`}>
            <dt className="text-xs text-ink-muted">{i.label}</dt>
            <dd className={`text-[17px] font-semibold tabular-nums tracking-tight ${i.bad ? "text-bad" : ""}`}>{i.value}</dd>
          </div>
        ))}
      </dl>
      {s.includesOverdue ? <p className="mt-1 text-xs text-ink-faint" data-testid="strip-overdue">Incluye lo atrasado, igual que el pronóstico.</p> : null}
    </div>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted" aria-label="Leyenda">
      {(Object.keys(CHIP) as ChipTone[]).map((t) => (
        <li key={t} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`h-3 w-3 rounded-sm border ${CHIP[t]}`} />
          {TONE_LABEL[t]}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="h-3 w-3 rounded-sm border border-dashed border-ink-faint" />
        ~ estimado
      </li>
    </ul>
  );
}

function DayCell({ day, selected, onSelect }: { day: GridDay; selected: boolean; onSelect: () => void }) {
  const net = day.entra - day.sale;
  const label = `${dayLabel(day.date)}: ${day.items.length === 0 ? "sin movimientos" : `${day.items.length} movimiento${day.items.length === 1 ? "" : "s"}, neto ${signed(net)}`}`;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={label}
      aria-pressed={selected}
      className={`flex h-full min-h-[84px] w-full flex-col gap-1 rounded-md border p-1.5 text-left transition-colors hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent ${selected ? "border-accent bg-sunken" : "border-transparent"}`}
    >
      <span className={`inline-flex h-5 min-w-5 items-center justify-center self-start rounded-full px-1 text-xs font-semibold tabular-nums ${day.today ? "bg-accent text-on-solid" : "text-ink-muted"}`}>
        {Number(day.date.slice(8))}
      </span>
      {day.items.slice(0, 2).map((m, i) => <Chip key={i} m={m} />)}
      {day.items.length > 2 ? <span className="text-[11px] font-medium text-ink-muted">+{day.items.length - 2} movimiento{day.items.length - 2 === 1 ? "" : "s"} más</span> : null}
      {day.items.length > 0 ? (
        <span className="mt-auto text-[11px] tabular-nums text-ink-faint">{net < 0 ? "−" : "+"}{clpShort(net)}</span>
      ) : null}
    </button>
  );
}

function MonthGrid({ weeks, selected, onSelect }: { weeks: GridDay[][]; selected: string | null; onSelect: (d: string) => void }) {
  return (
    <table className="w-full table-fixed border-separate border-spacing-1 rounded-xl border border-line bg-raised p-1">
      <thead>
        <tr>{WEEKDAYS.map((d) => <th key={d} scope="col" className="pb-1 pl-2 text-left text-xs font-medium capitalize text-ink-muted">{d}</th>)}</tr>
      </thead>
      <tbody>
        {weeks.map((w) => (
          <tr key={w[0]!.date}>
            {w.map((d) => (
              <td key={d.date} className={`align-top ${d.inMonth ? "" : "opacity-40"}`}>
                {d.inMonth ? <DayCell day={d} selected={selected === d.date} onSelect={() => onSelect(d.date)} /> : (
                  <span className="block min-h-[84px] p-1.5 text-xs text-ink-faint" aria-hidden="true">{Number(d.date.slice(8))}</span>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** «Pronóstico por mes»: four months, and the capital Sebastián has to put up (`finance/calendario.py`). */
function Pronostico({ data }: { data: PronosticoData }) {
  return (
    <section className="rounded-xl border border-line bg-raised px-4 pb-3 pt-3.5" aria-labelledby="cal-pronostico">
      <h2 id="cal-pronostico" className="text-[13px] font-bold">Pronóstico por mes</h2>
      <p className="mb-2 mt-1 text-[14px] font-semibold">{capitalHeadline(data.capital, clp, data.today)}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] whitespace-nowrap text-right text-[12px]">
          <thead className="text-ink-muted">
            <tr>
              <th className="py-1 text-left font-medium">Mes</th>
              <th className="font-medium">Entra</th>
              <th className="font-medium">Sale (proveedores)</th>
              <th className="font-medium">IVA al SII</th>
              <th className="font-medium">Saldo del mes</th>
              <th className="font-medium">Saldo acumulado</th>
            </tr>
          </thead>
          <tbody>
            {data.months.map((m) => (
              <tr key={m.month} className="border-t border-line">
                <td className="py-1.5 text-left first-letter:uppercase">{monthLabel(m.month)}</td>
                <td>{clp(m.entra)}</td>
                <td>{clp(m.sale_proveedores)}</td>
                <td>{clp(m.iva)}</td>
                <td>{m.saldo < 0 ? "−" : ""}{clp(Math.abs(m.saldo))}</td>
                <td className="font-semibold">{m.acumulado < 0 ? "−" : ""}{clp(Math.abs(m.acumulado))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-faint">
        Incluye cobros esperados, pedidos a proveedor, costos estimados de ventas ganadas sin pedido registrado e IVA estimado.
        {data.costs_without_coverage > 0
          ? ` ${data.costs_without_coverage} venta(s) ganada(s) sin costo completo en la cotización no tienen costo estimado.`
          : ""}
      </p>
    </section>
  );
}

type View = "mes" | "lista";

function CalendarioBody({ data, forecast, navigate }: { data: CalendarioData; forecast: PronosticoData | null; navigate: Navigate }) {
  const [ym, setYm] = useState(data.today.slice(0, 7));
  const [view, setView] = useState<View>("mes");
  const [picked, setPicked] = useState<string | null>(null);
  const { overdue, overdueNet, weeks } = groupByWeek(data.movements.filter((m) => m.overdue || m.date.startsWith(ym)));
  const day = picked?.startsWith(ym) ? picked : null;
  const dayItems = day ? data.movements.filter((m) => m.date === day) : [];
  const go = (delta: number) => { setYm(shiftMonth(ym, delta)); setPicked(null); };
  const nav = "inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-raised text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-1.5">
          <button type="button" className={nav} aria-label="Mes anterior" onClick={() => go(-1)}>‹</button>
          <h2 className="block min-w-40 text-center text-[15px] font-semibold first-letter:uppercase" aria-live="polite">{monthLabel(ym)}</h2>
          <button type="button" className={nav} aria-label="Mes siguiente" onClick={() => go(1)}>›</button>
          {ym !== data.today.slice(0, 7) ? (
            <button type="button" className="ml-1 text-xs font-semibold text-accent underline-offset-2 hover:underline" onClick={() => { setYm(data.today.slice(0, 7)); setPicked(null); }}>Hoy</button>
          ) : null}
        </div>
        <div className="hidden sm:block">
          <Segmented<View> label="Vista" value={view} onChange={setView} options={[{ value: "mes", label: "Mes" }, { value: "lista", label: "Lista" }]} />
        </div>
      </div>
      <Strip ym={ym} movements={data.movements} today={data.today} months={data.months} />
      <p className="text-xs text-ink-faint">Montos con IVA. El saldo es entra menos sale menos IVA. Próximos {data.horizon_days} días y lo atrasado.</p>
      {data.movements.length === 0 ? (
        <p className="rounded-xl border border-line bg-raised px-4 py-6 text-center text-[13px] text-ink-muted">
          No hay cobros ni pagos esperados.
        </p>
      ) : null}
      {overdue.length > 0 ? (
        <section className="rounded-xl border border-bad/40 bg-raised px-4 pb-2 pt-3.5" aria-labelledby="cal-atrasado">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h2 id="cal-atrasado" className="text-[13px] font-bold text-bad">Atrasado</h2>
            <span className="text-xs text-ink-muted">Neto {signed(overdueNet)}</span>
          </div>
          <ul>{overdue.map((m, i) => <MovementRow key={i} m={m} navigate={navigate} />)}</ul>
        </section>
      ) : null}
      <Legend />
      {/* Month grid from 640 px up; phones always get the week list below. */}
      <section aria-label="Mes" className={view === "mes" ? "hidden sm:block" : "hidden"}>
        <MonthGrid weeks={monthGrid(data.movements.filter((m) => !m.overdue), ym, data.today)} selected={day} onSelect={setPicked} />
        {day ? (
          <div className="mt-3 rounded-xl border border-line bg-raised px-4 pb-2 pt-3.5" aria-label={`Movimientos del ${dayLabel(day)}`}>
            <h3 className="mb-1 text-[13px] font-bold">{dayLabel(day)}</h3>
            {dayItems.length > 0 ? <ul>{dayItems.map((m, i) => <MovementRow key={i} m={m} navigate={navigate} />)}</ul> : <p className="pb-2 text-[13px] text-ink-muted">Sin movimientos.</p>}
          </div>
        ) : null}
      </section>
      <div aria-label="Lista por semana" className={`flex flex-col gap-3.5 ${view === "lista" ? "" : "sm:hidden"}`}>
        {weeks.map((w) => (
          <section key={w.start} className="rounded-xl border border-line bg-raised px-4 pb-2 pt-3.5" aria-label={weekLabel(w.start, data.today)}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
              <h2 className="text-[13px] font-bold">{weekLabel(w.start, data.today)}</h2>
              <span className="text-xs text-ink-muted">
                entra {clp(w.entra)} · sale {clp(w.sale)} · saldo acumulado {signed(w.saldo)}
              </span>
            </div>
            <ul>{w.items.map((m, i) => <MovementRow key={i} m={m} navigate={navigate} />)}</ul>
          </section>
        ))}
      </div>
      {forecast ? <Pronostico data={forecast} /> : null}
    </div>
  );
}

export function FinanzasCalendarioPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceCalendario);
  const [forecast] = useResource(fetchFinancePronostico);
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar el calendario">
        {(data) => <CalendarioBody data={data} forecast={forecast.kind === "ready" ? forecast.data : null} navigate={navigate} />}
      </ResourceGate>
    </div>
  );
}
