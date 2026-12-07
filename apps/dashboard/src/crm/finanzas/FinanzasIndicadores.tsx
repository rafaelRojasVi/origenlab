/** «Indicadores del mes» (días promedio de cobro, margen real, clientes lentos): the old Resumen's strip, now on top of Movimientos › Cobrar. */
import { formatMoney } from "../money";
import type { ResumenData } from "./financeApi";

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";

export function IndicadoresSection({ data }: { data: ResumenData["indicadores"] }) {
  const { dias_promedio_cobro: dpc, dias_promedio_cobro_count: cnt, margen_mes_pct: margen,
    margen_mes_costo: costo, margen_mes_subtotal: subtotal, clientes_lentos: lentos } = data;
  const dpcDiff = Math.round(dpc - 30);
  return (
    <div
      className="grid grid-cols-3 gap-px bg-line rounded-xl overflow-hidden border border-line"
      aria-label="Indicadores del mes"
    >
      <div className="bg-raised px-4 py-3 flex flex-col gap-1 min-h-[118px]">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Días promedio de cobro</span>
        <span className="text-[24px] font-bold tracking-tight leading-tight">
          {dpc > 0 ? dpc.toFixed(0) : "—"} <small className="text-[12px] font-medium text-ink-muted">días</small>
        </span>
        <span className="text-xs text-ink-muted">
          la ley fija <strong>30</strong>
          {dpc > 0 && dpcDiff > 0 && (
            <> · vamos <strong className="text-bad">{dpcDiff} días tarde</strong></>
          )}
          {cnt > 0 && <> · {cnt} factura{cnt !== 1 ? "s" : ""} pagada{cnt !== 1 ? "s" : ""}</>}
        </span>
      </div>
      <div className="bg-raised px-4 py-3 flex flex-col gap-1 min-h-[118px]">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Margen real del mes</span>
        <span className="text-[24px] font-bold tracking-tight leading-tight">
          {subtotal > 0 ? `${margen.toFixed(0)} %` : "—"} <small className="text-[12px] font-medium text-ink-muted">del mes</small>
        </span>
        {subtotal > 0 && (
          <span className="text-xs text-ink-muted">
            {clp(subtotal)} neto · costo proveedor {clp(costo)}
          </span>
        )}
        <span className="text-[11px] text-ink-faint mt-auto">Costo de proveedor de cada cotización ganada.</span>
      </div>
      <div className="bg-raised px-4 py-3 flex flex-col gap-1 min-h-[118px]">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Clientes que pagan tarde</span>
        {lentos.length === 0 ? (
          <span className="text-xs text-ink-faint mt-2">Sin historial de pagos aún.</span>
        ) : (
          <div className="flex flex-col gap-1.5 text-xs mt-1">
            {lentos.map((c) => (
              <div key={c.org} className="grid grid-cols-[1fr_auto] gap-x-2 items-baseline">
                <strong className="text-[13px] font-semibold">{c.org}</strong>
                <span className="text-warn font-semibold whitespace-nowrap">{c.days} días</span>
                {c.hint && <span className="col-span-2 text-ink-faint">{c.hint}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

