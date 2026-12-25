/**
 * «Cómo queda»: the figures before → after of the registration being typed, for both partners, the sale's
 * percent collected and the company cash. Every number comes from calling the model on a COPY (`previsualizar`).
 */
import { useMemo, type ReactNode } from "react";
import { Monto, moneyText } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { EstBadge } from "../kit/EstBadge";
import type { PanelSnapshot } from "../snapshot/types";
import { previsualizar, REGLA, type Form } from "./modelo";

function Fila({ punto, quien, titulo, children }: { punto?: string; quien: string; titulo: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 border-t border-line px-3 py-2 first:border-t-0">
      <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">{punto ? <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${punto}`} /> : null}{quien}</span>
      <div className="min-w-0">
        <p className="text-xs text-ink-muted">{titulo}</p>
        {children}
      </div>
    </div>
  );
}

function Cambio({ antes, despues, estimado, formato }: { antes: number; despues: number; estimado: boolean; formato?: (n: number) => string }) {
  const igual = antes === despues;
  const f = formato ?? ((n: number) => moneyText(n, { estimado }));
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
      <span className="text-[13px] text-ink-muted">{f(antes)}</span>
      <span aria-hidden="true" className="text-ink-faint">→</span>
      <b className={`text-[15px] ${igual ? "font-semibold text-ink-muted" : "text-ink"}`}>{formato ? f(despues) : <Monto clp={despues} estimado={estimado} contar />}</b>
      <span className="text-xs font-semibold text-ink-muted">{igual ? "sin cambio" : `${despues > antes ? "+" : "−"} ${f(Math.abs(despues - antes))}`}</span>
    </p>
  );
}

const pct = (n: number) => `${(Math.round(n * 10) / 10).toString().replace(".", ",")} %`;

export function ComoQueda({ S, f }: { S: PanelSnapshot; f: Form }) {
  const { antes: a, despues: b, calc } = useMemo(() => previsualizar(S, f), [S, f]);
  const cobro = f.tipo === "cobro" || f.tipo === "factoring";
  const T = S.socios.tatiana.queda_hoy.estimado;
  const mala = f.monto > 0 && calc.noCalc && !/^elige/.test(calc.noCalc) ? calc.noCalc : null;
  const sinCalculo = (t: string) => <p className="text-xs font-semibold text-warn">no se puede calcular: {t}</p>;
  return (
    <section aria-label="Cómo queda" aria-live="polite" className="rounded-lg border border-line-strong bg-canvas-raised">
      <div className="flex justify-between gap-3 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted"><span>Cómo queda</span><span>antes → después</span></div>
      <Fila punto="bg-person-t" quien="Tatiana" titulo="Su mitad cobrada − su adelanto (neto)">
        <Cambio antes={a.T} despues={b.T} estimado={T} />
        {mala && cobro ? sinCalculo(mala) : null}
        {calc.gasto ? <p className="text-xs text-ink-muted">La ganancia a repartir baja {moneyText(calc.gasto.base, { base: "neto" })}: {moneyText(calc.gasto.t)} a cada socio. <EstBadge kind="estimado">por confirmar con los socios</EstBadge></p> : null}
        <p className="text-xs text-ink-muted">{b.T < 0 ? <>Hoy va adelantada en {moneyText(-b.T, { estimado: true })}.</> : <>Le quedan por recibir {moneyText(b.T, { estimado: true })}.</>}</p>
        <p className="text-xs text-ink-muted">Con el saldo por cobrar de las ventas: {moneyText(a.Tc, { estimado: true })} → <b className="tabular-nums text-ink">{moneyText(b.Tc, { estimado: true })}</b></p>
      </Fila>
      <Fila punto="bg-person-s" quien="Sebastián" titulo="Lo que puso − lo que le volvió (capital)">
        <Cambio antes={a.B} despues={b.B} estimado={false} />
        <p className="text-xs text-ink-muted">Su mitad ya cobrada, aparte (neto): {moneyText(a.BM, { estimado: true })} → <b className="tabular-nums text-ink">{moneyText(b.BM, { estimado: true })}</b></p>
        {cobro && calc.vend && calc.capital != null ? <p className="text-xs text-ink-muted">De este cobro quedan en caja para él: capital {moneyText(calc.capital, { estimado: !!calc.est, base: "neto" })} + su mitad {moneyText(calc.sebHalf ?? 0, { estimado: !!calc.est, base: "neto" })}. Se le manda con una devolución.</p> : null}
      </Fila>
      {cobro ? (
        <Fila quien="La venta" titulo={a.pct == null ? "Cobrado de la venta" : `Cobrado de ${calc.vend?.cliente ?? S.ventas.find((v) => v.caso_id === f.ventaId)?.cliente ?? "la venta"} (con IVA)`}>
          {a.pct == null || b.pct == null ? <p className="text-xs text-ink-muted">Elige la venta para ver el porcentaje cobrado.</p> : (
            <>
              <Cambio antes={a.pct} despues={b.pct} estimado={false} formato={pct} />
              {mala ? sinCalculo(mala) : <p className="text-xs text-ink-muted">Cobrado {moneyText(b.cob, { base: "con_iva" })} · le falta cobrar {moneyText(b.falta, { base: "con_iva" })}</p>}
              {calc.D != null && !mala ? <p className="text-xs text-ink-muted">Descuento del financiamiento {moneyText(calc.D)} ({calc.sal ? ((calc.D / calc.sal) * 100).toFixed(1).replace(".", ",") : "0"} %, sin IVA): costo de esta venta, mitad para cada socio. <EstBadge kind="estimado">por confirmar con los socios</EstBadge></p> : null}
            </>
          )}
        </Fila>
      ) : null}
      {calc.ef.caja ? (
        <Fila quien="Caja" titulo="Caja de la empresa (con IVA)">
          <p className="flex flex-wrap items-baseline gap-x-2 tabular-nums"><b className="text-[15px] text-ink">{calc.ef.caja > 0 ? "+" : "−"} {moneyText(Math.abs(calc.ef.caja))}</b><span className="text-xs font-semibold text-ink-muted">{calc.ef.caja > 0 ? "entra" : "sale"} hoy</span></p>
        </Fila>
      ) : null}
      <div className="border-t border-line px-3 py-2 text-[11px] text-ink-muted">
        <p><b className="font-semibold">Regla aplicada:</b> {REGLA[f.tipo]}</p>
        <Plegable titulo="Cómo se calculó">
          <p>Tatiana: lo ganado − lo que retiró. Sebastián: lo que puso − lo que le volvió; su mitad de la ganancia va aparte.</p>
        </Plegable>
      </div>
    </section>
  );
}
