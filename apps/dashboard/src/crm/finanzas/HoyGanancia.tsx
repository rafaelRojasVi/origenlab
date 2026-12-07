/**
 * «Ganancia del mes»: is the business doing well? The sum of the fichas of the sales won this month (`ganancia_mes`
 * in hoy.py: sale minus cost minus the renta reserve, as every ficha says), with the real/estimated split in words,
 * one bar for how much of what was sold stays, and the per-sale rows behind a disclosure. A sale with no cost is
 * listed apart and is not in the sum.
 */
import { Badge } from "../ui";
import type { HoyData } from "./financeApi";
import { clp, plural } from "./hoyFormat";

export function GananciaTile({ g }: { g: HoyData["money"]["ganancia"] }) {
  if (g.rows.length === 0 && g.sin_costo.length === 0) return null;
  const approx = g.estimado_net !== 0 ? "≈ " : "";
  const stays = Math.max(0, Math.min(100, g.pct));
  return (
    <section className="mx-[18px] mt-3.5 rounded-lg border border-line bg-canvas-sunken px-3 py-2.5" aria-labelledby="hoy-ganancia">
      <p id="hoy-ganancia" className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-[13px] font-semibold text-ink">Ganancia del mes</span>
        <b className={`text-[20px] font-bold leading-none tracking-tight tabular-nums ${g.ganancia_net < 0 ? "text-bad" : "text-ink"}`}>{approx}{clp(g.ganancia_net)}</b>
        {g.rows.length ? <span className="text-xs text-ink-muted">({g.pct} % de lo vendido{g.sin_costo.length ? " con costo conocido" : ""})</span> : null}
      </p>
      {g.rows.length ? (
        <>
          <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
            <i className="block h-full bg-brand-600" style={{ width: `${stays}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-ink-muted">
            <b className="font-semibold text-ink">{clp(g.real_net)}</b> con costo real · <b className="font-semibold text-ink">{clp(g.estimado_net)}</b> con costo estimado
          </p>
        </>
      ) : <p className="mt-1 text-xs text-ink-muted">Ninguna venta del mes tiene costo todavía.</p>}
      {g.sin_costo.length ? (
        <p className="mt-1 text-xs text-ink-muted">{plural(g.sin_costo.length, "venta", "ventas")} sin costo, no entra{g.sin_costo.length === 1 ? "" : "n"} en la suma.</p>
      ) : null}
      <details className="mt-1 text-[12.5px]">
        <summary className="flex min-h-8 cursor-pointer items-center font-semibold text-accent">Ver ganancia por venta</summary>
        <table className="mt-1 w-full border-collapse">
          <caption className="sr-only">Ganancia de cada venta ganada este mes, en pesos netos</caption>
          <thead>
            <tr className="text-left text-[11.5px] font-semibold text-ink-muted">
              <th scope="col" className="py-1 pr-2 font-semibold">Venta</th>
              <th scope="col" className="py-1 pr-2 text-right font-semibold">Vendido</th>
              <th scope="col" className="py-1 pr-2 text-right font-semibold">Costo</th>
              <th scope="col" className="py-1 text-right font-semibold">Ganancia</th>
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r) => (
              <tr key={r.case_id} className="border-t border-line align-top">
                <td className="min-w-0 py-1.5 pr-2">{r.label}{r.kind === "estimado" ? <> <Badge tone="warn" glyph={false}>≈ Estimado</Badge></> : null}</td>
                <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{clp(r.venta_net)}</td>
                <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{clp(r.costo_net)}</td>
                <td className={`whitespace-nowrap py-1.5 text-right font-semibold tabular-nums ${r.ganancia_net < 0 ? "text-bad" : "text-ink"}`}>{clp(r.ganancia_net)}</td>
              </tr>
            ))}
            {g.sin_costo.map((r) => (
              <tr key={r.case_id} className="border-t border-line align-top text-ink-muted">
                <td className="py-1.5 pr-2">{r.label}</td>
                <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{clp(r.venta_net)}</td>
                <td colSpan={2} className="py-1.5 text-right">sin costo, no entra en la suma</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
