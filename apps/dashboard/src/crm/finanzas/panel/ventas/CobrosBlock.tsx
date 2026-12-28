/**
 * «Cobros y lo que falta cobrar»: what the client has paid, what is still owed (here «saldo» is only that), the invoices, the payments
 * received, the next payment and how it splits (Tatiana / Sebastián / capital / taxes), and «Marcar repartida» (a real save with «Deshacer»).
 */
import { Button, Panel, fmtDate } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { EstBadge } from "../kit/EstBadge";
import { Monto, moneyText } from "../kit/Monto";
import { LigarAnticipo } from "../kit/LigarAnticipo";
import { SplitBar } from "../kit/SplitBar";
import { usePanel } from "../shell/store";
import { AbrirRegistrar, Fila } from "./bits";
import { CederFactura, PagosDeFactura } from "./CicloFactoring";
import { financiamientosDe, partesDelCobro, proximoCobro, vencimiento, type VentaVM } from "./ventasView";
import { pctCobrado } from "../snapshot/pct";
import type { RegistrarPreset } from "../snapshot/types";

function Reparto({ m }: { m: VentaVM }) {
  const { S } = usePanel();
  const { v } = m;
  const prox = proximoCobro(S, v);
  const p = partesDelCobro(v);
  const titulo = p.completa
    ? `Cómo se repartió la venta completa (${moneyText(p.base, { base: "con_iva" })}):`
    : p.proximo ? `Del próximo cobro (${moneyText(p.base, { estimado: prox?.estimado, base: "con_iva" })}), cuando entre:` : `Del saldo por cobrar (${moneyText(p.base, { base: "con_iva" })}), cuando entre:`;
  return (
    <div className="mt-3 border-t border-line pt-3">
      <h4 className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-ink">{titulo}{m.est || m.inc ? <EstBadge kind="estimado" /> : null}</h4>
      {p.cabe ? <SplitBar partes={{ tatiana: p.tatiana, sebastian: p.sebastian, capital: p.capital, impuestos: p.impuestos }} /> : <p className="text-xs text-ink-muted">Sin dato: las partes no caben en el saldo, revisar costos.</p>}
      <p className="mt-1.5 text-xs text-ink-faint">Todos los montos de la barra son con IVA. Las mitades salen de la ficha; «Impuestos» es el IVA y el PPM de ese monto (nunca se reparten); el capital es el resto: el costo que le vuelve a Sebastián.{m.inc ? " Provisorio: falta un costo." : ""}</p>
    </div>
  );
}

export function CobrosBlock({ m }: { m: VentaVM }) {
  const { S, guardar, guardando, registrarAbrir } = usePanel();
  const { v } = m;
  const hoy = S.calendario.hoy;
  const financiadas = financiamientosDe(S, v);
  const pendiente = m.fin.length > 0;
  const cobrada = v.por_cobrar_con_iva === 0;
  const puede = cobrada && !pendiente;
  const emitir = S.facturas.por_emitir.find((x) => x.caso === v.id);
  const prox = proximoCobro(S, v);
  const reg = (tipo: "cobro" | "factoring", monto?: number, factura?: number | null): RegistrarPreset => ({ tipo, ventaId: v.caso_id, ...(monto ? { monto } : {}), ...(factura != null ? { factura } : {}) });
  return (
    <Panel title="Cobros y lo que falta cobrar" note="con IVA" bodyClassName="px-3 pb-3">
      <dl>
        <Fila label="Venta con IVA"><Monto clp={v.venta.total_con_iva} /></Fila>
        <Fila label={pendiente ? "Cobrado o adelantado por la financiera desde el 1 dic (con IVA)" : "Cobrado desde el 1 dic (con IVA)"} fuente={`${pctCobrado(v)} % de la venta${pendiente ? "; lo que adelantó la financiera todavía no lo paga el cliente" : ""}`}><Monto clp={v.cobrado_en_dic_con_iva} contar /></Fila>
        {v.cobrado_antes_del_1_dic_con_iva ? <Fila label="Cobrado antes del 1 dic (con IVA)" fuente="No entra en las cuentas de los socios"><Monto clp={v.cobrado_antes_del_1_dic_con_iva} /></Fila> : null}
        {v.descuento_factoring ? <Fila label="Descuento del financiamiento (se resta de lo cedido, con IVA)" fuente="Costo de esta venta; ya está en «Cómo se calcula»"><Monto clp={v.descuento_factoring} /></Fila> : null}
        <Fila total label="Por cobrar (con IVA)"><Monto clp={v.por_cobrar_con_iva} contar /></Fila>
        {emitir && emitir.falta_facturar_con_iva > 0 ? <Fila label="Falta facturar (con IVA)" fuente={emitir.fuente}><Monto clp={emitir.falta_facturar_con_iva} /> <EstBadge kind="falta">sin factura</EstBadge></Fila> : null}
      </dl>
      {v.saldo_en_duda ? <p className="mt-2 text-xs text-warn">{v.saldo_en_duda_nota}</p> : null}
      <h4 className="mb-0.5 mt-3 text-[13px] font-semibold text-ink">Facturas</h4>
      {v.facturas.length ? (
        <dl>
          {v.facturas.map((f) => {
            const fi = f.folio == null ? undefined : financiadas.find((i) => i.factura === f.folio);
            const fila = f.folio == null ? undefined : S.facturas.ventas.find((x) => x.folio === f.folio && (x.tipo === 33 || x.tipo === 34));
            const nombre = f.folio == null ? "Factura nueva (sin folio todavía)" : `Factura ${f.folio}`;
            return (
              <Fila key={f.folio ?? `nueva-${f.fecha}`} label={`${nombre} · ${fmtDate(f.fecha)}`} fuente={<>Todo con IVA: total <Monto clp={f.total_con_iva} /> · {f.cedida ? "adelantado por la financiera" : "cobrado"} <Monto clp={f.pagado} /> · saldo <Monto clp={f.saldo} />{fi ? ` · ${vencimiento(fi, hoy).largo}` : ""}</>}>
                {f.cedida ? <Badge tone="brand">adelantada por la financiera</Badge> : f.saldo > 0 ? (
                  <>
                    <AbrirRegistrar etiqueta="Registrar cobro" ayuda={`Registrar cobro de la ${nombre.toLowerCase()}`} preset={reg("cobro", f.saldo, f.folio)} abrir={registrarAbrir} />
                    <AbrirRegistrar etiqueta="Financiar" ayuda={`Financiar la ${nombre.toLowerCase()} (factoring)`} preset={reg("factoring", undefined, f.folio)} abrir={registrarAbrir} />
                    {fila ? <CederFactura f={fila} /> : null}
                  </>
                ) : <EstBadge kind="real">cobrada</EstBadge>}
              </Fila>
            );
          })}
        </dl>
      ) : <p className="text-xs text-ink-muted">Aún no hay factura de esta venta.</p>}
      {v.facturas.map((f) => { const fila = f.folio == null ? undefined : S.facturas.ventas.find((x) => x.folio === f.folio && (x.tipo === 33 || x.tipo === 34)); return fila?.pagos?.length ? <div key={`pg-${f.folio}`} className="mt-2"><PagosDeFactura f={fila} /></div> : null; })}
      <h4 className="mb-0.5 mt-3 text-[13px] font-semibold text-ink">Cobros recibidos</h4>
      {v.pagos.length ? (
        <dl>{v.pagos.map((p, i) => <Fila key={`${p.fecha}-${i}`} label={`${fmtDate(p.fecha)} · ${p.tipo}`} fuente={p.fuente}><Monto clp={p.monto_con_iva} base="con_iva" /></Fila>)}</dl>
      ) : <p className="text-xs text-ink-muted">Todavía no entra ningún cobro.</p>}
      {prox ? (
        <dl>
          <Fila label={`Próximo cobro: ${fmtDate(prox.fecha)}`} fuente={`${prox.texto} · ${prox.fuente}${prox.falta ? ` · ${prox.falta}` : ""}`}>
            <Monto clp={prox.monto} estimado={prox.estimado} base="con_iva" /> <EstBadge kind={prox.estimado ? "estimado" : "real"} />
          </Fila>
        </dl>
      ) : null}
      <Reparto m={m} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => registrarAbrir(reg("cobro"))}>Registrar cobro</Button>
        <LigarAnticipo v={v} />
        {v.repartida_el ? (
          <>
            <EstBadge kind="real">repartida el {fmtDate(v.repartida_el)}</EstBadge>
            <Button variant="quiet" disabled={guardando} onClick={() => void guardar({ k: "repartida", casoId: v.caso_id, dia: null })}>Quitar «repartida»</Button>
          </>
        ) : (
          <>
            <Button variant="quiet" disabled={!puede || guardando} aria-describedby={puede ? undefined : `rp-${v.id}`} onClick={() => void guardar({ k: "repartida", casoId: v.caso_id, dia: hoy })}>Marcar repartida</Button>
            {puede ? null : <span id={`rp-${v.id}`} className="text-xs text-ink-faint">{pendiente ? "Cuando el cliente pague a la financiera." : "Cuando esté cobrada del todo."}</span>}
          </>
        )}
      </div>
    </Panel>
  );
}
