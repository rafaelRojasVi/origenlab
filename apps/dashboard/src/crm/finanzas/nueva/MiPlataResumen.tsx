/** «Reparto del mes» under Mi plata, collapsed, and a one-line strip to what is pending today. The rest of the old Hoy lives in Calendario (qué hacer hoy), Ventas (meta, cobro) and Impuestos (contador). */
import { useState } from "react";
import { crmHash, type CrmSection } from "../../crmRoute";
import { formatMoney } from "../../money";
import { Badge, ResourceGate } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceHoy, fetchFinanceReparto } from "../financeApi";
import { plural } from "../hoyFormat";
import { repartoHeadline } from "../repartoHeadline";
import { costKindLabel } from "../ventaFicha";

type Navigate = (section: CrmSection, id?: string | null) => void;
const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const signed = (n: number) => `${n < 0 ? "−" : ""}${clp(Math.abs(n))}`;

/** Asks for the reparto only once the block has been opened. */
function RepartoBody({ month, navigate }: { month: string; navigate: Navigate }) {
  const [state, reload] = useResource(() => fetchFinanceReparto(month), [month]);
  return (
    <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar el reparto">
        {(r) => (
          <>
            <p className="text-[18px] font-semibold tracking-tight" data-testid="reparto-headline">{repartoHeadline(r, clp)} {r.probado ? <span className="block text-[12px] font-normal text-warn">Si todo lo sin dato fuera suyo: a Sebastián {clp(r.sebastian.total)} (capital {clp(r.sebastian.capital)}). Es el tope, no lo probado.</span> : null}</p>
            <div className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-[13px]">
              <span>Entró (cobrado)</span><strong>{clp(r.entro)}</strong>
              <span className="text-ink-muted">IVA de esas ventas (al SII)</span><span className="text-ink-muted">{clp(r.iva)}</span>
              <span>Capital que vuelve a Sebastián{r.probado ? " (si todo lo sin dato fuera suyo)" : ""}</span><span>{clp(r.capital)}</span>
              <span>Reserva de renta</span><span>{clp(r.reserva)}</span>
              <span>Ganancia de lo cobrado</span><span>{signed(r.ganancia)}</span>
              <span>− Gastos del mes</span><span>{clp(r.gastos)}</span>
              <span className="border-t border-line-strong pt-1 font-semibold">= A repartir</span>
              <strong className="border-t border-line-strong pt-1">{signed(r.a_repartir)}</strong>
              <span>Sebastián: capital {r.probado ? "probado " : ""}+ {Math.round(r.split_pct * 100)} %</span><span>{clp(r.probado ? r.probado.sebastian_total : r.sebastian.total)}</span>
              <span>Tatiana: {Math.round((1 - r.split_pct) * 100)} %{r.tatiana.reembolso > 0 ? ` + reembolso ${clp(r.tatiana.reembolso)}` : ""}</span><span>{clp(r.tatiana.total)}</span>
            </div>
            {r.ventas.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-[13px]">
                  <thead><tr className="text-left text-xs text-ink-muted">
                    <th className="py-1.5 pr-3 font-semibold">Venta</th>
                    <th className="px-2 text-right font-semibold">Entró</th>
                    <th className="px-2 text-right font-semibold">Ganancia</th>
                    <th />
                  </tr></thead>
                  <tbody>
                    {r.ventas.map((v) => (
                      <tr key={v.case_id} className="border-t border-line">
                        <td className="py-2 pr-3">
                          <a href={crmHash("fin-casos", v.case_id)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("fin-casos", v.case_id); }} className="font-semibold text-accent hover:underline">
                            {v.org_name ?? "Sin institución"}
                          </a>
                          <span className="block text-xs text-ink-muted">{v.title}</span>
                        </td>
                        <td className="px-2 text-right">{clp(v.entro)}</td>
                        <td className="px-2 text-right font-semibold">{signed(v.ganancia)}</td>
                        <td>{v.cost_kind !== "real" && <Badge tone="warn">{costKindLabel(v.cost_kind)}</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {r.sin_ficha.length > 0 && (
              <ul className="text-[13px] text-ink-muted">
                {r.sin_ficha.map((s, i) => <li key={i}>Sin ficha: factura {s.folio}, {clp(s.amount)} — {s.reason}</li>)}
              </ul>
            )}
            {r.warnings.map((w) => <p key={w} className="text-[13px] font-semibold text-bad">{w}</p>)}
            <p className="text-xs text-ink-faint">
              Solo cuenta lo cobrado en el mes. Cada pago reparte su parte de la venta; los gastos del mes (el arriendo según la regla de socios) se descuentan antes de dividir, y lo que Tatiana o Sebastián pagaron de su bolsillo se les devuelve.
            </p>
          </>
        )}
      </ResourceGate>
  );
}

function RepartoDelMes({ today, navigate }: { today: string; navigate: Navigate }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [opened, setOpened] = useState(false);
  return (
    <details className="rounded-xl border border-line bg-raised" aria-labelledby="reparto-mes" onToggle={(e) => { if (e.currentTarget.open) setOpened(true); }}>
      <summary className="cursor-pointer px-4 py-3 text-[15px] font-bold" id="reparto-mes">Reparto del mes</summary>
      <div className="flex min-w-0 flex-col gap-3 px-4 pb-4">
      <p className="rounded-md border border-warn/40 bg-warn-bg/40 px-3 py-2 text-[12.5px] text-ink">Base: lo cobrado en el mes. El «capital que vuelve a Sebastián» cuenta todo el costo de cada venta cobrada, aunque no esté probado quién lo pagó: es la cuenta «si todo lo sin dato fuera suyo». La deuda con respaldo está arriba.</p>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <input type="month" aria-label="Mes del reparto" className="h-9 rounded-lg border border-line-strong bg-raised px-2 text-sm"
          value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>
      {opened ? <RepartoBody month={month} navigate={navigate} /> : null}
      </div>
    </details>
  );
}



/** One line: how many things wait today, with the link to the place that lists them. */
function Pendientes({ navigate }: { navigate: Navigate }) {
  const [state] = useResource(fetchFinanceHoy);
  if (state.kind !== "ready") return null;
  const d = state.data;
  const parts = [
    d.sebastian.transferir.length ? plural(d.sebastian.transferir.length, "pedido por pagar", "pedidos por pagar") : null,
    d.tatiana.giros.length ? plural(d.tatiana.giros.length, "giro de IVA", "giros de IVA") : null,
    d.tatiana.le_deben.length ? plural(d.tatiana.le_deben.length, "factura por cobrar", "facturas por cobrar") : null,
  ].filter(Boolean);
  return (
    <p className="rounded-lg border border-line bg-canvas-raised px-4 py-2.5 text-[13px] text-ink-muted">
      Pendientes de hoy: {parts.length ? parts.join(" · ") : "nada"}.{" "}
      <a className="font-medium text-accent underline underline-offset-2" href={crmHash("fin-calendario")} onClick={(e) => { e.preventDefault(); navigate("fin-calendario"); }}>Verlos en el Calendario</a>
    </p>
  );
}

export function MiPlataResumen({ navigate, today }: { navigate: Navigate; today: string }) {
  return (
    <section aria-label="Pendientes y reparto del mes" className="mt-6 grid gap-4 [&>*]:min-w-0">
      <Pendientes navigate={navigate} />
      <RepartoDelMes today={today} navigate={navigate} />
    </section>
  );
}
