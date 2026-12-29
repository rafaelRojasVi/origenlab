/** «Órdenes de compra»: every order attached to a sale (the client's OC and our order to the supplier), plus the sales with no client OC. */
import { useState } from "react";
import type { FinDocument } from "../../nueva/plataApi";
import { fetchCaseDocumentUrl, useMayAttachCaseDocuments } from "../../../caseDocuments";
import { Button, ConfirmDialog, toast } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { docProblem } from "../../nueva/docsApi";
import { AdjuntarOrden, type TipoOrden } from "../docs/AdjuntarOrden";
import { DocViewer } from "../../nueva/DocViewer";
import { PorMes } from "../kit/PorMes";
import { FinTable, type Col } from "../../nueva/FinTable";
import type { OrdenCompra } from "../snapshot/types";
import type { Panel } from "../shell/store";
import { nombreDeCaso } from "../kit/cliente";
import { Termino } from "../kit/Glosario";
import { filasOc, ventaOf, type FilaOc } from "./papelesView";
import { fechaCorta, LinkVenta } from "./Piezas";

const TIPO = { cliente: "OC del cliente", proveedor: "Pedido a proveedor" } as const;
const ctype = (f: string) => (/\.png$/i.test(f) ? "image/png" : /\.jpe?g$/i.test(f) ? "image/jpeg" : "application/pdf");
const doc = (o: OrdenCompra): FinDocument => ({ id: o.id, kind: TIPO[o.tipo], filename: o.archivo, content_type: o.content_type ?? ctype(o.archivo), byte_size: 0, attached_at: o.fecha, attached_by: "" });

export function OcTable({ S, ir, guardar, guardando }: Pick<Panel, "S" | "ir" | "guardar" | "guardando">) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [quitando, setQuitando] = useState<FinDocument | null>(null);
  const puede = useMayAttachCaseDocuments();
  const [adjuntando, setAdjuntando] = useState<{ caso: string; cliente: string; tipo: TipoOrden } | null>(null);
  const vista = (S.facturas.ocs ?? []).find((o) => o.id === abierta);
  const filas = filasOc(S), faltan = filas.filter((r) => r.falta).length;
  const caso = (r: FilaOc) => (r.oc ? r.oc.caso : r.falta.caso_id), cliente = (r: FilaOc) => (r.oc ? r.oc.cliente : r.falta.cliente);
  const cols: Col<FilaOc>[] = [
    { key: "tipo", label: "Qué es", cell: (r) => <span className="block leading-snug">{r.oc?.tipo === "proveedor" ? <Badge tone="neutral">Pedido a proveedor</Badge> : <Badge tone="info">OC del cliente</Badge>}{r.oc ? <small className="block text-xs text-ink-muted">adjuntada el {fechaCorta(r.oc.fecha, S.calendario.hoy)}</small> : null}</span> },
    { key: "venta", label: "Venta", cell: (r) => { const n = nombreDeCaso(S, caso(r), cliente(r)); return <span className="block max-w-[12rem] whitespace-normal py-1 leading-snug">{ventaOf(S, caso(r)) ? <LinkVenta S={S} caso={caso(r)} ir={ir} texto={n.corto} /> : <>{n.corto} <span className="text-ink-faint">· anterior al inicio de las cuentas</span></>}{n.razon ? <small className="block text-xs text-ink-muted">factura a nombre de {n.razon}</small> : null}</span>; } },
    { key: "orden", label: "Orden", cell: (r) => (r.oc ? <span className="block max-w-[9rem] truncate" title={r.oc.archivo}>{r.oc.numero ? `N.º ${r.oc.numero}` : <span className="text-ink-faint">sin número anotado</span>}<span className="block truncate text-xs text-ink-faint">{r.oc.archivo}</span></span> : <span className="block max-w-[14rem] whitespace-normal"><Badge tone="warn">Falta la OC</Badge>{puede ? <span className="flex flex-wrap gap-1.5"><Button variant="secondary" disabled={guardando} onClick={(e) => { e.stopPropagation(); setAdjuntando({ caso: r.falta.caso_id, cliente: r.falta.cliente, tipo: "purchase_order" }); }} aria-label={`Adjuntar OC del cliente de ${r.falta.cliente}`}>Adjuntar OC del cliente</Button><Button variant="quiet" disabled={guardando} onClick={(e) => { e.stopPropagation(); setAdjuntando({ caso: r.falta.caso_id, cliente: r.falta.cliente, tipo: "supplier_order" }); }} aria-label={`Adjuntar pedido a proveedor de ${r.falta.cliente}`}>Adjuntar pedido a proveedor</Button></span> : null}</span>) },
  ];
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-ink-muted">Órdenes de compra (<Termino id="oc" />) adjuntas: <b className="text-ink">{filas.length - faltan}</b> · Ventas sin la OC del cliente: <b className="text-ink">{faltan}</b></p>
      <PorMes filas={filas} fecha={(r) => r.oc?.fecha ?? null} unidad={["orden", "órdenes"]}>{(rows) => <FinTable label="Órdenes de compra de clientes y pedidos a proveedores" cols={cols} rows={rows} rowKey={(r) => (r.oc ? r.oc.id : `falta-${r.falta.caso_id}`)} maxHeight="none" onOpen={(r) => (r.oc ? setAbierta(r.oc.id) : ir("ventas", r.falta.caso_id))}
        empty={<><b className="text-ink">No hay órdenes de compra adjuntas.</b></>} />}</PorMes>
      {vista ? <DocViewer title={vista.cliente} docs={(S.facturas.ocs ?? []).filter((o) => o.caso === vista.caso).map(doc)} docId={vista.id} getUrl={(id) => fetchCaseDocumentUrl(vista.caso, id)} busy={guardando} onSelect={setAbierta} onClose={() => setAbierta(null)}
        onAttach={puede ? (f) => { const mal = docProblem(f); if (mal) toast(mal, "warn"); else void guardar({ k: "oc_adjuntar", casoId: vista.caso, archivo: f }); } : undefined} onRemove={puede ? (d) => setQuitando(d) : undefined} /> : null}
      {adjuntando ? <AdjuntarOrden casoId={adjuntando.caso} cliente={adjuntando.cliente} tipo={adjuntando.tipo} onClose={() => setAdjuntando(null)} /> : null}
      {quitando ? <ConfirmDialog title="Quitar la orden de la venta" lines={[quitando.filename, "Queda anotado quién la quitó y por qué. No hay «Deshacer»: para devolverla hay que adjuntar el archivo otra vez."]} requireReason reasonMax={500} confirmLabel="Quitar"
        onCancel={() => setQuitando(null)} onConfirm={(motivo) => { const d = quitando; setQuitando(null); void guardar({ k: "oc_quitar", docId: d.id, nombre: d.filename, motivo }); }} /> : null}
      <p className="text-xs text-ink-faint">Una fila abre el archivo; ← → pasan por las órdenes de la misma venta. «OC del cliente» es la orden que el cliente nos mandó; «Pedido a proveedor» es la nuestra al proveedor (un pedido puede servir a varias ventas). La fecha es el día en que se adjuntó al caso, no la de la orden.</p>
    </div>
  );
}
