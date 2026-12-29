/**
 * «Pedidos a proveedor»: one row per supplier order — who, its reference, the original currency and amount with the pesos and the dollar
 * used, when it was paid and by whom (or the day a person assumes), when it arrives, the shipment's freight and customs estimate, the sales it
 * serves with what each brings back (sold, collected, still to collect) and its papers. «Agregar pedido», edit and remove (with a reason)
 * use the sheet of the current Finanzas; the saves go through the store. A row opens its detail: payments (each can be taken off), pay, edit, remove.
 */
import { useState } from "react";
import { Button, ConfirmDialog, Drawer, fmtDate, SearchInput } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { ChipBar } from "../../nueva/ChipBar";
import { PorMes } from "../kit/PorMes";
import { FinTable, type Col } from "../../nueva/FinTable";
import type { PedidoInit } from "../../nueva/PedidoSheet";
import { Archivos } from "../docs/Archivos";
import { nombreDeCaso } from "../kit/cliente";
import { EstBadge } from "../kit/EstBadge";
import { Termino } from "../kit/Glosario";
import { Historial } from "../kit/Historial";
import { Plegable } from "../kit/Plegable";
import { MostrarQuitadas } from "../kit/MostrarQuitadas";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { HojaPagar, HojaPedido } from "../pedidos/Hojas";
import type { Panel } from "../shell/store";
import type { MovimientoSocio, PedidoFila } from "../snapshot/types";
import { contarPedidos, costosEstimados, pagosDirectosDe, pedidosVisibles, PEDIDO_CHIPS, textoEnvio, type PedidoChip } from "./pedidosModelo";
import { fechaCorta, LinkVenta } from "./Piezas";

const num = (n: number) => n.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const QUIEN = { tatiana: "Tatiana", sebastian: "Sebastián", ambos: "Tatiana y Sebastián" } as const;
export const montoOriginal = (p: PedidoFila) => `${p.moneda} ${p.moneda === "CLP" ? p.monto_original.toLocaleString("es-CL") : num(p.monto_original)}`;
const dolarTexto = (p: PedidoFila) => (p.dolar ? `dólar $${num(p.dolar.tasa)}${p.dolar.estimado ? " (estimado hasta pagar)" : ""}` : null);

function Pago({ p, hoy }: { p: PedidoFila; hoy: string }) {
  if (p.pagado_el) return <span><Badge tone="good">pagado el {fechaCorta(p.pagado_el, hoy)}</Badge><small className="block text-xs text-ink-muted">{p.pagado_por ? `pagó ${QUIEN[p.pagado_por]}` : "falta dato de quién pagó"}</small></span>;
  if (p.estimado) return <span><Badge tone="warn">costo estimado</Badge><small className="block text-xs text-ink-muted">sin pedido real: no hay nada que pagar todavía</small></span>;
  return (
    <span><Badge tone="warn">{p.pagado_clp > 0 ? "pagado en parte" : "sin pagar"}</Badge>
      <small className="block text-xs text-ink-muted">{p.fecha_supuesta ? `día supuesto (solo ubica el pago en el calendario): ${fechaCorta(p.fecha_supuesta, hoy)}` : "sin día supuesto: no está en el calendario"}{p.pagado_clp > 0 && p.debe_clp !== null ? ` · falta $${p.debe_clp.toLocaleString("es-CL")}` : ""}</small></span>
  );
}

/** Phone: two lines per order; the sales it serves, files and payments are in the drawer a tap opens. */
function FilasCompactas({ rows, hoy, onOpen }: { rows: PedidoFila[]; hoy: string; onOpen: (p: PedidoFila) => void }) {
  return (
    <ul aria-label="Pedidos a proveedor (lista corta)" className="divide-y divide-line">
      {rows.map((p) => (
        <li key={p.id}>
          <button type="button" onClick={() => onOpen(p)} aria-label={`Abrir el pedido a ${p.proveedor}`} className="block min-h-11 w-full px-2 py-1.5 text-left hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            <span className="flex items-baseline justify-between gap-2 text-[13px]"><span className="min-w-0 truncate font-semibold text-ink">{p.proveedor}</span><span className="shrink-0 tabular-nums">{montoOriginal(p)}</span></span>
            <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-ink-muted"><span>del {fechaCorta(p.pedido_el, hoy)}</span><span className="truncate">{p.pagado_el ? `pagado el ${fechaCorta(p.pagado_el, hoy)}` : p.estimado ? "costo estimado" : p.pagado_clp > 0 ? "pagado en parte" : "sin pagar"}</span></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Vuelve({ p, ir, S }: { p: PedidoFila; ir: Panel["ir"]; S: Panel["S"] }) {
  if (!p.ventas.length) return <span><Badge tone="bad">sin venta</Badge><small className="block text-xs text-ink-muted">{p.cliente ?? "ninguna venta ligada"}</small></span>;
  return (
    <ul className="space-y-1">
      {p.ventas.slice(0, 2).map((v) => (
        <li key={v.caso_id} className="leading-tight">
          <span className="block whitespace-normal [overflow-wrap:anywhere]"><LinkVenta S={S} caso={v.caso_id} ir={ir} texto={nombreDeCaso(S, v.caso_id, v.cliente).texto} /></span>
          <small className="block text-xs text-ink-muted [overflow-wrap:anywhere]">con IVA: vendido <Monto clp={v.vendido_con_iva} /> · cobrado <Monto clp={v.cobrado_con_iva} /> · falta cobrar <Monto clp={v.por_cobrar_con_iva} /></small>
        </li>
      ))}
      {p.ventas.length > 2 ? <li className="text-xs text-ink-muted">y {p.ventas.length - 2} más: abre el pedido</li> : null}
    </ul>
  );
}

export function PedidosView({ S, ir, guardar, guardando, registrarAbrir }: Pick<Panel, "S" | "ir" | "guardar" | "guardando" | "registrarAbrir">) {
  const [chip, setChip] = useState<PedidoChip>("todos");
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [hoja, setHoja] = useState<{ pedido?: PedidoFila; init?: Omit<PedidoInit, "existing"> } | null>(null);
  const [pagando, setPagando] = useState<string | null>(null);
  const [quitando, setQuitando] = useState<PedidoFila | null>(null);
  const [quitandoPago, setQuitandoPago] = useState<{ p: PedidoFila; grupo: string; texto: string } | null>(null);
  const [quitandoDirecto, setQuitandoDirecto] = useState<MovimientoSocio | null>(null);
  const hoy = S.calendario.hoy;
  const filas = pedidosVisibles(S, chip, q), cuenta = contarPedidos(S);
  const detalle = S.pedidos.items.find((x) => x.id === abierto) ?? null;
  const porPagar = S.pedidos.por_pagar.transferir.find((t) => t.parts.some((x) => x.order_id === pagando)) ?? null;
  const estimados = costosEstimados(S);
  // Four columns, so the table fits next to the calendar at 1280 px without a sideways scroll: what it is (and its files), how much, how it stands, which sales.
  const cols: Col<PedidoFila>[] = [
    { key: "prov", label: "Pedido", cell: (p) => (
      <span className="block w-[9rem] whitespace-normal leading-tight"><b className="block truncate font-semibold text-ink" title={p.proveedor}>{p.proveedor}</b><small className="block truncate text-xs text-ink-muted" title={p.referencia ?? undefined}>{p.referencia ?? "sin referencia"}</small>
        <small className="block text-xs text-ink-faint">del {fechaCorta(p.pedido_el, hoy)}</small>
        <span className="mt-1 block" onClick={(e) => e.stopPropagation()}><Archivos titulo={`Pedido a ${p.proveedor}`} sujeto={{ tipo: "supplier_order", id: p.id }} docs={p.documents} tipo="oc" /></span></span>) },
    { key: "monto", label: "Monto", cell: (p) => (
      <span className="block w-[8rem] whitespace-normal leading-tight"><b className="block font-semibold tabular-nums text-ink">{montoOriginal(p)}</b>
        {p.monto_clp !== null ? <small className="block text-xs text-ink-muted"><Monto clp={p.monto_clp} estimado={!!p.dolar?.estimado} /> {p.moneda === "CLP" ? "con IVA" : "sin IVA"}</small> : <small className="block text-xs text-warn">sin pesos: falta el dólar</small>}
        {dolarTexto(p) ? <small className="block text-xs text-ink-faint">{dolarTexto(p)}</small> : null}
        {p.envio ? <small className="mt-1 block text-xs text-ink-muted">flete y aduana: {p.envio.estimacion_neto === null ? <EstBadge kind="falta">sin estimar</EstBadge> : <><EstBadge kind="estimado">estimado</EstBadge> <Monto clp={p.envio.estimacion_neto} base="neto" /> todo el envío (aún no hay factura del flete ni DIN) ({p.envio.ventas} {p.envio.ventas === 1 ? "venta" : "ventas"})</>}</small> : null}</span>) },
    { key: "pago", label: "Pago y llegada", cell: (p) => (
      <span className="block w-[6rem] whitespace-normal leading-tight"><Pago p={p} hoy={hoy} />
        <small className="mt-1 block text-xs text-ink-muted">{p.recibido_el ? `recibido el ${fechaCorta(p.recibido_el, hoy)}` : p.esperado_el ? `llega el ${fechaCorta(p.esperado_el, hoy)}` : "sin fecha de llegada"}</small></span>) },
    { key: "vuelve", label: "Ventas y lo que vuelve", cell: (p) => <span className="block w-[7rem] whitespace-normal"><Vuelve p={p} ir={ir} S={S} /></span> },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => setHoja({})}>Agregar pedido</Button>
        <SearchInput label="Buscar pedidos" placeholder="Buscar proveedor, venta…" value={q} onChange={setQ} className="sm:w-64" />
        <span aria-live="polite" className="text-xs text-ink-muted">{filas.length} de {S.pedidos.items.length} pedidos</span>
        <span className="flex-1" /><MostrarQuitadas />
      </div>
      <ChipBar label="Qué pedidos ver" value={chip} onChange={setChip} options={PEDIDO_CHIPS.map((c) => ({ id: c.id, label: c.label, count: cuenta[c.id] }))} />
      {estimados.length ? (
        <section aria-label="Costos estimados por reemplazar" className="rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-[13px]">
          <p className="font-semibold text-warn">{estimados.length} {estimados.length === 1 ? "costo estimado" : "costos estimados"} sin pedido real</p>
          <ul className="mt-1 space-y-0.5">
            {estimados.slice(0, 6).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2">
                <span className="min-w-0 truncate text-ink">{r.case?.org_name ?? r.case?.title} · {r.supplier ?? r.description}</span>
                <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => setHoja({ init: { caseId: r.case!.id, amountClp: r.total, supplier: r.supplier ?? undefined } })}>Registrar el pedido real</button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[12px] text-ink-muted">El pedido real reemplaza al costo estimado de la cotización en la venta.</p>
        </section>
      ) : null}
      <PorMes filas={filas} fecha={(p) => p.pedido_el} unidad={["pedido", "pedidos"]}>{(rows, celular) => celular ? <FilasCompactas rows={rows} hoy={hoy} onOpen={(p) => setAbierto(p.id)} /> : <FinTable label="Pedidos a proveedor" cols={cols} rows={rows} rowKey={(p) => p.id} maxHeight="none" onOpen={(p) => setAbierto(p.id)}
        empty={<><b className="text-ink">{S.pedidos.items.length ? "Ningún pedido con ese filtro." : "Todavía no hay pedidos a proveedor."}</b> Con «Agregar pedido» se anota uno.</>} />}</PorMes>
      <Plegable titulo="Cómo leer esta tabla">
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-faint">
          <li>Un pedido en dólares o euros no lleva IVA. Sus pesos son ≈ estimados (<Termino id="aprox" />) con el último dólar guardado, hasta que se paga.</li>
          <li>El flete y la aduana son una sola estimación por envío (neto), repartida entre sus ventas. No se cuenta en cada pedido.</li>
          <li>«Vendido», «cobrado» y «falta» son de la venta, con IVA.</li>
          <li>No hay número de pedido aparte: la referencia es la nota del pedido.</li>
        </ul>
      </Plegable>
      {detalle ? (
        <Drawer open onClose={() => setAbierto(null)} title={detalle.proveedor} subtitle={`Pedido del ${fmtDate(detalle.pedido_el)}${detalle.referencia ? ` · ${detalle.referencia}` : ""}`}
          footer={<div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={guardando} onClick={() => { setHoja({ pedido: detalle }); setAbierto(null); }}>Editar</Button>
            {S.pedidos.por_pagar.transferir.some((t) => t.parts.some((x) => x.order_id === detalle.id)) ? <Button variant="primary" disabled={guardando} onClick={() => { setPagando(detalle.id); setAbierto(null); }}>Pagar este pedido</Button> : null}
            {!detalle.pagado_el ? <Button variant="secondary" disabled={guardando} onClick={() => { registrarAbrir({ tipo: "pago_proveedor", pedidoId: detalle.id }); setAbierto(null); }}>Registrar un pago</Button> : null}
            <Historial subject={{ kind: "supplier_order", id: detalle.id }} nombre={`pedido a ${detalle.proveedor}`} /><span className="flex-1" /><Button variant="danger" disabled={guardando} onClick={() => setQuitando(detalle)}>Quitar</Button></div>}>
          <dl className="divide-y divide-line text-[13px]">
            {([["Monto original", montoOriginal(detalle)], ["Pesos", detalle.monto_clp === null ? "sin dato" : <><Monto clp={detalle.monto_clp} estimado={!!detalle.dolar?.estimado} /> {detalle.moneda === "CLP" ? "con IVA" : "sin IVA"}</>],
              ["Dólar usado", dolarTexto(detalle) ?? "—"], ["Pagado", detalle.pagado_el ? `el ${fmtDate(detalle.pagado_el)}${detalle.pagado_por ? `, por ${QUIEN[detalle.pagado_por]}` : ""}` : detalle.pagado_clp > 0 ? "en parte" : "sin pagar"],
              ["Falta pagar", detalle.debe_clp === null ? "sin dato" : <Monto clp={detalle.debe_clp} />], ["Día supuesto de pago", detalle.fecha_supuesta ? fmtDate(detalle.fecha_supuesta) : "sin día"],
              ["Llegada esperada", detalle.esperado_el ? fmtDate(detalle.esperado_el) : "sin fecha"], ["Recibido", detalle.recibido_el ? fmtDate(detalle.recibido_el) : "no"],
              ["Flete y aduana del envío", textoEnvio(detalle) ?? "no lleva"]] as Array<[string, React.ReactNode]>).map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 py-2"><dt className="text-ink-muted">{k}</dt><dd className="min-w-0 text-right tabular-nums text-ink">{v}</dd></div>))}
          </dl>
          <section aria-label="Ventas que sirve" className="space-y-1">
            <h3 className="text-[13px] font-bold text-ink">Ventas que sirve y lo que vuelve</h3>
            {detalle.ventas.length ? <ul className="divide-y divide-line rounded-md border border-line text-[13px]">{detalle.ventas.map((v) => (
              <li key={v.caso_id} className="px-3 py-1.5"><LinkVenta S={S} caso={v.caso_id} ir={(t, i) => { setAbierto(null); ir(t, i); }} texto={nombreDeCaso(S, v.caso_id, v.cliente).texto} /><small className="block text-xs text-ink-muted">vendido <Monto clp={v.vendido_con_iva} /> · ya cobrado <Monto clp={v.cobrado_con_iva} /> · falta cobrar <Monto clp={v.por_cobrar_con_iva} /> (con IVA)</small></li>))}</ul>
              : <p className="text-[12px] text-ink-faint">Ninguna venta ligada: edita el pedido y elige la venta.</p>}
          </section>
          <section aria-label="Pagos del pedido" className="space-y-1">
            <h3 className="text-[13px] font-bold text-ink">Pagos registrados</h3>
            {detalle.pagos.length ? <ul className="divide-y divide-line rounded-md border border-line text-[13px]">{detalle.pagos.map((g) => (
              <li key={g.grupo} className="flex items-center gap-2 px-3 py-1.5"><span className="min-w-0 flex-1">{fmtDate(g.fecha)} · <Monto clp={g.monto} /> · <span className="text-ink-muted">{g.pagado_por === "sebastian" ? "Sebastián" : g.pagado_por === "tatiana" ? "Tatiana" : "falta dato"}</span></span>
                <button type="button" disabled={guardando} aria-label={`Quitar el pago del ${fmtDate(g.fecha)}`} onClick={() => setQuitandoPago({ p: detalle, grupo: g.grupo, texto: `${fmtDate(g.fecha)} · $${g.monto.toLocaleString("es-CL")}` })} className="h-11 w-11 shrink-0 sm:h-8 sm:w-8 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button></li>))}</ul>
              : <p className="text-[12px] text-ink-faint">{detalle.pagado_el ? "Marcado pagado, pero sin un pago registrado aquí. Para quitarlo, edita el pedido y borra «Pagado el»." : detalle.ya_transfirio_clp ? "Todavía no hay un pago al proveedor registrado." : "Sin pagos registrados."}</p>}
            {pagosDirectosDe(S, detalle.id).length ? (
              <ul aria-label="Pagos enviados directo al proveedor" className="divide-y divide-line rounded-md border border-line text-[13px]">{pagosDirectosDe(S, detalle.id).map((m) => (
                <li key={m.id} className="flex items-center gap-2 px-3 py-1.5"><span className="min-w-0 flex-1">{fmtDate(m.fecha)} · <Monto clp={m.monto} /> · <span className="text-ink-muted">{m.socio === "sebastian" ? "Sebastián" : "Tatiana"} lo pagó directo al proveedor</span></span>
                  <Button variant="quiet" disabled={guardando} aria-label={`Quitar este pago del ${fmtDate(m.fecha)}`} onClick={() => setQuitandoDirecto(m)}>Quitar</Button></li>))}</ul>
            ) : null}
            {detalle.ya_transfirio_clp ? <p className="text-[12px] text-ink-muted">Sebastián puso <Monto clp={detalle.ya_transfirio_clp} /> en la cuenta para este pedido: está en Movimientos como una entrega por confirmar. No es todavía un pago al proveedor.</p> : null}
          </section>
          <Fuente>Pedido registrado en el caso; los pagos salen de lo registrado en Finanzas.</Fuente>
          <section aria-label="Archivos del pedido" className="space-y-2 rounded-lg border border-line bg-canvas-sunken p-3 text-[13px]">
            <h3 className="text-xs font-semibold text-ink-muted">Archivos del pedido (proforma, factura del proveedor, aduana, comprobantes)</h3>
            <Archivos titulo={`Pedido a ${detalle.proveedor}`} sujeto={{ tipo: "supplier_order", id: detalle.id }} docs={detalle.documents} tipo="oc" />
          </section>
        </Drawer>
      ) : null}
      {hoja ? <HojaPedido pedido={hoja.pedido} init={hoja.init} onClose={() => setHoja(null)} /> : null}
      {porPagar ? <HojaPagar item={porPagar} onClose={() => setPagando(null)} /> : null}
      {quitando ? <ConfirmDialog title="Quitar el pedido" lines={[`${quitando.proveedor} · ${montoOriginal(quitando)}`, "Queda en el Registro con quién lo quitó y por qué. Se puede devolver con «Deshacer»."]} requireReason reasonMax={500} confirmLabel="Quitar el pedido"
        onCancel={() => setQuitando(null)} onConfirm={(motivo) => { const x = quitando; setQuitando(null); setAbierto(null); void guardar({ k: "pedido_quitar", id: x.id, version: x.version, nombre: x.proveedor, motivo }); }} /> : null}
      {quitandoDirecto ? <ConfirmDialog title="Quitar este pago al proveedor" lines={[`${fmtDate(quitandoDirecto.fecha)} · $${quitandoDirecto.monto.toLocaleString("es-CL")} (${quitandoDirecto.socio === "sebastian" ? "Sebastián" : "Tatiana"})`, "Primero se vacía a qué se separó, luego se quita el pago y los pedidos que pagaba vuelven a «sin pagar». Queda en el Registro con tu motivo. «Deshacer» lo devuelve todo."]} requireReason reasonMax={500} confirmLabel="Quitar este pago"
        onCancel={() => setQuitandoDirecto(null)} onConfirm={(motivo) => { const m = quitandoDirecto; setQuitandoDirecto(null); setAbierto(null); void guardar({ k: "pago_directo_quitar", id: m.id, motivo }); }} /> : null}
      {quitandoPago ? <ConfirmDialog title="Quitar el pago" lines={[`${quitandoPago.p.proveedor} · ${quitandoPago.texto}`, "El pago deja de contar y el pedido vuelve a deber ese monto. Queda en el Registro con tu motivo. «Deshacer» lo devuelve."]} requireReason reasonMax={500} confirmLabel="Quitar el pago"
        onCancel={() => setQuitandoPago(null)} onConfirm={(motivo) => { const x = quitandoPago; setQuitandoPago(null); void guardar({ k: "pago_quitar", grupo: x.grupo, etiqueta: `${x.p.proveedor}, ${x.texto}`, motivo }); }} /> : null}
    </div>
  );
}
