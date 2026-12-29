/**
 * The two sheets of the current Finanzas that the new section mounts for supplier orders — «Pedido a proveedor» (add, edit) and the
 * «Hay que pagar ahora» sheet of one order (papers, who it is for, where to pay, how Sebastián pays) — with every save going through
 * the panel's store: one command, one reload (so the partner cards and the calendar move), one toast with «Deshacer».
 */
import { supplierOf } from "../../HoyColumns";
import type { HoyTransfer } from "../../financeApi";
import { PagarSheet, type PagarStore } from "../../nueva/PagarSheet";
import { PedidoSheet, type PedidoInit } from "../../nueva/PedidoSheet";
import { comoPedido, ventasCobro, ventasParaPedido } from "../papeles/pedidosModelo";
import { usePanel } from "../shell/store";
import type { PedidoFila } from "../snapshot/types";

/** Add a supplier order (`init` can start it for a sale and an amount) or edit one (`pedido`). */
export function HojaPedido({ pedido, init, onClose }: { pedido?: PedidoFila; init?: Omit<PedidoInit, "existing">; onClose: () => void }) {
  const { S, guardar, guardando } = usePanel();
  return (
    <PedidoSheet today={S.meta.fecha_datos} init={pedido ? { existing: comoPedido(pedido) } : init} cases={ventasParaPedido(S)} busy={guardando} error={null} onClose={onClose}
      onSave={(args) => void guardar({ k: "pedido_guardar", args, antes: pedido ?? null }, { alTerminar: onClose })} />
  );
}

/** What the payment sheet saves with, as `Accion`s of this order. */
export function pagarStore(p: ReturnType<typeof usePanel>, item: HoyTransfer | null, cerrar: () => void): PagarStore {
  const who = item ? supplierOf(item.supplier) : "";
  const partes = item?.parts ?? [];
  return {
    pagar: ({ to, fecha, monto, archivo }) => p.guardar({ k: "pago_pedidos", pedidoIds: partes.map((x) => x.order_id), pagadoA: to, fecha, monto, proveedor: who, comprobante: archivo }),
    payee: (a) => p.guardar({ k: "payee", ...a }),
    adjuntar: (orderId, archivo) => p.guardar({ k: "adjuntar", sujeto: "supplier_order", id: orderId, archivo, tipo: "oc" }),
    tatiana: () => { cerrar(); p.registrarAbrir({ tipo: "pago_proveedor", socio: "tatiana", pedidoId: partes[0]?.order_id, nota: `${item?.supplier ?? ""}: lo pagó Tatiana` }); },
  };
}

export function HojaPagar({ item, onClose }: { item: HoyTransfer; onClose: () => void }) {
  const p = usePanel();
  return <PagarSheet item={item} ventas={ventasCobro(p.S)} nosotros={p.S.pedidos.por_pagar.nosotros} today={p.S.meta.fecha_datos} onClose={onClose} onDone={() => undefined /* the sheet closes by itself when the order leaves «Hay que pagar» */} store={pagarStore(p, item, onClose)} />;
}
