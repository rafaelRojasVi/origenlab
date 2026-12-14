/**
 * «Hoy» — Finanzas › Hoy (spec 2026-12-07): the data's freshness, the money (90-day cash line, the month's
 * goal), what each partner does today, and the contador's review. One read, `GET /v2/workspace/finance/hoy`;
 * every headline is the exact sum of the items under it (`finance/hoy.py`).
 */
import type { CrmSection } from "../crmRoute";
import { Badge, ResourceGate, Skeleton } from "../ui";
import { useResource } from "../useResource";
import { fetchFinanceHoy, type HoyData } from "./financeApi";
import { longDate, readLabel } from "./hoyFormat";
import { ContadorPanel } from "./HoyContador";
import { SebastianColumn, TatianaColumn } from "./HoyColumns";
import { CashPanel, GoalPanel } from "./HoyMoney";
import { FinanzasHeader } from "./FinanzasTabs";

type Navigate = (section: CrmSection, id?: string | null) => void;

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

function Body({ data, reload, patch, navigate }: { data: HoyData; reload: () => void; patch: (change: (d: HoyData) => HoyData) => void; navigate: Navigate }) {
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

export function FinanzasHoyPage({ navigate }: { navigate: Navigate }) {
  const [state, reload, refreshing, patch] = useResource(fetchFinanceHoy);
  return (
    <div className="pb-10">
      <FinanzasHeader active="fin-hoy" navigate={navigate} count={state.kind === "ready" ? state.data.pending_count : undefined} refreshing={refreshing} />
      <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={6} cards /></div>} errorTitle="No se pudo cargar Hoy">
        {(data) => <Body data={data} reload={reload} patch={patch} navigate={navigate} />}
      </ResourceGate>
    </div>
  );
}
