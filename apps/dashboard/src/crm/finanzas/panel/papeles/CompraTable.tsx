/** «Facturas de compra»: supplier, type, neto, IVA recuperable, who paid, the SII month, the sale and its files; «No incluir» is a note on what to do on the SII's site. */
import { fmtDate } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { nombreVenta } from "../kit/cliente";
import { Termino } from "../kit/Glosario";
import { Plegable } from "../kit/Plegable";
import { textoPlano } from "../kit/plano";
import { FinTable, type Col } from "../../nueva/FinTable";
import { SiiUpload } from "../../nueva/SiiUpload";
import { AVISO_NO_INCLUIR } from "../shell/palabras";
import { estadoF29 } from "../shell/f29";
import { Archivos } from "../docs/Archivos";
import { Monto } from "../kit/Monto";
import { PorMes } from "../kit/PorMes";
import type { Panel } from "../shell/store";
import { compraKey, comprasOrdenadas, conIva, ivaDelMes, mesLabel, quienPago, TIPO_COMPRA, ventaOf } from "./papelesView";
import { LinkVenta } from "./Piezas";
import { facturasCompra, type Compra } from "./tipos";

/** Where «No incluir» is set: the SII's Registro de Compras. No command does it from here, so the screen says what to do there instead of offering a button. */
export const SIN_NO_INCLUIR = "«No incluir» se marca en el Registro de Compras del SII (sii.cl), en la línea de esa factura, antes de presentar el F29 del mes.";

/** Phone: one compact row per invoice (two lines); the fields, files and the sale are in the drawer a tap opens. */
function FilasCompactas({ rows, onOpen }: { rows: Compra[]; onOpen: (c: Compra) => void }) {
  return (
    <ul aria-label="Facturas de compra (lista corta)" className="divide-y divide-line">
      {rows.map((c) => (
        <li key={compraKey(c)}>
          <button type="button" onClick={() => onOpen(c)} aria-label={`Abrir ${c.proveedor}, factura ${c.folio}`} className="block min-h-11 w-full px-2 py-1.5 text-left hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
            <span className="flex items-baseline justify-between gap-2 text-[13px]"><span className="min-w-0 truncate font-semibold text-ink">{c.proveedor}</span><span className="shrink-0 tabular-nums"><Monto clp={c.total_con_iva} base="con_iva" /></span></span>
            <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-ink-muted"><span>{fmtDate(c.fecha)} · N.º {c.folio}</span><span className="truncate">{c.no_incluir ? "No incluida" : quienPago(c.pagado_por) ?? (c.clasificacion === "personal" ? "personal" : "falta dato")}</span></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function CompraTable({ S, ir, onOpen, refrescar }: Pick<Panel, "S" | "ir" | "refrescar"> & { onOpen: (c: Compra) => void }) {
  const lista = facturasCompra(S), periodo = S.impuestos.proximo_f29?.periodo ?? null, iva = ivaDelMes(S, periodo);
  const desde = lista.map((c) => c.fecha).sort()[0], dinNota = S.facturas.notas?.find((n) => /DIN/.test(n));
  const cols: Col<Compra>[] = [
    // Five columns so the table fits next to the calendar at 1280 px: the type sits under the supplier, the IVA under the neto, the SII month under who paid.
    { key: "prov", label: "Proveedor", cell: (c) => <span className="block max-w-[9rem] whitespace-normal leading-snug"><span className="block truncate" title={`${c.proveedor} · N.º ${c.folio} · ${fmtDate(c.fecha)}`}>{c.proveedor}</span>{c.no_incluir ? <Badge tone="good">No incluida</Badge> : <small className="block text-xs text-ink-muted">{TIPO_COMPRA[c.clasificacion] ?? c.clasificacion}</small>}<span className="mt-1 block" onClick={(e) => e.stopPropagation()}><Archivos titulo={`${c.proveedor} · N.º ${c.folio}`} sujeto={{ tipo: "purchase_document", id: c.id }} docs={c.documents} tipo="factura" /></span></span> },
    { key: "neto", label: "Neto e IVA recuperable", align: "right", cell: (c) => <span className="block leading-snug"><Monto clp={c.neto} base="neto" /><small className="block text-xs text-ink-muted">IVA <Monto clp={c.iva_recuperable} base="iva" /></small></span> },
    { key: "pago", label: "Pagó y mes del SII", cell: (c) => <span className="block leading-snug">{quienPago(c.pagado_por) ?? (c.clasificacion === "personal" ? <span className="text-ink-faint">no aplica</span> : <Badge tone="warn">falta dato</Badge>)}<small className="block text-xs text-ink-muted">{mesLabel(c.periodo_sii) ?? "sin mes"}</small></span> },
    { key: "venta", label: "Venta", align: "right", cell: (c) => (conIva(c)
        ? <span className="block max-w-[9rem] whitespace-normal text-xs leading-snug text-ink-muted" title={`${SIN_NO_INCLUIR} ${AVISO_NO_INCLUIR}`}>{c.no_incluir ? "ya no incluida" : <>pasar a «No incluir» en el SII<small className="block text-ink-faint">{c.periodo_sii ? estadoF29(S, c.periodo_sii).texto : AVISO_NO_INCLUIR}</small></>}</span>
        : ventaOf(S, c.caso) ? <LinkVenta S={S} caso={ventaOf(S, c.caso)!.caso_id} ir={ir} texto={nombreVenta(S, ventaOf(S, c.caso)!).corto} /> : c.clasificacion === "personal" ? <span className="text-ink-faint">ninguna</span> : c.caso ? <span title="Hay más de una venta con ese nombre: abre la factura para ver cuál">{c.caso}</span> : <Badge tone="warn">sin venta</Badge>) },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-ink-muted">
          Facturas de compra desde el {fmtDate(desde)}: <b className="text-ink">{lista.length}</b> · <Termino id="iva" /> recuperable de {mesLabel(periodo) ?? "este mes"} (es el <Termino id="credito" /> que se descuenta en el <Termino id="f29" />): <b className="text-ink"><Monto clp={iva.credito} base="iva" /></b>
          {iva.personal ? <>, de los cuales <Monto clp={iva.personal} base="iva" /> son de una compra personal que falta pasar a «No incluir»</> : null}
        </p>
        <SiiUpload side="compra" onDone={() => void refrescar()} />
      </div>
      <PorMes filas={comprasOrdenadas(S)} fecha={(c) => c.fecha} unidad={["factura", "facturas"]} resumen={(rs) => <b className="font-semibold text-ink"><Monto clp={rs.reduce((a, c) => a + c.total_con_iva, 0)} base="con_iva" /></b>}>
        {(rows, celular) => (celular ? <FilasCompactas rows={rows} onOpen={onOpen} /> : <FinTable label="Facturas de compra, montos en pesos" cols={cols} rows={rows} rowKey={compraKey} maxHeight="none" empty="Todavía no hay facturas de compra." onOpen={onOpen} />)}
      </PorMes>
      <Plegable titulo="Cómo leer esta tabla">
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-faint">
          <li>Neto e IVA recuperable de cada factura, según el SII.</li>
          <li>«Pagó» es lo anotado hasta hoy. Donde dice «falta dato», nadie ha anotado quién pagó.</li>
          <li>{SIN_NO_INCLUIR}</li>
          <li>Los papeles de importación (<Termino id="din" />, flete, aduana) y los de cada pedido están en «Otros papeles».{dinNota ? ` ${textoPlano(dinNota)}` : ""}</li>
        </ul>
      </Plegable>
    </div>
  );
}
