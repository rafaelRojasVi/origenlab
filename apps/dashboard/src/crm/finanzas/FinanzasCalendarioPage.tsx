/**
 * «Calendario» — Finanzas fourth tab: when each cobro and pago is expected, week by week.
 *
 * Answer first: how much comes in, how much goes out, and what is already overdue. Each week shows its
 * entra / sale / saldo acumulado and the movements under it. The dates come from the case's payment terms
 * (`PaymentTermsSelect`) and the factura rule, in the API (`finance/calendario.py`); «estimado» marks a
 * date that rests on an assumption (a delivery day nobody entered, a factura not yet issued).
 */
import { crmHash, type CrmSection } from "../crmRoute";
import { formatMoney } from "../money";
import { ResourceGate } from "../ui";
import { useResource } from "../useResource";
import { capitalHeadline, dayLabel, groupByWeek, monthLabel, weekLabel } from "./calendarioWeeks";
import {
  fetchFinanceCalendario,
  fetchFinancePronostico,
  type CalendarioData,
  type CalendarMovement,
  type PronosticoData,
} from "./financeApi";
import { FinanzasTabs } from "./FinanzasTabs";

type Navigate = (section: CrmSection, id?: string | null) => void;

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const KIND_LABEL: Record<CalendarMovement["kind"], string> = {
  factura: "Cobro de factura",
  anticipo: "Anticipo 50 %",
  saldo: "Saldo 50 %",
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
            className="block truncate text-[13px] font-semibold text-accent underline-offset-2 hover:underline"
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
          {m.estimated ? " · estimado" : ""}
        </span>
      </div>
      <span className={`whitespace-nowrap text-[14px] font-semibold ${entra ? "" : "text-ink-muted"}`}>
        {entra ? "+" : "−"}{clp(m.amount_clp)}
      </span>
    </li>
  );
}

function Summary({ totals }: { totals: CalendarioData["totals"] }) {
  return (
    <p className="text-[13px] text-ink-muted">
      En los próximos 120 días entrarían <strong className="text-ink">{clp(totals.entra)}</strong> y saldrían{" "}
      <strong className="text-ink">{clp(totals.sale)}</strong>
      {totals.sale_atrasado > 0 ? <> (atrasado: {clp(totals.sale_atrasado)})</> : null}, de los cuales{" "}
      <strong className="text-ink">{clp(totals.iva)}</strong> son IVA al SII. Montos con IVA; atrasado incluido.
    </p>
  );
}

/** «Pronóstico por mes»: four months, and the capital Sebastián has to put up (`finance/calendario.py`). */
function Pronostico({ data }: { data: PronosticoData }) {
  return (
    <section className="rounded-xl border border-line bg-raised px-4 pb-3 pt-3.5" aria-labelledby="cal-pronostico">
      <h2 id="cal-pronostico" className="text-[13px] font-bold">Pronóstico por mes</h2>
      <p className="mb-2 mt-1 text-[14px] font-semibold">{capitalHeadline(data.capital, clp)}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-right text-[12px]">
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
                <td className="py-1.5 text-left capitalize">{monthLabel(m.month)}</td>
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

export function FinanzasCalendarioPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceCalendario);
  const [forecast] = useResource(fetchFinancePronostico);
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[17px] font-semibold tracking-tight">Finanzas</h1>
        <FinanzasTabs active="fin-calendario" navigate={navigate} />
      </div>
      <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar el calendario">
        {(data) => {
          const { overdue, overdueNet, weeks } = groupByWeek(data.movements);
          return (
            <div className="flex flex-col gap-3.5">
              <Summary totals={data.totals} />
              {forecast.kind === "ready" ? <Pronostico data={forecast.data} /> : null}
              {data.movements.length === 0 ? (
                <p className="rounded-xl border border-line bg-raised px-4 py-6 text-center text-[13px] text-ink-muted">
                  No hay cobros ni pagos esperados.
                </p>
              ) : null}
              {overdue.length > 0 ? (
                <section className="rounded-xl border border-line bg-raised px-4 pb-2 pt-3.5" aria-labelledby="cal-atrasado">
                  <div className="mb-1 flex items-baseline justify-between gap-3">
                    <h2 id="cal-atrasado" className="text-[13px] font-bold">Atrasado</h2>
                    <span className="text-xs text-ink-muted">Neto {overdueNet < 0 ? "−" : ""}{clp(Math.abs(overdueNet))}</span>
                  </div>
                  <ul>{overdue.map((m, i) => <MovementRow key={i} m={m} navigate={navigate} />)}</ul>
                </section>
              ) : null}
              {weeks.map((w) => (
                <section key={w.start} className="rounded-xl border border-line bg-raised px-4 pb-2 pt-3.5" aria-label={weekLabel(w.start, data.today)}>
                  <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                    <h2 className="text-[13px] font-bold">{weekLabel(w.start, data.today)}</h2>
                    <span className="text-xs text-ink-muted">
                      entra {clp(w.entra)} · sale {clp(w.sale)} · saldo acumulado {w.saldo < 0 ? "−" : ""}{clp(Math.abs(w.saldo))}
                    </span>
                  </div>
                  <ul>{w.items.map((m, i) => <MovementRow key={i} m={m} navigate={navigate} />)}</ul>
                </section>
              ))}
            </div>
          );
        }}
      </ResourceGate>
    </div>
  );
}
