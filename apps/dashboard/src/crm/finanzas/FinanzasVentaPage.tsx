/**
 * «Ficha de la venta» — what one won sale really leaves and who gets what (`finance/venta.py`).
 * Answer first: the profit and the split, then the math, then the IVA, then the dated steps.
 */
import { type CrmSection } from "../crmRoute";
import { formatMoney } from "../money";
import { Badge, EmptyState, ResourceGate, fmtDate } from "../ui";
import { useResource } from "../useResource";
import { fetchFinanceVenta, type VentaFicha } from "./financeApi";
import { FinanzasTabs } from "./FinanzasTabs";
import { QuienHaceQue } from "./QuienHaceQue";
import { costKindLabel, ivaLine, ventaHeadline, ventaMath } from "./ventaFicha";

type Navigate = (section: CrmSection, id?: string | null) => void;

export const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";

function Ficha({ f }: { f: VentaFicha }) {
  return (
    <div className="flex flex-col gap-3.5">
      <div>
        <h2 className="text-[15px] font-bold">{f.org_name ?? "Sin institución"} · {f.title}</h2>
        <p className="text-[13px] text-ink-muted">Ganada el {fmtDate(f.closed_on)}</p>
      </div>
      <p className="rounded-xl border border-line bg-raised px-4 py-3 text-[18px] font-semibold tracking-tight" data-testid="venta-headline">
        {ventaHeadline(f, clp)}
      </p>
      <section className="rounded-xl border border-line bg-raised px-4 py-3" aria-label="La cuenta">
        <dl className="flex flex-col gap-1 text-[14px]">
          {ventaMath(f, clp).map((l) => (
            <div key={l.label} className={`flex justify-between gap-3 ${l.strong ? "border-t border-line pt-1.5 font-bold" : ""}`}>
              <dt>{l.label}</dt>
              <dd>{l.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-[13px]" data-testid="venta-iva">{ivaLine(f, clp)}</p>
        <p className="mt-1 text-xs text-ink-faint">
          El IVA no es ganancia. Sebastián recupera lo que pagó a proveedores y se lleva el {Math.round(f.split_pct * 100)} % de la ganancia;
          Tatiana el resto.
        </p>
      </section>
      <section className="rounded-xl border border-line bg-raised px-4 py-3" aria-label="Costo">
        <h3 className="mb-1.5 flex items-center gap-2 text-[13px] font-bold">Costo <Badge tone={f.cost.kind === "real" ? "good" : "warn"}>{costKindLabel(f.cost.kind)}</Badge></h3>
        {f.cost.lines.length === 0 ? <p className="text-[13px] text-ink-muted">Sin costo de proveedor registrado.</p> : (
          <ul className="flex flex-col gap-1 text-[13px]">
            {f.cost.lines.map((l, i) => (
              <li key={`${l.supplier}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                <span>{l.source ?? l.supplier}{l.paid_on ? ` · pagado ${fmtDate(l.paid_on)}` : ""}{l.received_on ? ` · llegó ${fmtDate(l.received_on)}` : ""}</span>
                <span>{clp(l.total)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="rounded-xl border border-line bg-raised px-4 py-3" aria-label="Cobro">
        <p className="text-[13px]">Cobrado {clp(f.cobrado)}{f.por_cobrar !== null ? ` · por cobrar ${clp(Math.max(f.por_cobrar, 0))}` : ""}</p>
      </section>
      <section className="rounded-xl border border-line bg-raised px-4 py-3" aria-label="Línea de tiempo">
        <h3 className="mb-1.5 text-[13px] font-bold">Línea de tiempo</h3>
        <ol className="flex flex-col gap-1 text-[13px]" data-testid="venta-timeline">
          {f.timeline.map((s, i) => (
            <li key={`${s.date}-${i}`} className={`flex flex-wrap gap-x-3 ${s.estimated ? "text-ink-muted italic" : ""}`}>
              <span className="w-28 shrink-0">{fmtDate(s.date)}</span>
              <span>{s.label}{s.amount != null ? ` ${clp(s.amount)}` : ""}{s.estimated ? " (estimado)" : ""}</span>
            </li>
          ))}
        </ol>
      </section>
      {f.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 text-[13px] text-warn" aria-label="Avisos" data-testid="venta-warnings">
          {f.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </div>
  );
}

export function FinanzasVentaPage({ id, navigate }: { id: string | null; navigate: Navigate }) {
  const [state, reload] = useResource(() => (id ? fetchFinanceVenta(id) : Promise.reject(new Error("sin caso"))), [id]);
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[17px] font-semibold tracking-tight">Ficha de la venta</h1>
        <FinanzasTabs active="fin-contabilidad" navigate={navigate} />
      </div>
      <QuienHaceQue navigate={navigate} />
      {id === null ? <EmptyState title="Falta el caso">Abre la ficha desde una venta ganada.</EmptyState> : (
        <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar la ficha (¿la venta ya está ganada?)">
          {(f) => <Ficha f={f} />}
        </ResourceGate>
      )}
    </div>
  );
}
