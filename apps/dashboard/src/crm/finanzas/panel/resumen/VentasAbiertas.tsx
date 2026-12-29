/**
 * «Ventas abiertas»: one compact line per open sale (client, how much is collected, what each partner
 * still gets when the rest is collected). The whole sale lives in Ventas: a row goes there with `ir()`.
 */
import type { CSSProperties } from "react";
import { crmHash } from "../../../crmRoute";
import { Monto, moneyText } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { pctCobrado } from "../snapshot/pct";
import { quien, ventasAbiertas } from "./resumenView";

const COLS = "grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(5.5rem,.7fr)_minmax(5.5rem,.7fr)] items-center gap-x-4 px-3";

export function VentasAbiertas() {
  const { S, ir } = usePanel();
  const V = ventasAbiertas(S);
  const falta = V.reduce((s, v) => s + v.por_cobrar_con_iva, 0);
  return (
    <section aria-labelledby="rs-ventas" className="crm-rise mt-4" style={{ "--i": 5 } as CSSProperties}>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <h2 id="rs-ventas" className="text-[13px] font-semibold text-ink">Ventas abiertas</h2>
        <span className="text-xs text-ink-faint">
          {V.length} ventas · faltan por cobrar <Monto clp={falta} base="con_iva" /> · «por venir» = lo que cada uno recibe (neto) al cobrar el resto
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border border-line bg-canvas-raised">
        <div aria-hidden="true" className={`${COLS} border-b border-line bg-canvas-sunken py-1.5 text-[12px] font-semibold text-ink-muted`}>
          <span>Venta</span>
          <span>Cobrado</span>
          <span className="text-right">Tatiana por venir</span>
          <span className="text-right">Sebastián por venir</span>
        </div>
        <ul className="divide-y divide-line">
          {V.map((v, i) => {
            const pct = pctCobrado(v);
            const T = v.por_socio.tatiana;
            const B = v.por_socio.sebastian;
            return (
              <li key={v.caso_id}>
                <a
                  href={crmHash("fn-ventas", v.caso_id)}
                  onClick={(e) => {
                    e.preventDefault();
                    ir("ventas", v.caso_id);
                  }}
                  title={`Cobrado desde el 1 de diciembre: ${moneyText(v.cobrado_en_dic_con_iva)} de ${moneyText(v.venta.total_con_iva)} con IVA`}
                  aria-label={`${quien(v.cliente)}: ${pct} % cobrado; por venir, Tatiana y Sebastián, neto`}
                  className={`${COLS} min-h-[28px] py-0.5 text-[13px] text-ink hover:bg-canvas-sunken focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600`}
                >
                  <span className="min-w-0 truncate font-semibold">{quien(v.cliente)}</span>
                  <span className="flex items-center gap-2 text-xs text-ink-muted">
                    <span aria-hidden="true" className="hidden h-2 min-w-8 flex-1 overflow-hidden rounded bg-line sm:block">
                      <span className="crm-grow-x block h-full rounded bg-brand-600" style={{ width: `${pct}%`, "--i": Math.min(i, 8) } as CSSProperties} />
                    </span>
                    <b className="w-10 text-right font-semibold tabular-nums text-ink">{pct} %</b>
                  </span>
                  <b className="text-right font-semibold"><Monto clp={T.con_el_saldo} estimado={T.estimado} /></b>
                  <b className="text-right font-semibold"><Monto clp={B.con_el_saldo} estimado={B.estimado} /></b>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
