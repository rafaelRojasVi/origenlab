/** «Resumen» under Mi plata: the month's share-out, the 90-day cash line and goal, what each partner does today, and the contador's review. Moved from the old Hoy and Contabilidad pages; same reads. */
import { useState } from "react";
import { crmHash, type CrmSection } from "../../crmRoute";
import { formatMoney } from "../../money";
import { Badge, ResourceGate, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceHoy, fetchFinanceReparto, fetchFinanceResumen, type HoyData } from "../financeApi";
import { IndicadoresSection } from "../FinanzasIndicadores";
import { longDate, readLabel } from "../hoyFormat";
import { ContadorPanel } from "../HoyContador";
import { SebastianColumn, TatianaColumn } from "../HoyColumns";
import { CashPanel, GoalPanel } from "../HoyMoney";
import { repartoHeadline } from "../repartoHeadline";
import { costKindLabel } from "../ventaFicha";

type Navigate = (section: CrmSection, id?: string | null) => void;
const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const signed = (n: number) => `${n < 0 ? "−" : ""}${clp(Math.abs(n))}`;

const SOURCE_INFO: Record<HoyData["sources"][number]["key"], { name: string; what: string }> = {
  sii: { name: "SII", what: "Compras, ventas y giros. Las facturas emitidas, el IVA y los giros salen de aquí." },
  banco: { name: "Banco", what: "Hoy los pagos y cobros se marcan a mano. Nadie puede comprobar que la plata llegó o salió." },
  dhl: { name: "DHL", what: "Los fletes y llegadas de las importaciones se anotan a mano. Los gastos de importación son estimados." },
};

function Freshness({ sources, today }: { sources: HoyData["sources"]; today: string }) {
  const text = (s: HoyData["sources"][number]) => (s.connected ? `leído ${readLabel(s.read_at, today)}` : "sin conectar");
  return (
    <details className="group mt-4 rounded-lg border border-line bg-canvas-raised">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3.5 gap-y-1.5 px-3.5 py-2.5 text-[12.5px] [&::-webkit-details-marker]:hidden">
        <span className="text-[13px] font-bold text-ink">Datos al día</span>
        {sources.map((s) => <Badge key={s.key} tone={s.connected ? "good" : "bad"}>{SOURCE_INFO[s.key].name} · {text(s)}</Badge>)}
        <span aria-hidden="true" className="ml-auto text-ink-faint transition-transform group-open:rotate-180">▾</span>
      </summary>
      <div className="grid border-t border-line min-[900px]:grid-cols-3">
        {sources.map((s) => (
          <div key={s.key} className="grid gap-0.5 border-t border-line px-3.5 py-3 first:border-t-0 min-[900px]:border-l min-[900px]:border-t-0 min-[900px]:first:border-l-0">
            <p className="flex flex-wrap items-center gap-2 font-bold text-ink">{SOURCE_INFO[s.key].name} <Badge tone={s.connected ? "good" : "bad"}>{s.connected ? "Conectado" : "No conectado"}</Badge></p>
            <p className="text-[12.5px] text-ink-muted"><b className="text-ink">{s.connected ? `Leído ${readLabel(s.read_at, today)}.` : "Sin lectura."}</b> {SOURCE_INFO[s.key].what}</p>
          </div>
        ))}
      </div>
      <p className="rounded-b-lg border-t border-line bg-canvas-sunken px-3.5 py-2.5 text-[12.5px] text-ink">
        <b>Qué significa:</b> mientras el banco no esté conectado, «pagado» y «cobrado» son marcas hechas a mano. Los números con ≈ son estimados y nunca se suman a los confirmados sin decirlo.
      </p>
    </details>
  );
}

function HoyBody({ data, reload, patch, navigate }: { data: HoyData; reload: () => void; patch: (change: (d: HoyData) => HoyData) => void; navigate: Navigate }) {
  const sii = data.sources[0];
  return (
    <>
      <Freshness sources={data.sources} today={data.today} />
      <div className="mt-6 grid gap-4 min-[1000px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" role="region" aria-label="Resumen de plata">
        <CashPanel money={data.money} today={data.today} />
        <GoalPanel money={data.money} />
      </div>
      <div className="mb-3 mt-7 flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[15px] font-bold text-ink">Qué hacer hoy</h2>
        <span className="text-[13px] text-ink-muted">{longDate(data.today)} · lo más urgente primero</span>
      </div>
      <div className="grid items-start gap-4 min-[1000px]:grid-cols-2">
        <SebastianColumn data={data.sebastian} today={data.today} navigate={navigate} reload={reload} patch={patch} />
        <TatianaColumn data={data.tatiana} today={data.today} sii={sii} navigate={navigate} reload={reload} patch={patch} />
      </div>
      <ContadorPanel data={data.contador} today={data.today} navigate={navigate} />
    </>
  );
}

function RepartoDelMes({ today, navigate }: { today: string; navigate: Navigate }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [state, reload] = useResource(() => fetchFinanceReparto(month), [month]);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-raised px-4 pb-4 pt-3.5" aria-labelledby="reparto-mes">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="reparto-mes" className="text-[15px] font-bold">Reparto del mes</h2>
        <input type="month" aria-label="Mes del reparto" className="h-9 rounded-lg border border-line-strong bg-raised px-2 text-sm"
          value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>
      <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar el reparto">
        {(r) => (
          <>
            <p className="text-[18px] font-semibold tracking-tight" data-testid="reparto-headline">{repartoHeadline(r, clp)}</p>
            <div className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-[13px]">
              <span>Entró (cobrado)</span><strong>{clp(r.entro)}</strong>
              <span className="text-ink-muted">IVA de esas ventas (al SII)</span><span className="text-ink-muted">{clp(r.iva)}</span>
              <span>Capital que vuelve a Sebastián</span><span>{clp(r.capital)}</span>
              <span>Reserva de renta</span><span>{clp(r.reserva)}</span>
              <span>Ganancia de lo cobrado</span><span>{signed(r.ganancia)}</span>
              <span>− Gastos del mes</span><span>{clp(r.gastos)}</span>
              <span className="border-t border-line-strong pt-1 font-semibold">= A repartir</span>
              <strong className="border-t border-line-strong pt-1">{signed(r.a_repartir)}</strong>
              <span>Sebastián: capital + {Math.round(r.split_pct * 100)} %</span><span>{clp(r.sebastian.total)}</span>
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
    </section>
  );
}


function Indicadores() {
  const [state, reload] = useResource(fetchFinanceResumen);
  return <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={2} />} errorTitle="No se pudieron cargar los indicadores del mes">{(d) => <IndicadoresSection data={d.indicadores} />}</ResourceGate>;
}

export function MiPlataResumen({ navigate, today }: { navigate: Navigate; today: string }) {
  const [state, reload, , patch] = useResource(fetchFinanceHoy);
  return (
    <section aria-label="Resumen y qué hacer hoy" className="mt-8">
      <h2 className="text-[18px] font-bold tracking-tight text-ink">Resumen y qué hacer hoy</h2>
      <ResourceGate state={state} reload={reload} skeleton={<div className="mt-4"><Skeleton rows={4} cards /></div>} errorTitle="No se pudo cargar el resumen">
        {(data) => <HoyBody data={data} reload={reload} patch={patch} navigate={navigate} />}
      </ResourceGate>
      <div className="mt-6"><Indicadores /></div>
      <div className="mt-6"><RepartoDelMes today={today} navigate={navigate} /></div>
    </section>
  );
}
