/**
 * «Quién hace qué» — the block on top of every Finanzas tab. Sebastián sees what to transfer and by which
 * day; Tatiana sees the facturas to emit, the IVA to pay and the cobros to chase. One read
 * (`finance/quien.py`) sorts overdue first; each line links to the page where it is acted on.
 */
import { useState } from "react";
import { crmHash, type CrmSection } from "../crmRoute";
import { formatMoney } from "../money";
import { Badge } from "../ui";
import { useResource } from "../useResource";
import { dayLabel } from "./calendarioWeeks";
import { fetchFinanceQuienHaceQue, type QuienItem } from "./financeApi";
import { itemTarget, transferHeadline, vuelveHeadline } from "./quienHaceQue";

type Navigate = (section: CrmSection, id?: string | null) => void;

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const SHOWN = 4;

function Row({ item, navigate }: { item: QuienItem; navigate: Navigate }) {
  const target = itemTarget(item);
  const title = "text-[13px] font-semibold";
  return (
    <li className="flex items-start gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        {target ? (
          <a
            className={`${title} block truncate text-accent underline-offset-2 hover:underline`}
            href={crmHash(target.section, target.id)}
            onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(target.section, target.id); }}
          >
            {item.label}
          </a>
        ) : (
          <span className={`${title} block truncate`}>{item.label}</span>
        )}
        <span className={`text-xs ${item.overdue ? "text-bad" : "text-ink-faint"}`}>
          {item.overdue ? "Atrasado desde el " : item.estimated ? "Estimado " : ""}
          {dayLabel(item.date)}
          {item.detail ? ` · ${item.detail}` : ""}
        </span>
      </div>
      <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums">{clp(item.amount_clp)}</span>
    </li>
  );
}

function Group({ title, note, items, navigate }: { title: string; note?: string | null; items: QuienItem[]; navigate: Navigate }) {
  const [all, setAll] = useState(false);
  const late = items.filter((i) => i.overdue).length;
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <div className="border-t border-line pt-2.5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-xs font-semibold text-ink-muted">{title}</h3>
        {late > 0 ? <Badge tone="bad">{late === 1 ? "1 atrasado" : `${late} atrasados`}</Badge> : null}
      </div>
      {note ? <p className="mt-0.5 text-[13px] font-semibold">{note}</p> : null}
      {items.length > 0 ? (
        <ul>{shown.map((i, n) => <Row key={`${i.kind}-${n}`} item={i} navigate={navigate} />)}</ul>
      ) : null}
      {items.length > SHOWN ? (
        <button type="button" className="mb-1 text-xs font-semibold text-accent underline-offset-2 hover:underline" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Ver menos" : `Ver ${items.length - SHOWN} más`}
        </button>
      ) : null}
    </div>
  );
}

function Person({ name, headline, calm, children }: { name: string; headline?: string | null; calm: boolean; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2.5 px-4 py-3.5" aria-label={`Qué hace ${name}`}>
      <div>
        <h2 className="text-[13px] font-bold">{name}</h2>
        {headline ? <p className="mt-0.5 text-[15px] font-semibold tracking-tight">{headline}</p> : null}
      </div>
      {calm ? <p className="text-[13px] text-ink-muted">Nada pendiente</p> : children}
    </section>
  );
}

export function QuienHaceQue({ navigate }: { navigate: Navigate }) {
  const [state] = useResource(fetchFinanceQuienHaceQue);
  const shell = "grid grid-cols-1 divide-y divide-line rounded-xl border border-line bg-raised md:grid-cols-2 md:divide-x md:divide-y-0";
  if (state.kind === "loading") return <div className={shell} role="status" aria-label="Cargando quién hace qué"><div className="crm-skeleton m-4 h-20 rounded-md" /><div className="crm-skeleton m-4 h-20 rounded-md" /></div>;
  if (state.kind !== "ready") return <p className="rounded-xl border border-line bg-raised px-4 py-3 text-[13px] text-ink-muted">No se pudo cargar «Quién hace qué».</p>;
  const { sebastian: s, tatiana: t, today } = state.data;
  return (
    <div className={shell} role="region" aria-label="Quién hace qué">
      <Person
        name="Sebastián"
        headline={transferHeadline(s, today, clp)}
        calm={s.transferir.length === 0 && s.te_vuelve.length === 0 && s.capital.amount <= 0}
      >
        {s.transferir.length > 0 ? <Group title="Transferir" items={s.transferir} navigate={navigate} /> : null}
        {s.te_vuelve.length > 0 || s.capital.amount > 0 ? (
          <Group title="Te vuelve" note={vuelveHeadline(s.capital, clp)} items={s.te_vuelve} navigate={navigate} />
        ) : null}
      </Person>
      <Person name="Tatiana" calm={t.emitir_factura.length === 0 && t.iva.length === 0 && t.cobrar.length === 0}>
        {t.emitir_factura.length > 0 ? <Group title="Emitir factura" items={t.emitir_factura} navigate={navigate} /> : null}
        {t.iva.length > 0 ? <Group title="Pagar IVA / giros" items={t.iva} navigate={navigate} /> : null}
        {t.cobrar.length > 0 ? <Group title="Cobrar" items={t.cobrar} navigate={navigate} /> : null}
      </Person>
    </div>
  );
}
