/**
 * «Financiamiento de factura (factoring)» of one sale: the invoice ceded to a financing company, what it deposited, the discount, the
 * due date, whether the client has paid the financing company («no sabemos» until someone says so), and where the deposit went.
 */
import { Button, Panel, fmtDate } from "../../../ui";
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { Fila } from "./bits";
import { clienteYaPago, diasDesde, diasTexto, envios, financiamientosDe, vencimiento, type VentaVM } from "./ventasView";

const fecha = (iso: string | null) => (iso ? fmtDate(iso) : "sin fecha");
const pct = (n: number) => String(n).replace(".", ",");

export function FinanciamientoBlock({ m }: { m: VentaVM }) {
  const { S, apply } = usePanel();
  const hoy = S.calendario.hoy;
  const its = financiamientosDe(S, m.v);
  if (!its.length) return null;
  return (
    <Panel title="Financiamiento de factura (factoring)" bodyClassName="px-3 pb-3">
      <p className="pt-2 text-[11px] text-ink-faint">La financiera nos paga hoy y le cobra al cliente. Hasta que el cliente le pague, la venta sigue abierta.</p>
      {its.map((i) => {
        const pago = i.cliente_pago_a_la_factora;
        const t = vencimiento(i, hoy);
        const env = envios(i);
        return (
          <div key={i.factura} className="mt-2 border-t border-line pt-2 first:border-t-0">
            <h4 className="text-[13px] font-semibold text-ink">Factura {i.factura} · cedida el {fecha(i.cedida_el)} a {i.factora}</h4>
            <dl>
              <Fila label="Cedido (con IVA)"><Monto clp={i.monto_cedido_con_iva} /></Fila>
              <Fila label="Depositado por la financiera" fuente={`Con IVA, ya sin el descuento · el ${fecha(i.depositado_el)}`}><Monto clp={i.depositado} /> <EstBadge kind="real" /></Fila>
              <Fila label="Descuento que se perdió" fuente={`${i.descuento_nota ?? "Costo de esta venta"} (por confirmar con los socios)`}><Monto clp={i.descuento_perdido} /> <span className="text-ink-muted">({pct(i.descuento_pct)} %)</span></Fila>
              <Fila label="Vence: el cliente debe pagar a la financiera" fuente={`${i.vence_fuente ?? ""}${i.vence_aviso ? ` · ${i.vence_aviso}` : ""}`}>{fecha(i.vence_cliente_a_factora)}</Fila>
              <Fila label="¿El cliente ya pagó a la financiera?" fuente={pago ? undefined : i.cliente_pago_falta}>
                {pago ? <EstBadge kind="real">sí, anotado el {fecha(pago.fecha)}</EstBadge> : (
                  <>{t.tarde && i.vence_cliente_a_factora ? <EstBadge kind="vencido">vencida hace {diasTexto(diasDesde(i.vence_cliente_a_factora, hoy))}</EstBadge> : null}<EstBadge kind="estimado">no sabemos</EstBadge></>
                )}
              </Fila>
              <Fila label="¿A dónde fue el depósito?" fuente={env.length ? undefined : i.enviado_falta}>
                {env.length ? <span className="text-right">{env.map((e) => <span key={`${e.fecha}-${e.monto}`} className="block"><Monto clp={e.monto} /> · {fecha(e.fecha)} · {e.a}</span>)}</span> : <Monto clp={null} />}
              </Fila>
            </dl>
            <div className="mt-2 flex flex-wrap gap-2">
              {pago ? (
                <Button variant="quiet" onClick={() => apply(`Factura ${i.factura}: se quitó «el cliente ya pagó a la financiera»`, (s) => clienteYaPago(s, i.factura, null))}>Quitar «ya pagó»</Button>
              ) : (
                <Button variant="secondary" onClick={() => apply(`Factura ${i.factura}: el cliente ya pagó a la financiera`, (s) => clienteYaPago(s, i.factura, { fecha: hoy, monto: i.monto_cedido_con_iva }))}>✓ El cliente ya pagó a la financiera</Button>
              )}
            </div>
          </div>
        );
      })}
      <div className="mt-2"><Fuente>{its[0].fuente}</Fuente></div>
    </Panel>
  );
}
