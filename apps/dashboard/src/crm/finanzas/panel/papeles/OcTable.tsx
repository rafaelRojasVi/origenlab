/** «Órdenes de compra»: every order attached to a sale (the client's OC and our order to the supplier), plus the sales with no client OC. */
import { useState } from "react";
import { fetchCaseDocumentUrl } from "../../../caseDocuments";
import { Badge } from "../../../ui";
import { DocViewer } from "../../nueva/DocViewer";
import { FinTable, type Col } from "../../nueva/FinTable";
import type { OrdenCompra } from "../snapshot/types";
import type { Panel } from "../shell/store";
import { filasOc, ventaOf, type FilaOc } from "./papelesView";
import { fechaCorta, LinkVenta } from "./Piezas";

const TIPO = { cliente: "OC del cliente", proveedor: "Pedido a proveedor" } as const;
const ctype = (f: string) => (/\.png$/i.test(f) ? "image/png" : /\.jpe?g$/i.test(f) ? "image/jpeg" : "application/pdf");
const doc = (o: OrdenCompra) => ({ id: o.id, kind: TIPO[o.tipo], filename: o.archivo, content_type: ctype(o.archivo), byte_size: 0, attached_at: o.fecha, attached_by: "" });

export function OcTable({ S, ir }: Pick<Panel, "S" | "ir">) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const vista = (S.facturas.ocs ?? []).find((o) => o.id === abierta);
  const filas = filasOc(S), faltan = filas.filter((r) => r.falta).length;
  const caso = (r: FilaOc) => (r.oc ? r.oc.caso : r.falta.caso_id), cliente = (r: FilaOc) => (r.oc ? r.oc.cliente : r.falta.cliente);
  const cols: Col<FilaOc>[] = [
    { key: "tipo", label: "Qué es", cell: (r) => (r.oc?.tipo === "proveedor" ? <Badge tone="neutral">Pedido a proveedor</Badge> : <Badge tone="info">OC del cliente</Badge>) },
    { key: "venta", label: "Venta", cell: (r) => <span className="block max-w-[12rem] truncate" title={cliente(r)}>{ventaOf(S, caso(r)) ? <LinkVenta S={S} caso={caso(r)} ir={ir} texto={cliente(r)} /> : <>{cliente(r)} <span className="text-ink-faint">· anterior al inicio de las cuentas</span></>}</span> },
    { key: "orden", label: "Orden", cell: (r) => (r.oc ? <span className="block max-w-[12rem] truncate" title={r.oc.archivo}>{r.oc.numero ? `N.º ${r.oc.numero}` : <span className="text-ink-faint">sin número anotado</span>}<span className="block truncate text-[11px] text-ink-faint">{r.oc.archivo}</span></span> : <Badge tone="warn">Falta la OC</Badge>) },
    { key: "fecha", label: "Adjuntada el", align: "right", cell: (r) => (r.oc ? fechaCorta(r.oc.fecha, S.calendario.hoy) : "") },
  ];
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-ink-muted">Órdenes adjuntas: <b className="text-ink">{filas.length - faltan}</b> · Ventas sin la OC del cliente: <b className="text-ink">{faltan}</b></p>
      <FinTable label="Órdenes de compra de clientes y pedidos a proveedores" cols={cols} rows={filas} rowKey={(r) => (r.oc ? r.oc.id : `falta-${r.falta.caso_id}`)} maxHeight="none" onOpen={(r) => (r.oc ? setAbierta(r.oc.id) : ir("ventas", r.falta.caso_id))}
        empty={<><b className="text-ink">No hay órdenes de compra adjuntas.</b></>} />
      {vista ? <DocViewer title={vista.cliente} docs={(S.facturas.ocs ?? []).filter((o) => o.caso === vista.caso).map(doc)} docId={vista.id} getUrl={(id) => fetchCaseDocumentUrl(vista.caso, id)} onSelect={setAbierta} onClose={() => setAbierta(null)} /> : null}
      <p className="text-[11px] text-ink-faint">Una fila abre el archivo; ← → pasan por las órdenes de la misma venta. «OC del cliente» es la orden que el cliente nos mandó; «Pedido a proveedor» es la nuestra al proveedor (un pedido puede servir a varias ventas). La fecha es el día en que se adjuntó al caso, no la de la orden.</p>
    </div>
  );
}
