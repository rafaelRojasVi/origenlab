/** «Facturas de compra»: supplier, type, neto, IVA recuperable, who paid, the SII month and the sale; «No incluir» is disabled (no command marks it from here). */
import { useRef } from "react";
import { Badge, Button, fmtDate, toast } from "../../../ui";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Monto } from "../kit/Monto";
import type { Panel } from "../shell/store";
import { compraKey, comprasOrdenadas, conIva, ivaDelMes, mesLabel, quienPago, TIPO_COMPRA, ventaOf } from "./papelesView";
import { LinkVenta } from "./Piezas";
import { facturasCompra, type Compra } from "./tipos";

/** «Subir el archivo del SII»: reads the file in the browser and says how many rows it has; nothing is saved from here yet. */
function SubirSii() {
  const pick = useRef<HTMLInputElement>(null);
  const leer = (f: File) => void f.text().then((t) => toast(`Archivo del SII leído: ${Math.max(0, t.split(/\r?\n/).filter((l) => l.trim()).length - 1)} filas. Aquí solo se muestra; no se guarda.`, "good"));
  return (
    <>
      <Button variant="secondary" onClick={() => pick.current?.click()}>Subir el archivo del SII (.csv)</Button>
      <input ref={pick} type="file" accept=".csv,text/csv" tabIndex={-1} className="hidden" aria-label="Subir el archivo de compras del SII, en formato csv"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) leer(f); }} />
    </>
  );
}

/** Why «No incluir» is off: it is set in the SII's Registro de Compras; no command does it from here. */
export const SIN_NO_INCLUIR = "«No incluir» todavía no guarda nada: se marca en el Registro de Compras del SII.";

export function CompraTable({ S, ir, onOpen }: Pick<Panel, "S" | "ir"> & { onOpen: (c: Compra) => void }) {
  const lista = facturasCompra(S), periodo = S.impuestos.proximo_f29?.periodo ?? null, iva = ivaDelMes(S, periodo);
  const desde = lista.map((c) => c.fecha).sort()[0], dinNota = S.facturas.notas?.find((n) => /DIN/.test(n));
  const cols: Col<Compra>[] = [
    { key: "prov", label: "Proveedor", cell: (c) => <span className="block max-w-[6.5rem] truncate" title={`${c.proveedor} · N.º ${c.folio} · ${fmtDate(c.fecha)}`}>{c.proveedor}</span> },
    { key: "tipo", label: "Tipo", cell: (c) => (c.no_incluir ? <Badge tone="good">No incluida</Badge> : <span className="text-ink-muted">{TIPO_COMPRA[c.clasificacion] ?? c.clasificacion}</span>) },
    { key: "neto", label: "Neto", align: "right", cell: (c) => <Monto clp={c.neto} /> },
    { key: "iva", label: "IVA recup.", align: "right", cell: (c) => <Monto clp={c.iva_recuperable} /> },
    { key: "pago", label: "Pagó", cell: (c) => quienPago(c.pagado_por) ?? (c.clasificacion === "personal" ? <span className="text-ink-faint">no aplica</span> : <Badge tone="warn">falta dato</Badge>) },
    { key: "mes", label: "Mes del SII", cell: (c) => mesLabel(c.periodo_sii) ?? <span className="text-ink-faint">sin mes</span> },
    { key: "venta", label: "Venta", align: "right", cell: (c) => (conIva(c)
        ? <Button variant="quiet" disabled title={SIN_NO_INCLUIR} onClick={(e) => e.stopPropagation()}>{c.no_incluir ? "Volver a incluir" : "No incluir"}</Button>
        : ventaOf(S, c.caso) ? <LinkVenta S={S} caso={c.caso} ir={ir} /> : c.clasificacion === "personal" ? <span className="text-ink-faint">ninguna</span> : <Badge tone="warn">sin venta</Badge>) },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-ink-muted">
          Facturas de compra desde el {fmtDate(desde)}: <b className="text-ink">{lista.length}</b> · IVA recuperable de {mesLabel(periodo) ?? "este mes"} (alimenta el F29): <b className="text-ink"><Monto clp={iva.credito} /></b>
          {iva.personal ? <>, con <Monto clp={iva.personal} /> de una compra personal que falta pasar a «No incluir»</> : null}
        </p>
        <SubirSii />
      </div>
      <FinTable label="Facturas de compra, montos en pesos" cols={cols} rows={comprasOrdenadas(S)} rowKey={compraKey} maxHeight="none" empty="Todavía no hay facturas de compra." onOpen={onOpen} />
      <p className="text-[11px] text-ink-faint">
        Neto e IVA recuperable de cada factura. «Pagó» es lo anotado hasta hoy: donde dice «falta dato» nadie lo ha anotado. {SIN_NO_INCLUIR} Todavía no hay documento de importación (DIN), factura de flete de DHL ni del agente de aduana.{dinNota ? ` ${dinNota}` : ""}
      </p>
    </div>
  );
}
