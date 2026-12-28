/** «Por emitir»: sales with something not invoiced yet. Invoices enter when the SII's sales file is uploaded; no button marks one by hand. */
import { useMediaQuery } from "../../../motion";
import { FinTable, type Col } from "../../nueva/FinTable";
import { SiiUpload } from "../../nueva/SiiUpload";
import { Monto } from "../kit/Monto";
import type { Panel } from "../shell/store";
import { ventaOf } from "./papelesView";
import { LinkVenta } from "./Piezas";
import type { PorEmitir } from "./tipos";

const COMO_SE_EMITE = "Una factura se emite en el sitio del SII; cuando está emitida, sube aquí el archivo de ventas del SII (.csv) y entra sola.";

export function EmitirTable({ S, ir, onOpen, refrescar }: Pick<Panel, "S" | "ir" | "refrescar"> & { onOpen: (x: PorEmitir) => void }) {
  const ancho = useMediaQuery("(min-width: 1440px)"); // narrower: «Venta con IVA» is the sum of the next two columns
  const lista = S.facturas.por_emitir, total = lista.reduce((a, x) => a + x.falta_facturar_con_iva, 0);
  const cols: Col<PorEmitir>[] = [
    { key: "venta", label: "Venta", cell: (x) => <span className="block max-w-[11rem] truncate" title={`${x.cliente}${x.cotizacion ? ` · cotización ${x.cotizacion}` : ""}`}><LinkVenta S={S} caso={x.caso} ir={ir} texto={x.cliente} titulo="Ver la venta" />{ventaOf(S, x.caso) ? null : x.cliente}{x.cotizacion ? <span className="text-ink-faint"> · {x.cotizacion}</span> : null}</span> },
    ...(ancho ? [{ key: "venta_iva", label: "Venta con IVA", align: "right" as const, cell: (x: PorEmitir) => <Monto clp={x.venta_con_iva} /> }] : []),
    { key: "ya", label: "Facturado con IVA", align: "right", cell: (x) => <Monto clp={x.ya_facturado_con_iva} /> },
    { key: "falta", label: "Falta con IVA", align: "right", cell: (x) => <b><Monto clp={x.falta_facturar_con_iva} /></b> },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-ink-muted">Ventas con algo sin facturar: <b className="text-ink">{lista.length}</b> · Falta facturar (con IVA): <b className="text-ink"><Monto clp={total} /></b></p>
        <SiiUpload side="venta" onDone={() => void refrescar()} />
      </div>
      <FinTable label="Ventas por facturar, montos con IVA" cols={cols} rows={lista} rowKey={(x) => x.caso} maxHeight="none" onOpen={onOpen}
        empty={<><b className="text-ink">No hay facturas por emitir.</b> Todo lo vendido ya tiene factura.</>} />
      <p className="text-[11px] text-ink-faint">Montos con IVA. {COMO_SE_EMITE}</p>
    </div>
  );
}
