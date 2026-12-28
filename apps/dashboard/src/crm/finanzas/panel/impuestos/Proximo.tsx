/** «Quién paga qué» and «Lo próximo que hay que pagar» (from `proximoImpuesto`), with the next F29 summed line by line. */
import { Button, fmtDate, Panel } from "../../../ui";
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import type { Panel as PanelApi } from "../shell/store";
import { dueText } from "../../nueva/impuestosCalc";
import { mesLabel } from "../papeles/papelesView";
import { todosLosEventos } from "../registrar/formulario";
import { proximoImpuesto } from "./proximo";

export function QuienPaga({ S }: Pick<PanelApi, "S">) {
  const sig = S.impuestos.siguiente_f29;
  return (
    <Panel title="Quién paga qué" bodyClassName="space-y-1 px-3 py-2.5 text-[13px] text-ink">
      <p>El IVA no es parte de la mitad de nadie: se paga aparte y no se reparte.</p>
      <p>El PPM (0,125 % de la venta neta) baja la ganancia de cada venta antes de repartir.</p>
      <p>El IVA que se paga al importar es crédito del F29. El de los pedidos del exterior aún no existe (falta el documento de importación, DIN){sig ? <>: según el cálculo llega al F29 de {mesLabel(sig.periodo)}</> : null}.</p>
      <Plegable titulo="Qué significan estas palabras" className="pt-1">
        <p className="max-w-3xl text-[12px] leading-5 text-ink-muted">
          <b>IVA débito</b>: el IVA que cobramos en las ventas. <b>IVA crédito</b>: el IVA que pagamos en las compras y que se descuenta. <b>Remanente</b>: crédito que sobró de un mes y se usa en el siguiente. <b>PPM</b>: un anticipo del impuesto de renta, 0,125 % de la venta neta. <b>F29</b>: la declaración mensual de IVA y PPM. <b>Giro</b>: un cobro del SII por un IVA que no se pagó a tiempo. <b>Convenio</b>: un plan de cuotas con Tesorería para pagar un giro.
        </p>
      </Plegable>
    </Panel>
  );
}

export function Proximo({ S, registrarAbrir }: Pick<PanelApi, "S" | "registrarAbrir">) {
  const lista = proximoImpuesto(S), hoy = S.calendario.hoy, banco = S.movimientos.resumen.saldo_banco_real, f = S.impuestos.proximo_f29;
  const hastaF29 = f ? lista.filter((x) => x.fecha <= f.vence && x.monto).reduce((a, x) => a + (x.monto ?? 0), 0) : 0;
  const pagar = (x: (typeof lista)[number]) => {
    // an instalment is a calendar event of its own; an F29 is found by its month
    const cuota = x.tipo === "cuotas" ? todosLosEventos(S).find((e) => e.tipo === "cuota_convenio_tgr" && e.fecha === x.fecha) : undefined;
    registrarAbrir({ tipo: "impuesto", ...(cuota ? { eventoId: cuota.id } : { periodo: x.periodo }), fecha: x.fecha, ...(x.monto !== null ? { monto: x.monto } : {}) });
  };
  return (
    <Panel title="Lo próximo que hay que pagar" note="al SII y a Tesorería" bodyClassName="px-3 py-1">
      {lista.length === 0 ? <p className="py-3 text-[13px] text-ink-muted">No hay impuestos con fecha en el calendario.</p> : (
        <ol className="divide-y divide-line">
          {lista.map((x, i) => (
            <li key={`${x.fecha}-${x.tipo}`} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-1.5 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto_auto]">
              <div><b className={`block tabular-nums text-ink ${i === 0 ? "text-[17px]" : "text-[14px]"}`}>{fmtDate(x.fecha).replace(/\s\d{4}$/, "")}</b><span className="text-[11px] text-ink-faint">{dueText(x.fecha, hoy).replace("vence ", "")}</span></div>
              <p className="min-w-0 text-[13px] text-ink">{x.texto}</p>
              <div className="flex items-center justify-end gap-2 text-right">
                <b className={`tabular-nums ${i === 0 ? "text-[17px]" : "text-[14px]"} text-ink`}>
                  {x.monto !== null ? <Monto clp={x.monto} estimado={x.estimado} base="con_iva" /> : x.rango ? <>≈ <Monto clp={x.rango.min} /> a <Monto clp={x.rango.max} /></> : "sin monto todavía"}
                </b>
                <EstBadge kind={x.estimado ? "estimado" : "real"} />
              </div>
              <Button variant="secondary" onClick={() => pagar(x)}>Ya lo pagamos</Button>
            </li>
          ))}
        </ol>
      )}
      <div className="border-t border-line py-2.5 text-[12px] text-ink-muted">
        {banco ? <>El {fmtDate(banco.fecha)} la caja de la empresa tenía <Monto clp={banco.clp} base="con_iva" /> (banco, real). </> : <>Caja de la empresa anotada: <Monto clp={S.movimientos.resumen.saldo_caja_en_la_base} base="con_iva" />. </>}
        {f ? <>Hasta el {fmtDate(f.vence)} salen <Monto clp={hastaF29} estimado /> de impuestos; el calendario muestra qué entra antes.</> : null}
        <Fuente>{banco?.fuente ?? "movimientos anotados en el panel"}; fechas de vencimiento del calendario de Finanzas.</Fuente>
      </div>
    </Panel>
  );
}
