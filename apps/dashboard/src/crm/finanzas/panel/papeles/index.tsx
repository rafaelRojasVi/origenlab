/**
 * The «Papeles» tab of «Finanzas (nuevo)»: every document in one place, one finance table at a time —
 * sales invoices, purchase invoices, invoices still to issue, client orders, the supplier orders' other papers
 * and what is missing per sale. A row opens its fields in a drawer and its files in the shared viewer;
 * «Descargar para Excel» downloads the view that is open.
 */
import { useState, type ReactNode } from "react";
import { Button, fmtDate, toast } from "../../../ui";
import { ChipBar } from "../../nueva/ChipBar";
import { Monto } from "../kit/Monto";
import { CederFactura, loQueFalta, PagosDeFactura } from "../ventas/CicloFactoring";
import { CesionAcciones } from "../ventas/CesionAcciones";
import { FinShell } from "../shell/FinShell";
import type { Panel } from "../shell/store";
import { CompraTable, SIN_NO_INCLUIR } from "./CompraTable";
import { OtrosTable } from "./OtrosTable";
import { LigarAnticipo } from "../kit/LigarAnticipo";
import { DocDrawer } from "./DocDrawer";
import { EmitirTable } from "./EmitirTable";
import { FaltanView } from "./FaltanView";
import { compraKey, conIva, contar, csvFilas, csvTexto, estadoFactura, facturaKey, mesLabel, quienPago, TIPO_COMPRA, ventaAnterior, ventaOf } from "./papelesView";
import { OcTable } from "./OcTable";
import { PedidosView } from "./PedidosView";
import { ImportacionesView } from "./ImportacionesView";
import { LinkVenta } from "./Piezas";
import { facturasCompra, facturasVenta, type Modo } from "./tipos";
import { VentaTable } from "./VentaTable";

const MODOS: Array<{ id: Modo; label: string }> = [{ id: "venta", label: "Facturas de venta" }, { id: "compra", label: "Facturas de compra" }, { id: "emitir", label: "Por emitir" }, { id: "oc", label: "Órdenes de compra" }, { id: "pedidos", label: "Pedidos a proveedor" }, { id: "otros", label: "Otros papeles" }, { id: "faltan", label: "Faltan" }, { id: "importaciones", label: "Importaciones" }];

function descargar(S: Panel["S"], modo: Modo) {
  const nombre = `papeles-${modo}-${S.calendario.hoy.replace(/-/g, "")}.csv`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csvTexto(csvFilas(S, modo))], { type: "text/csv;charset=utf-8" }));
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Descargado ${nombre}: se abre en Excel`);
}

type Abierto = { tipo: "venta" | "compra" | "emitir"; key: string } | null;

function PapelesBody({ S, ir, guardar, guardando, refrescar, registrarAbrir }: Panel) {
  const [modo, setModo] = useState<Modo>("venta");
  const [abierto, setAbierto] = useState<Abierto>(null);
  const cuenta = contar(S);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Papeles</h2>
          <p className="mt-1 max-w-3xl text-[13px] text-ink-muted">Todos los documentos en un solo lugar: las facturas que emitimos, las que recibimos, las que faltan emitir, las órdenes de compra, los pedidos a proveedor (con su costo, su pago y lo que vuelve de cada venta), los otros papeles de los pedidos a proveedor (DIN, flete, comprobantes) y lo que falta para cerrar cada venta, más las importaciones (DIN, flete y agente de cada envío). Una factura «financiada» es una que cedimos a una financiera: financiamiento de factura (factoring).</p>
        </div>
        {modo === "importaciones" ? null : <Button variant="secondary" onClick={() => descargar(S, modo)}>Descargar para Excel</Button>}
      </div>
      <ChipBar label="Qué papeles ver" value={modo} onChange={setModo} options={MODOS.map((m) => ({ ...m, ...(m.id === "importaciones" ? {} : { count: cuenta[m.id] }) }))} />
      {modo === "venta" ? <VentaTable S={S} ir={ir} onOpen={(f) => setAbierto({ tipo: "venta", key: facturaKey(f) })} /> : null}
      {modo === "compra" ? <CompraTable S={S} ir={ir} refrescar={refrescar} onOpen={(c) => setAbierto({ tipo: "compra", key: compraKey(c) })} /> : null}
      {modo === "emitir" ? <EmitirTable S={S} ir={ir} refrescar={refrescar} onOpen={(x) => setAbierto({ tipo: "emitir", key: x.caso })} /> : null}
      {modo === "oc" ? <OcTable S={S} ir={ir} guardar={guardar} guardando={guardando} /> : null}
      {modo === "pedidos" ? <PedidosView S={S} ir={ir} guardar={guardar} guardando={guardando} registrarAbrir={registrarAbrir} /> : null}
      {modo === "otros" ? <OtrosTable S={S} ir={ir} /> : null}
      {modo === "faltan" ? <FaltanView S={S} ir={ir} /> : null}
      {modo === "importaciones" ? <ImportacionesView S={S} guardar={guardar} /> : null}
      <Abierta S={S} ir={ir} abierto={abierto} cerrar={() => setAbierto(null)} />
    </div>
  );
}

/** The drawer of the open row, read from the snapshot on every render so an undo or an attach shows at once. */
function Abierta({ S, ir, abierto, cerrar }: Pick<Panel, "S" | "ir"> & { abierto: Abierto; cerrar: () => void }) {
  if (!abierto) return null;
  const enlace = (id: string) => <LinkVenta S={S} caso={id} ir={(t, i) => { cerrar(); ir(t, i); }} />;
  if (abierto.tipo === "venta") {
    const f = facturasVenta(S).find((x) => facturaKey(x) === abierto.key);
    if (!f) return null;
    const e = estadoFactura(S, f);
    const fi = f.cedida ? S.financiamientos.items.find((x) => x.factura === f.folio) : undefined;
    return (
      <DocDrawer onClose={cerrar} titulo={f.folio ? `Factura N.º ${f.folio}` : "Factura nueva"} subtitulo={`${f.cliente} · ${fmtDate(f.fecha)}`} archivos={{ sujeto: { tipo: "invoice", id: f.id }, docs: f.documents, tipo: "factura" }}
        campos={[["Razón social de la factura", f.cliente], ["Neto", <Monto clp={f.neto} />], ["IVA", <Monto clp={f.iva} />], ["Total con IVA", <Monto clp={f.total_con_iva} />], [f.cedida ? "Depositado por la financiera (con IVA)" : "Cobrado (con IVA)", <Monto clp={f.pagado} />], ["Saldo (con IVA)", <Monto clp={f.saldo} />], ["Estado", e.label],
          ...(e.nota ? [["Detalle", <span className="whitespace-normal text-left">{e.nota}</span>] as [string, ReactNode]] : []),
          ...(fi ? [["Financiada por", `${fi.factora}, el ${fmtDate(fi.cedida_el)}`] as [string, ReactNode], ["Cedido (con IVA)", <Monto clp={fi.monto_cedido_con_iva} base="con_iva" />] as [string, ReactNode],
            ["Depositado (con IVA)", fi.falta_liquidacion ? "todavía no" : <Monto clp={fi.depositado} base="con_iva" />] as [string, ReactNode], ["Retenido (con IVA)", <Monto clp={fi.retenido} base="con_iva" />] as [string, ReactNode],
            ["Descuento (costo de la venta)", fi.falta_liquidacion ? "se sabe al depositar" : <Monto clp={fi.descuento_perdido} base="con_iva" />] as [string, ReactNode],
            ...(loQueFalta(fi) ? [["Lo que todavía se espera", <span className="whitespace-normal text-left">{loQueFalta(fi)}</span>] as [string, ReactNode]] : [])] : []),
          ["Venta", ventaOf(S, f.caso) ? enlace(f.caso ?? "") : ventaAnterior(S, f) ? `anterior al ${fmtDate(S.meta.inicio_cuentas)}` : "sin venta ligada"]]}
        extra={<div className="space-y-3">
          {fi ? <section aria-label="Financiamiento de factura (factoring)" className="rounded-lg border border-line bg-canvas-sunken p-3 text-[13px]"><h3 className="text-xs font-semibold text-ink-muted">Financiamiento de factura (factoring)</h3><CesionAcciones i={fi} /></section> : <div className="flex flex-wrap gap-2"><CederFactura f={f} quiet={false} /></div>}
          <PagosDeFactura f={f} />
          {ventaOf(S, f.caso) ? <div className="flex flex-wrap gap-2"><LigarAnticipo v={ventaOf(S, f.caso)!} folio={f.folio} /></div> : null}
        </div>}
        fuente={`${f.fuente || "sin dato"}. Montos de la factura: neto, IVA y total con IVA.`} />
    );
  }
  if (abierto.tipo === "compra") {
    const c = facturasCompra(S).find((x) => compraKey(x) === abierto.key);
    if (!c) return null;
    return (
      <DocDrawer onClose={cerrar} titulo={c.proveedor} subtitulo={`${c.tipo === 34 ? "Factura exenta" : "Factura"} N.º ${c.folio} · ${fmtDate(c.fecha)}`} archivos={{ sujeto: { tipo: "purchase_document", id: c.id }, docs: c.documents, tipo: "factura" }}
        campos={[["Tipo", TIPO_COMPRA[c.clasificacion] ?? c.clasificacion], ["Neto", <Monto clp={c.neto} />], ["IVA recuperable", <Monto clp={c.iva_recuperable} />], ["Total con IVA", <Monto clp={c.total_con_iva} />], ["Pagó", quienPago(c.pagado_por) ?? (c.clasificacion === "personal" ? "no aplica" : "falta dato")], ["Mes del SII", mesLabel(c.periodo_sii) ?? "sin mes"], ["Venta", ventaOf(S, c.caso) ? enlace(c.caso ?? "") : c.clasificacion === "personal" ? "ninguna" : "sin venta"]]}
        fuente={`${c.fuente || "sin dato"}.`}
        extra={c.clasificacion === "personal" ? (
          <section className="space-y-2 rounded-lg border border-line bg-canvas-sunken p-3 text-[13px] text-ink-muted">
            <p>Una compra personal debe quedar como «No incluir» en el Registro de Compras del SII, antes de presentar el F29 de su mes: no da crédito ni es gasto de la empresa.</p>
            {conIva(c) || c.no_incluir ? <p className="text-[12px]"><b>Qué hacer:</b> {SIN_NO_INCLUIR}</p> : null}
          </section>) : null} />
    );
  }
  const x = S.facturas.por_emitir.find((y) => y.caso === abierto.key);
  if (!x) return null;
  return (
    <DocDrawer onClose={cerrar} titulo={x.cliente} subtitulo={x.cotizacion ? `Cotización ${x.cotizacion}` : undefined}
      campos={[["Venta con IVA", <Monto clp={x.venta_con_iva} />], ["Ya facturado con IVA", <Monto clp={x.ya_facturado_con_iva} />], ["Falta facturar con IVA", <Monto clp={x.falta_facturar_con_iva} />], ["Venta", enlace(x.caso)]]}
      fuente={`${x.fuente}.`} />
  );
}

export function PapelesTab() {
  return <FinShell active="papeles">{(p) => <PapelesBody {...p} />}</FinShell>;
}
