/**
 * «Reparto del mes» and «En qué se fue, por venta»: where the money collected since the accounts' start went — IVA and PPM to the SII, each
 * partner's half, the capital that goes back — under the same rule as the two cards at the top. The API computes every figure; both blocks
 * are folded closed. A sale with no cost is listed apart (nothing is split until its cost is known).
 */
import { useMemo, useState } from "react";
import { SelectInput } from "../../../ui";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Monto } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { usePanel } from "../shell/store";
import type { RepartoFila } from "../snapshot/types";
import { quien } from "./resumenView";

const mesTexto = (m: string) => new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric" }).format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));

function columnas(ir: (id: string) => void): Col<RepartoFila>[] {
  return [
    { key: "venta", label: "Venta", cell: (r) => <button type="button" onClick={() => ir(r.caso_id)} className="max-w-[14rem] truncate text-left font-semibold text-accent underline underline-offset-2">{quien(r.cliente)}</button> },
    { key: "cobrado", label: "Cobrado (con IVA)", align: "right", cell: (r) => <Monto clp={r.cobrado} base="con_iva" /> },
    { key: "iva", label: "IVA de lo cobrado (va al SII)", align: "right", cell: (r) => (r.sin_ficha ? "—" : <Monto clp={r.iva} base="iva" />) },
    { key: "ppm", label: "PPM de lo cobrado", align: "right", cell: (r) => (r.sin_ficha ? "—" : <Monto clp={r.ppm} base="ppm" />) },
    { key: "capital", label: "Capital que vuelve", align: "right", cell: (r) => (r.sin_ficha ? <span className="text-ink-faint">falta el costo</span> : <Monto clp={r.capital} estimado={r.estimado} base="neto" />) },
    { key: "t", label: "Tatiana (neto)", align: "right", cell: (r) => (r.sin_ficha ? "—" : <Monto clp={r.tatiana} estimado={r.estimado} />) },
    { key: "s", label: "Sebastián (neto)", align: "right", cell: (r) => (r.sin_ficha ? "—" : <Monto clp={r.sebastian} estimado={r.estimado} />) },
  ];
}

export function Reparto() {
  const { S, ir } = usePanel();
  const R = S.reparto;
  const meses = R?.meses ?? [];
  const [pick, setPick] = useState<string>("");
  const m = meses.find((x) => x.mes === pick) ?? meses[meses.length - 1];
  const filas = useMemo(() => (m ? [...m.ventas, ...m.sin_ficha] : []), [m]);
  if (!R) return null;
  const cols = columnas((id) => ir("ventas", id));
  return (
    <section aria-labelledby="rs-reparto" className="mt-4 space-y-2">
      <h2 id="rs-reparto" className="sr-only">Cómo se repartió lo cobrado</h2>
      <Plegable titulo="Reparto del mes" className="rounded-lg border border-line bg-canvas-raised px-3 py-2.5">
        {!m ? <p className="pt-2 text-[13px] text-ink-muted">Todavía no hay cobros ni gastos desde el {S.socios.desde}.</p> : (
          <div className="space-y-2 pt-2">
            <label className="flex items-center gap-2 text-[13px] text-ink-muted">Mes
              <SelectInput id="rep-mes" value={m.mes} onChange={setPick} options={meses.map((x) => ({ value: x.mes, label: mesTexto(x.mes) }))} />
            </label>
            <dl className="grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
              {([["Entró de los clientes", m.entro, false, "con_iva"], ["IVA de lo cobrado (va al SII)", m.iva, false, "iva"], ["PPM de lo cobrado", m.ppm, false, "ppm"], ["Capital que vuelve", m.capital, m.estimado, "neto"], ["Ganancia repartida", m.ganancia_repartida, m.estimado, "neto"],
                ["Gastos de la empresa", m.gastos_empresa, false, "pagado"], ["Tatiana, su parte", m.tatiana, m.estimado, "neto"], ["Sebastián, su parte", m.sebastian, m.estimado, "neto"]] as const).map(([k, v, est, base]) => (
                <div key={k}><dt className="text-ink-muted">{k}</dt><dd className="font-semibold text-ink"><Monto clp={v} estimado={est} base={base} /></dd></div>
              ))}
            </dl>
            {m.puente_iva ? (
              <p role="note" className="rounded-md border border-line bg-canvas-sunken px-3 py-1.5 text-[12px] text-ink">
                <b>Por qué este IVA no es el del F29:</b> {m.puente_iva.texto}
              </p>
            ) : null}
            <p className="text-[11px] text-ink-faint">Cada socio: su mitad de la ganancia de lo cobrado en el mes menos la mitad de los gastos de la empresa del mes ({m.gastos_cada_uno.toLocaleString("es-CL")} pesos pagados cada uno, sin IVA que recuperar; por confirmar con los socios). Fuente: {R.regla}</p>
            {m.sin_ficha.length ? <p role="note" className="rounded-md border border-warn/30 bg-warn-bg px-3 py-1.5 text-[12px] text-ink">Sin repartir: {m.sin_ficha.map((r) => quien(r.cliente)).join(", ")} (cobrado, pero falta su costo).</p> : null}
            <FinTable label={`Reparto de ${mesTexto(m.mes)} por venta`} cols={cols} rows={filas} rowKey={(r) => r.caso_id} maxHeight="none" empty="No hubo cobros este mes." />
          </div>
        )}
      </Plegable>
      <Plegable titulo="En qué se fue, por venta" className="rounded-lg border border-line bg-canvas-raised px-3 py-2.5">
        <div className="space-y-2 pt-2">
          <FinTable label="En qué se fue lo cobrado, por venta" cols={cols} rows={R.por_venta} rowKey={(r) => r.caso_id} maxHeight="none" empty="Todavía no hay cobros desde el 1 de diciembre." />
          <p className="text-[11px] text-ink-faint">Todo lo cobrado desde el 1-dic. «Capital que vuelve» es lo que queda después del IVA, el PPM y la mitad de cada socio: el costo que pagó quien puso la plata.</p>
        </div>
      </Plegable>
    </section>
  );
}
