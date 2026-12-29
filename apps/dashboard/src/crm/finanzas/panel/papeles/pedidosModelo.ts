/**
 * «Pedidos a proveedor»: what the view and «Hay que pagar ahora» compute from the snapshot. No money is calculated here
 * (the API sends every figure): this only picks, orders, words and adapts rows for the sheets of the current Finanzas.
 */
import type { SupplierOrder } from "../../financeApi";
import { payText } from "../../HoyColumns";
import { casosDe, type VentaCobro } from "../../nueva/PagarSheet";
import type { GastoRow } from "../../nueva/gastosApi";
import { nombreDeCaso, nombreVenta } from "../kit/cliente";
import type { MovimientoSocio, PanelSnapshot, PedidoFila } from "../snapshot/types";

export type PedidoChip = "todos" | "sin_pagar" | "pagados" | "sin_venta";
export const PEDIDO_CHIPS: Array<{ id: PedidoChip; label: string; pred: (p: PedidoFila) => boolean }> = [
  { id: "todos", label: "Todos", pred: () => true },
  { id: "sin_pagar", label: "Sin pagar", pred: (p) => !p.pagado_el },
  { id: "pagados", label: "Pagados", pred: (p) => !!p.pagado_el },
  { id: "sin_venta", label: "Sin venta", pred: (p) => p.sin_venta },
];

/** The sales as the «cuánta plata vuelve» table of the payment sheet reads them. */
export const ventasCobro = (S: PanelSnapshot): VentaCobro[] => S.ventas.map((v) => ({ case_id: v.caso_id, sale: { total: v.venta.total_con_iva }, cobrado: v.cobrado_total_con_iva, por_cobrar: v.por_cobrar_con_iva }));

/** The sales a person can pick for an order: every sale of the panel, the ones with no cost line first. */
export const ventasParaPedido = (S: PanelSnapshot): Array<{ id: string; label: string }> =>
  [...S.ventas].sort((a, b) => Number(b.costo.neto === null) - Number(a.costo.neto === null)).map((v) => ({ id: v.caso_id, label: `${nombreVenta(S, v).texto}${v.cotizacion ? ` · ${v.cotizacion}` : ""}${v.costo.neto === null ? " (sin costo)" : ""}` }));

/** The order as the form of an edit wants it (`paid_on` is the day a person typed, not the one derived from payments). */
export const comoPedido = (p: PedidoFila): SupplierOrder => ({
  order_id: p.id, version: p.version, supplier_name: p.proveedor, ordered_on: p.pedido_el, paid_on: p.pagado_el_dicho, amount_original: p.monto_original, currency: p.moneda, amount_clp: p.monto_clp,
  owed_clp: p.debe_clp, expected_arrival_on: p.esperado_el, received_on: p.recibido_el, notes: p.referencia, created_at: "", opportunity_id: p.caso_id, quote_id: p.cotizacion_id, opportunity_title: p.cliente,
});

/** Estimated costs of a sale that no order stands behind (a quote's price): the rows «Registrar el pedido real» replaces. An order whose pesos are still estimated is already an order. */
export const costosEstimados = (S: PanelSnapshot): GastoRow[] => S.salidas.rows.filter((r) => r.estado === "estimado" && !!r.case && !r.refs.supplier_order_id);

/** The WhatsApp message for Sebastián, from the snapshot: what he still has to pay (not what he already sent), our account, each supplier's, and what comes back. */
export function textoParaSebastian(S: PanelSnapshot): string | null {
  const p = S.pedidos.por_pagar;
  const ask = p.transferir.filter((o) => !o.held_clp);
  if (!ask.length) return null;
  const vuelve = casosDe(ask.flatMap((o) => o.parts), ventasCobro(S)).total;
  return payText(ask, ask.reduce((a, o) => a + o.amount_clp, 0), { nosotros: p.nosotros, vuelve: { total: vuelve.venta, cobrado: vuelve.cobrado } });
}

/** Everything the view says about a shipment's freight and customs, in one plain sentence (or null when the order is in pesos / has no shipment). */
export function textoEnvio(p: PedidoFila): string | null {
  const e = p.envio;
  if (!e) return null;
  if (e.estimacion_neto === null) return "falta la estimación de flete y aduana del envío";
  return `≈ ${e.estimacion_neto.toLocaleString("es-CL")} neto para todo el envío (${e.ventas} ${e.ventas === 1 ? "venta" : "ventas"})`;
}

export const pedidosVisibles = (S: PanelSnapshot, chip: PedidoChip, q: string): PedidoFila[] => {
  const pred = PEDIDO_CHIPS.find((c) => c.id === chip)?.pred ?? (() => true);
  const t = q.trim().toLowerCase();
  return S.pedidos.items.filter((p) => pred(p) && (!t || t.split(/\s+/).every((w) => [p.proveedor, p.referencia ?? "", p.cliente ?? "", p.moneda, ...p.ventas.map((v) => nombreDeCaso(S, v.caso_id, v.cliente).buscar)].join(" ").toLowerCase().includes(w))));
};
export const contarPedidos = (S: PanelSnapshot): Record<PedidoChip, number> => Object.fromEntries(PEDIDO_CHIPS.map((c) => [c.id, S.pedidos.items.filter(c.pred).length])) as Record<PedidoChip, number>;

/** The CSV of the orders shown. */
export function csvPedidos(rows: PedidoFila[]): Array<Array<string | number>> {
  return [["Proveedor", "Referencia", "Moneda", "Monto original", "Pesos", "Dólar usado", "Pagado el", "Pagó", "Llegada esperada", "Recibido el", "Día supuesto de pago", "Flete y aduana del envío (neto)", "Ventas", "Archivos"],
    ...rows.map((p) => [p.proveedor, p.referencia ?? "", p.moneda, p.monto_original, p.monto_clp ?? "", p.dolar ? `${p.dolar.tasa}${p.dolar.estimado ? " (estimado)" : ""}` : "", p.pagado_el ?? "", p.pagado_por ?? "", p.esperado_el ?? "", p.recibido_el ?? "", p.fecha_supuesta ?? "",
      p.envio?.estimacion_neto ?? "", p.ventas.map((v) => v.cliente).join(" / "), p.documents.length])];
}

/** The payments sent straight to the supplier (`pay-orders-by-partner`) that were split to this order: each can be taken back with «Quitar este pago». */
export const pagosDirectosDe = (S: PanelSnapshot, pedidoId: string): MovimientoSocio[] =>
  S.movimientos.socios.filter((m) => !m.quitada_por && m.pagado_a === "proveedor" && (m.asignaciones ?? []).some((a) => a.destino.tipo === "supplier_order" && a.destino.id === pedidoId));
