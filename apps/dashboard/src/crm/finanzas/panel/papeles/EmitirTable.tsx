/** «Por emitir»: sales with something not invoiced yet. Invoices enter when the SII's sales file is uploaded; no button marks one by hand. */
import { useMediaQuery } from "../../../motion";
import { PorMes } from "../kit/PorMes";
import { FinTable, type Col } from "../../nueva/FinTable";
import { SiiUpload } from "../../nueva/SiiUpload";
import { nombreDeCaso } from "../kit/cliente";
import { Termino } from "../kit/Glosario";
import { OcArchivos } from "../docs/OcArchivos";
import { Monto } from "../kit/Monto";
import { SII_EMIT_URL } from "../../../pagos/PorFacturar";
import type { Panel } from "../shell/store";
import { ventaOf } from "./papelesView";
import { LinkVenta } from "./Piezas";
import type { PorEmitir } from "./tipos";

const COMO_SE_EMITE = "Una factura se emite en el sitio del SII; cuando está emitida, sube aquí el archivo de ventas del SII (.csv) y entra sola.";

export function EmitirTable({ S, ir, onOpen, refrescar }: Pick<Panel, "S" | "ir" | "refrescar"> & { onOpen: (x: PorEmitir) => void }) {
  const ancho = useMediaQuery("(min-width: 1440px)"); // narrower: «Venta con IVA» is the sum of the next two columns
  const lista = S.facturas.por_emitir, total = lista.reduce((a, x) => a + x.falta_facturar_con_iva, 0);
  const cols: Col<PorEmitir>[] = [
    { key: "venta", label: "Venta", cell: (x) => { const n = nombreDeCaso(S, x.caso, x.cliente); return <span className="block max-w-[16rem] whitespace-normal py-1 leading-snug"><LinkVenta S={S} caso={x.caso} ir={ir} texto={n.corto} titulo="Ver la venta" />{ventaOf(S, x.caso) ? null : n.corto}{x.cotizacion ? <span className="text-ink-faint"> · {x.cotizacion}</span> : null}{n.razon ? <small className="block text-xs text-ink-muted">factura a nombre de {n.razon}</small> : null}</span>; } },
    ...(ancho ? [{ key: "venta_iva", label: "Venta (con IVA)", align: "right" as const, cell: (x: PorEmitir) => <Monto clp={x.venta_con_iva} /> }] : []),
    { key: "ya", label: "Facturado (con IVA)", align: "right", cell: (x) => <Monto clp={x.ya_facturado_con_iva} /> },
    { key: "falta", label: "Falta (con IVA)", align: "right", cell: (x) => <b><Monto clp={x.falta_facturar_con_iva} /></b> },
    // One column for the two things done next to this sale (its OC and the SII's page), so the table keeps fitting at 1280 px.
    { key: "oc", label: "OC y emisión", cell: (x) => <span className="flex flex-col items-start" onClick={(e) => e.stopPropagation()}>
        <OcArchivos casoId={x.caso} cliente={nombreDeCaso(S, x.caso, x.cliente).corto} ocs={(S.facturas.ocs ?? []).filter((o) => o.tipo === "cliente" && (o.caso === x.caso || ventaOf(S, x.caso)?.id === o.caso))} />
        <a href={SII_EMIT_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-[13px] font-semibold text-accent underline underline-offset-2" aria-label={`Emitir la factura de ${nombreDeCaso(S, x.caso, x.cliente).corto} en el SII (se abre en otra pestaña)`}>Emitir en el SII ↗</a>
      </span> },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-ink-muted">Ventas con algo sin facturar: <b className="text-ink">{lista.length}</b> · Falta facturar (con IVA): <b className="text-ink"><Monto clp={total} /></b></p>
        <SiiUpload side="venta" onDone={() => void refrescar()} />
      </div>
      <PorMes filas={lista} fecha={() => null} unidad={["venta", "ventas"]}>{(rows) => <FinTable label="Ventas por facturar, montos con IVA" cols={cols} rows={rows} rowKey={(x) => x.caso} maxHeight="none" onOpen={onOpen}
        empty={<><b className="text-ink">No hay facturas por emitir.</b> Todo lo vendido ya tiene factura.</>} />}</PorMes>
      <p className="text-xs text-ink-faint"><Termino id="con_iva">Montos con IVA</Termino>. {COMO_SE_EMITE}</p>
    </div>
  );
}
