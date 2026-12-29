/** «Otros papeles»: the supplier orders of the sales and the papers hung on each (proforma, supplier invoice, customs / DIN, freight, payment receipts). */
import { fmtDate } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { PorMes } from "../kit/PorMes";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Archivos } from "../docs/Archivos";
import { nombreDeCaso } from "../kit/cliente";
import { Termino } from "../kit/Glosario";
import type { Panel } from "../shell/store";
import type { PedidoProveedor } from "../snapshot/types";
import { ventaOf } from "./papelesView";
import { fechaCorta, LinkVenta } from "./Piezas";

export function OtrosTable({ S, ir }: Pick<Panel, "S" | "ir">) {
  const lista = S.facturas.pedidos ?? [], hoy = S.calendario.hoy;
  const cols: Col<PedidoProveedor>[] = [
    { key: "prov", label: "Pedido a proveedor", cell: (p) => <span className="block max-w-[12rem] whitespace-normal leading-snug"><span className="block truncate" title={p.proveedor}>{p.proveedor}</span>{p.fecha ? <small className="block text-xs text-ink-muted">del {fechaCorta(p.fecha, hoy)}</small> : null}<span className="mt-1 block"><Archivos titulo={p.proveedor} sujeto={{ tipo: "supplier_order", id: p.id }} docs={p.documents} tipo="otro" /></span></span> },
    { key: "venta", label: "Venta", cell: (p) => { const n = nombreDeCaso(S, p.caso, p.cliente); return <span className="block max-w-[12rem] whitespace-normal py-1 leading-snug">{ventaOf(S, p.caso) ? <LinkVenta S={S} caso={p.caso} ir={ir} texto={n.corto} /> : <span className="text-ink-faint">{p.cliente ?? "otra venta"}</span>}{n.razon ? <small className="block text-xs text-ink-muted">factura a nombre de {n.razon}</small> : null}</span>; } },
    { key: "monto", label: "Monto y pago", align: "right", cell: (p) => <span className="block leading-snug"><span className="tabular-nums">{p.moneda} {Number(p.monto_original).toLocaleString("es-CL", { maximumFractionDigits: 2 })}</span><span className="block">{p.pagado_el ? <Badge tone="good">pagado el {fmtDate(p.pagado_el)}</Badge> : <Badge tone="warn">sin pagar</Badge>}</span></span> },
  ];
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-ink-muted">Pedidos a proveedor con sus papeles: <b className="text-ink">{lista.length}</b> · Con al menos un archivo: <b className="text-ink">{lista.filter((p) => p.documents.length).length}</b></p>
      <PorMes filas={lista} fecha={(p) => p.fecha ?? null} unidad={["pedido", "pedidos"]}>{(rows) => <FinTable label="Pedidos a proveedor y sus papeles" cols={cols} rows={rows} rowKey={(p) => p.id} maxHeight="none" empty={<><b className="text-ink">No hay pedidos a proveedor.</b></>} />}</PorMes>
      <p className="text-xs text-ink-faint">Aquí están la proforma, la factura del proveedor, la <Termino id="din" />, el flete, la aduana y los comprobantes de pago de cada pedido. El monto es el del pedido, en su moneda y como lo anotó el caso. Las facturas de compra del SII (con IVA) están en «Facturas de compra».</p>
    </div>
  );
}
