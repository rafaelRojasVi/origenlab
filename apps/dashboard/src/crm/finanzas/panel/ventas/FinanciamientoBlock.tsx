/**
 * «Financiamiento de factura (factoring)» of one sale: the invoice ceded to a financing company, what it deposited, the discount, the
 * due date, whether the client has paid the financing company («no sabemos» until someone says so), and where the deposit went.
 */
import { Panel, fmtDate } from "../../../ui";
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Termino } from "../kit/Glosario";
import { Monto } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { CesionAcciones } from "./CesionAcciones";
import { loQueFalta } from "./CicloFactoring";
import { Fila } from "./bits";
import { diasDesde, diasTexto, envios, financiamientosDe, vencimiento, type VentaVM } from "./ventasView";

const fecha = (iso: string | null) => (iso ? fmtDate(iso) : "sin fecha");
const pct = (n: number) => String(n).replace(".", ",");

export function FinanciamientoBlock({ m }: { m: VentaVM }) {
  const { S } = usePanel();
  const hoy = S.calendario.hoy;
  const its = financiamientosDe(S, m.v);
  if (!its.length) return null;
  return (
    <Panel title="Financiamiento de factura (factoring)" bodyClassName="px-3 pb-3">
      <p className="pt-2 text-xs text-ink-faint">La <Termino id="financiera" /> paga hoy y después le cobra al cliente. Hasta que el cliente le pague, la plata está adelantada, no cobrada.</p>
      {its.map((i) => {
        const pago = i.cliente_pago_a_la_factora;
        const t = vencimiento(i, hoy);
        const env = envios(i);
        const falta = loQueFalta(i);
        return (
          <div key={i.factura} className="mt-2 border-t border-line pt-2 first:border-t-0">
            <h4 className="text-[13px] font-semibold text-ink">Factura {i.factura} · <Termino id="cesion">cedida</Termino> el {fecha(i.cedida_el)} a {i.factora}</h4>
            <dl>
              <Fila label="Cedido a la financiera (con IVA)" fuente={i.monto_cedido_con_iva < i.factura_total_con_iva ? <>Cesión parcial: la factura es de <Monto clp={i.factura_total_con_iva} base="con_iva" />; el resto lo paga el cliente a la empresa.</> : undefined}><Monto clp={i.monto_cedido_con_iva} base="con_iva" /></Fila>
              <Fila label="Depositado por la financiera" fuente={i.falta_liquidacion ? "Todavía no se anota ningún depósito" : `Con IVA, ya sin el descuento y sin lo retenido · el ${fecha(i.depositado_el)}`}>
                {i.falta_liquidacion ? <EstBadge kind="falta">sin liquidación</EstBadge> : <><Monto clp={i.depositado} base="con_iva" /> <EstBadge kind="real" /></>}
              </Fila>
              <Fila label="Retenido por la financiera" fuente={i.retenido > 0 ? "La libera después: «Liberar retención»" : "Nada retenido: no hay retención que liberar"}><Monto clp={i.retenido} base="con_iva" /></Fila>
              {i.falta_liquidacion ? null : <Fila label="Descuento que se perdió" fuente={`${(i.descuento_nota ?? "costo de esta venta").replace(/exento de IVA/i, "se supone sin IVA, por confirmar con la contadora")} (los socios aún no confirman cómo se reparte)`}><Monto clp={i.descuento_perdido} base="con_iva" /> <span className="text-ink-muted">({pct(i.descuento_pct)} % de lo cedido)</span></Fila>}
              {falta ? <Fila label="Lo que todavía se espera"><span className="text-right text-warn">{falta}</span></Fila> : null}
              <Fila label="Vence: el cliente debe pagarle a la financiera" fuente={`${i.vence_fuente ?? ""}${i.vence_aviso ? ` · ${i.vence_aviso}` : ""}`}>{fecha(i.vence_cliente_a_factora)}</Fila>
              <Fila label="¿El cliente ya pagó a la financiera?" fuente={pago ? undefined : i.cliente_pago_falta ?? "Nadie lo ha anotado todavía."}>
                {pago ? <EstBadge kind="real">sí, anotado el {fecha(pago.fecha)}</EstBadge> : (
                  <>{t.tarde && i.vence_cliente_a_factora ? <EstBadge kind="vencido">vencida hace {diasTexto(diasDesde(i.vence_cliente_a_factora, hoy))}</EstBadge> : null}<EstBadge kind="estimado">no sabemos</EstBadge></>
                )}
              </Fila>
              <Fila label="¿A dónde fue el depósito?" fuente={env.length ? undefined : i.enviado_falta}>
                {env.length ? <span className="text-right">{env.map((e) => <span key={`${e.fecha}-${e.monto}`} className="block"><Monto clp={e.monto} base="con_iva" /> · {fecha(e.fecha)} · {e.a}</span>)}</span> : <Monto clp={null} />}
              </Fila>
            </dl>
            <CesionAcciones i={i} />
          </div>
        );
      })}
      <div className="mt-2"><Fuente>{its[0].fuente}</Fuente></div>
    </Panel>
  );
}
