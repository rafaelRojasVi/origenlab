/**
 * The «Papeles» tab of «Finanzas (nuevo)»: every document in one place, one finance table at a time —
 * sales invoices, purchase invoices, invoices still to issue, client orders, the supplier orders' other papers
 * and what is missing per sale. A row opens its fields in a drawer and its files in the shared viewer;
 * «Descargar para Excel» downloads the view that is open.
 */
import { useState, type ReactNode } from "react";
import { Button, fmtDate, toast } from "../../../ui";
import { nombreVenta, ventaDeFactura } from "../kit/cliente";
import { Termino } from "../kit/Glosario";
import { Plegable } from "../kit/Plegable";
import { AVISO_NO_INCLUIR } from "../shell/palabras";
import { estadoF29 } from "../shell/f29";
import { Monto } from "../kit/Monto";
import { CederFactura, loQueFalta, PagosDeFactura } from "../ventas/CicloFactoring";
import { CesionAcciones } from "../ventas/CesionAcciones";
import { FinShell } from "../shell/FinShell";
import type { Panel } from "../shell/store";
import { CompraTable, SIN_NO_INCLUIR } from "./CompraTable";
import { OtrosTable } from "./OtrosTable";
import { LigarAnticipo } from "../kit/LigarAnticipo";
import { Chips } from "./Chips";
import { DocDrawer } from "./DocDrawer";
import { EmitirTable } from "./EmitirTable";
import { FaltanView } from "./FaltanView";
import { compraKey, conIva, contar, csvFilas, csvTexto, estadoFactura, facturaKey, mesLabel, nombreDeFactura, quienPago, TIPO_COMPRA, ventaAnterior, ventaOf } from "./papelesView";
import { OcTable } from "./OcTable";
import { PedidosView } from "./PedidosView";
import { ImportacionesView } from "./ImportacionesView";
import { LinkVenta } from "./Piezas";
import { facturasCompra, facturasVenta, type Compra, type Modo } from "./tipos";
import { VentaTable } from "./VentaTable";

/** In the order a partner uses them: what is owed to us, what is missing, then the rest. The first ones stay in view on a phone; «Más» opens the others. */
const MODOS: Array<{ id: Modo; label: string }> = [{ id: "venta", label: "Facturas de venta" }, { id: "faltan", label: "Faltan" }, { id: "compra", label: "Facturas de compra" }, { id: "emitir", label: "Por emitir" }, { id: "oc", label: "Órdenes de compra" }, { id: "pedidos", label: "Pedidos a proveedor" }, { id: "otros", label: "Otros papeles" }, { id: "importaciones", label: "Importaciones" }];
const VISIBLES_EN_CELULAR = 3;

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
  // The invoices from before the accounts started: the same tables over the older lists, folded under the current ones.
  const antes = S.anteriores ? { ...S, facturas: { ...S.facturas, ventas: S.anteriores.facturas_venta, compras: S.anteriores.facturas_compra } } : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Papeles</h2>
          <p className="mt-1 max-w-3xl text-[13px] text-ink-muted">Todos los documentos, una tabla a la vez.</p>
        </div>
        {modo === "importaciones" ? null : <Button variant="secondary" onClick={() => descargar(S, modo)}>Descargar esta tabla (CSV)</Button>}
      </div>
      <Chips label="Qué papeles ver" value={modo} onChange={setModo} options={MODOS.map((m) => ({ ...m, ...(m.id === "importaciones" ? {} : { count: cuenta[m.id] }) }))} visibles={VISIBLES_EN_CELULAR} />
      {modo === "venta" ? <VentaTable S={S} ir={ir} onOpen={(f) => setAbierto({ tipo: "venta", key: facturaKey(f) })} /> : null}
      {modo === "venta" && antes && antes.facturas.ventas.length ? <Plegable className="mt-3" titulo={<b className="text-[15px] text-ink">Antes del 1 de diciembre · {antes.facturas.ventas.length} facturas</b>}><VentaTable S={antes} ir={ir} onOpen={(f) => setAbierto({ tipo: "venta", key: facturaKey(f) })} /></Plegable> : null}
      {modo === "compra" ? <CompraTable S={S} ir={ir} refrescar={refrescar} onOpen={(c) => setAbierto({ tipo: "compra", key: compraKey(c) })} /> : null}
      {modo === "compra" && antes && antes.facturas.compras.length ? <Plegable className="mt-3" titulo={<b className="text-[15px] text-ink">Antes del 1 de diciembre · {antes.facturas.compras.length} facturas</b>}><CompraTable S={antes} ir={ir} refrescar={refrescar} onOpen={(c) => setAbierto({ tipo: "compra", key: compraKey(c) })} /></Plegable> : null}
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
    const f = [...facturasVenta(S), ...(S.anteriores?.facturas_venta ?? [])].find((x) => facturaKey(x) === abierto.key);
    if (!f) return null;
    const e = estadoFactura(S, f);
    const fi = f.cedida ? S.financiamientos.items.find((x) => x.factura === f.folio) : undefined;
    const nom = nombreDeFactura(S, f), vta = ventaDeFactura(S, f);
    return (
      <DocDrawer onClose={cerrar} titulo={f.folio ? `Factura N.º ${f.folio}` : "Factura nueva"} subtitulo={`${nom.texto} · ${fmtDate(f.fecha)}`} archivos={{ sujeto: { tipo: "invoice", id: f.id }, docs: f.documents, tipo: "factura" }}
        campos={[["Factura a nombre de", f.cliente], ["Neto", <Monto clp={f.neto} base="neto" />], ["IVA (19 %)", <Monto clp={f.iva} base="iva" />], ["Total", <Monto clp={f.total_con_iva} base="con_iva" />], [f.cedida ? "Depositado por la financiera" : "Cobrado", <Monto clp={f.pagado} base="con_iva" />], ["Saldo", <Monto clp={f.saldo} base="con_iva" />], ["Estado", e.label],
          ...(e.nota ? [["Detalle", <span className="whitespace-normal text-left">{e.nota}</span>] as [string, ReactNode]] : []),
          ...(fi ? [["Financiada por", `${fi.factora}, el ${fmtDate(fi.cedida_el)}`] as [string, ReactNode], ["Cedido (con IVA)", <Monto clp={fi.monto_cedido_con_iva} base="con_iva" />] as [string, ReactNode],
            ["Depositado (con IVA)", fi.falta_liquidacion ? "todavía no" : <Monto clp={fi.depositado} base="con_iva" />] as [string, ReactNode], ["Retenido (con IVA)", <Monto clp={fi.retenido} base="con_iva" />] as [string, ReactNode],
            ["Descuento (costo de la venta)", fi.falta_liquidacion ? "se sabe al depositar" : <span><Monto clp={fi.descuento_perdido} base="con_iva" /> ({String(fi.descuento_pct).replace(".", ",")} % de lo cedido)</span>] as [string, ReactNode],
            ...(loQueFalta(fi) ? [["Lo que todavía se espera", <span className="whitespace-normal text-left">{loQueFalta(fi)}</span>] as [string, ReactNode]] : [])] : []),
          ["Venta", vta ? enlace(vta.caso_id) : ventaAnterior(S, f) ? `anterior al ${fmtDate(S.meta.inicio_cuentas)}` : "sin venta ligada"]]}
        extra={<div className="space-y-3">
          {fi ? <section aria-label="Financiamiento de factura (factoring)" className="rounded-lg border border-line bg-canvas-sunken p-3 text-[13px]"><h3 className="text-xs font-semibold text-ink-muted">Financiamiento de factura (factoring)</h3><CesionAcciones i={fi} /></section> : <div className="flex flex-wrap gap-2"><CederFactura f={f} quiet={false} /></div>}
          <PagosDeFactura f={f} />
          {vta ? <div className="flex flex-wrap gap-2"><LigarAnticipo v={vta} folio={f.folio} /></div> : null}
        </div>}
        fuente={`${f.fuente || "sin dato"}. Montos de la factura: neto, IVA y total con IVA.`} />
    );
  }
  if (abierto.tipo === "compra") {
    const c = ([...facturasCompra(S), ...(S.anteriores?.facturas_compra ?? [])] as Compra[]).find((x) => compraKey(x) === abierto.key);
    if (!c) return null;
    return (
      <DocDrawer onClose={cerrar} titulo={c.proveedor} subtitulo={`${c.tipo === 34 ? "Factura exenta" : "Factura"} N.º ${c.folio} · ${fmtDate(c.fecha)}`} archivos={{ sujeto: { tipo: "purchase_document", id: c.id }, docs: c.documents, tipo: "factura" }}
        campos={[["Tipo", TIPO_COMPRA[c.clasificacion] ?? c.clasificacion], ["Neto", <Monto clp={c.neto} base="neto" />], ["IVA recuperable", <Monto clp={c.iva_recuperable} base="iva" />], ["Total", <Monto clp={c.total_con_iva} base="con_iva" />], ["Pagó", quienPago(c.pagado_por) ?? (c.clasificacion === "personal" ? "no aplica" : "falta dato: nadie ha anotado quién la pagó")], ["Mes del SII", mesLabel(c.periodo_sii) ?? "sin mes"], ["Venta", ventaOf(S, c.caso) ? enlace(ventaOf(S, c.caso)!.caso_id) : c.clasificacion === "personal" ? "ninguna" : c.caso ? `${c.caso} (hay más de una venta con ese nombre)` : "sin venta"]]}
        fuente={`${c.fuente || "sin dato"}.`}
        extra={c.clasificacion === "personal" ? (
          <section className="space-y-2 rounded-lg border border-line bg-canvas-sunken p-3 text-[13px] text-ink-muted">
            <p>Una compra personal debe quedar como <Termino id="no_incluir" /> en el Registro de Compras del SII, antes de presentar el <Termino id="f29" /> de su mes: no da crédito de IVA ni es gasto de la empresa.</p>
            {conIva(c) || c.no_incluir ? <p className="text-[12px]"><b>Qué hacer:</b> {SIN_NO_INCLUIR} {AVISO_NO_INCLUIR}{c.periodo_sii ? ` ${estadoF29(S, c.periodo_sii).texto}` : ""}</p> : null}
          </section>) : null} />
    );
  }
  const x = S.facturas.por_emitir.find((y) => y.caso === abierto.key);
  if (!x) return null;
  const vx = ventaOf(S, x.caso);
  return (
    <DocDrawer onClose={cerrar} titulo={vx ? nombreVenta(S, vx).texto : x.cliente} subtitulo={x.cotizacion ? `Cotización ${x.cotizacion}` : undefined}
      campos={[["Venta", <Monto clp={x.venta_con_iva} base="con_iva" />], ["Ya facturado", <Monto clp={x.ya_facturado_con_iva} base="con_iva" />], ["Falta facturar", <Monto clp={x.falta_facturar_con_iva} base="con_iva" />], ["Ver la venta", enlace(x.caso)]]}
      fuente={`${x.fuente}.`} />
  );
}

export function PapelesTab() {
  return <FinShell active="papeles">{(p) => <PapelesBody {...p} />}</FinShell>;
}
