/** «Renta de abril»: two scenarios, both «por confirmar con los socios». Folded closed. */
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import type { PanelSnapshot } from "../snapshot/types";

function Escenario({ titulo, base, impuesto }: { titulo: string; base: number; impuesto: number }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2.5 text-[13px]">
      <b className="text-ink">{titulo}</b>
      <dl className="mt-1.5 space-y-1">
        <div className="flex justify-between gap-3"><dt className="text-ink-muted">Base</dt><dd><Monto clp={base} estimado base="neto" /></dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-muted">Impuesto aproximado</dt><dd className="text-[17px] font-bold"><Monto clp={impuesto} estimado base="neto" /></dd></div>
      </dl>
    </div>
  );
}

export function Renta({ S }: { S: PanelSnapshot }) {
  const r = S.impuestos.renta_at2027;
  return (
    <Plegable titulo="Renta de abril: dos resultados posibles" className="rounded-lg border border-line bg-canvas-raised px-3 py-2.5">
      <div className="space-y-2.5 pt-2">
        {r ? (
          <>
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-[13px] font-semibold text-ink">Impuesto de renta de la empresa (abril), aproximado</h3><EstBadge kind="estimado">por confirmar con los socios</EstBadge></div>
            <p className="text-[13px] text-ink-muted">Depende de si se descuentan los pagos de diciembre de Sebastián. Hoy hay dos resultados posibles:</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Escenario titulo="Si los pagos de diciembre se descuentan" base={r.base_si_pagos_dic_se_deducen} impuesto={r.impuesto_aprox} />
              <Escenario titulo="Si no se descuentan" base={r.base_si_no} impuesto={r.impuesto_aprox_si_no} />
            </div>
            <Fuente>{`${r.fuente}${S.impuestos.regimen ? `. Régimen según los datos: ${S.impuestos.regimen}` : ""}`}</Fuente>
          </>
        ) : <p className="text-[13px] text-ink-muted">Todavía no hay una estimación del impuesto de renta.</p>}
      </div>
    </Plegable>
  );
}
