/** The money equation of Mi plata (Entregado = Ya en gastos + Sin asignar · Te volvió) and the estimate of what is still owed. */
import { Fragment } from "react";
import { Badge } from "../../ui";
import { clp } from "./plataCalc";
import type { MiPlata } from "./plataApi";

function Tile({ label, value, sub, tone, big }: { label: string; value: number; sub?: string; tone?: "bad" | "accent"; big?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-ink-muted">{label}</p>
      <p className={`font-bold tabular-nums leading-tight transition-[color] ${big ? "text-[28px]" : "text-[24px]"} ${tone === "bad" ? "text-bad" : tone === "accent" ? "text-accent-strong" : "text-ink"}`}>{clp(value)}</p>
      {sub ? <p className="text-[12px] text-ink-muted">{sub}</p> : null}
    </div>
  );
}
const Op = ({ c }: { c: string }) => <span aria-hidden="true" className="self-center pb-3 text-[20px] text-ink-faint">{c}</span>;

export function Equation({ data }: { data: MiPlata }) {
  const f = data.figures;
  const pc = data.por_confirmar;
  return (
    <section aria-label="Cuentas de Sebastián" className="flex flex-wrap items-stretch gap-x-6 gap-y-3 rounded-lg border border-line bg-canvas-raised px-5 py-4">
      <Tile big label="Entregado" value={f.entregado} sub={pc.entregas.count ? `+ ${clp(pc.entregas.clp)} sin confirmar: cuenta cuando la confirma otra persona (no quien la anotó)` : data.transfers.some((t) => t.direction === "in" && t.status !== "quitada") ? "todo confirmado" : "todavía no hay entregas"} />
      <Op c="=" />
      <Tile label="Ya en gastos" value={f.separado} />
      <Op c="+" />
      <Tile label="Sin asignar" value={f.por_separar} tone={f.por_separar > 0 ? "accent" : undefined} sub={f.por_separar > 0 ? "falta separarla en compras" : undefined} />
      <span aria-hidden="true" className="mx-1 hidden w-px self-stretch bg-line sm:block" />
      <Tile big label="Te volvió" value={f.te_volvio} sub={pc.pagos.count ? `${pc.pagos.count} pago${pc.pagos.count > 1 ? "s" : ""} por confirmar (${clp(pc.pagos.clp)})` : "pagos ya confirmados"} />
    </section>
  );
}

export function Falta({ data }: { data: MiPlata }) {
  const f = data.falta_entregar;
  const rows: Array<[string, number]> = (f.steps ?? []).map((s) => [s.label, s.amount_clp]);
  return (
    <section aria-label="Ya cobrado, falta entregártelo" className="rounded-lg border border-brand-600/30 bg-brand-50 px-5 py-4">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <p className="text-[12px] text-ink-muted">Ya cobrado, falta entregártelo</p>
          <p className="text-[28px] font-bold leading-tight tabular-nums text-accent-strong">{clp(f.falta_antes)}</p>
          <Badge tone="warn" title="Su parte de lo cobrado hasta hoy, sin descontar los gastos de la empresa ni el PPM.">estimado, antes de gastos de la empresa y PPM</Badge>
        </div>
        <div>
          <p className="text-[12px] text-ink-muted">Después de gastos y PPM</p>
          <p className="text-[22px] font-bold leading-tight tabular-nums text-ink">{clp(f.falta_despues)}</p>
          <Badge tone="warn" title="Lo mismo, descontando los gastos de la empresa y el PPM.">estimado</Badge>
        </div>
        {f.falta_despues < 0 ? <p className="max-w-xs text-[12px] text-ink-muted">Negativo: según lo cobrado, ya se le devolvió de más.</p> : null}
        <details className="ml-auto min-w-[16rem] text-[12px]">
          <summary className="cursor-pointer text-ink-muted underline underline-offset-2">Cómo se calcula</summary>
          <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 tabular-nums">
            {rows.map(([k, v]) => (<Fragment key={k}><dt className="text-ink-muted">{k}</dt><dd className="text-right text-ink">{clp(v)}</dd></Fragment>))}
          </dl>
        </details>
      </div>
      {f.warnings.length ? <ul className="mt-2 space-y-0.5 text-[12px] text-warn">{f.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
    </section>
  );
}

export function TatianaStrip({ data, onFalta }: { data: MiPlata; onFalta?: () => void }) {
  const t = data.tatiana;
  return (
    <p className="text-[13px] text-ink-muted">
      <b className="text-ink">Tatiana</b>: le corresponde {clp(t.corresponde)} · retiros {clp(t.retiros)} · queda {clp(t.queda)}
      {t.corresponde < 0 ? <span className="block text-[12px]">Negativo quiere decir que su mitad de la ganancia todavía no alcanza a cubrir los gastos de la empresa; no es plata que ella deba. {onFalta ? <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={onFalta}>Asignar las compras sin dato</button> : null}</span> : null}
    </p>
  );
}
