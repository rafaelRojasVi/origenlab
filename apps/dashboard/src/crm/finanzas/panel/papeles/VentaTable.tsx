/** «Facturas de venta»: one row per invoice with its state, credit notes under their invoice and subtracted. */
import { useMediaQuery } from "../../../motion";
import { fmtDate } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Archivos } from "../docs/Archivos";
import { Termino } from "../kit/Glosario";
import { Monto } from "../kit/Monto";
import type { Panel } from "../shell/store";
import { estadoFactura, facturaKey, filasVenta, nombreDeFactura, porCobrar, type FilaVenta } from "./papelesView";
import { fechaCorta, VentaDeFactura } from "./Piezas";
import { facturasVenta, type FacturaVenta } from "./tipos";

export function VentaTable({ S, ir, onOpen }: Pick<Panel, "S" | "ir"> & { onOpen: (f: FacturaVenta) => void }) {
  const ancho = useMediaQuery("(min-width: 1440px)"); // below it the main column is under 700 px: «Cobrado» moves to the drawer
  const hoy = S.calendario.hoy, lista = facturasVenta(S);
  const porCobrarTotal = lista.reduce((a, f) => a + porCobrar(S, f), 0), n = lista.filter((f) => porCobrar(S, f) > 0).length;
  const desde = lista.map((f) => f.fecha).sort()[0];
  const cols: Col<FilaVenta>[] = [
    { key: "folio", label: "Factura", cell: (r) => r.kind === "nc"
        ? <span className="pl-3 text-ink-muted" title={`Nota de crédito N.º ${r.n.folio} del ${fmtDate(r.n.fecha)}`}>↳ Nota de crédito {r.n.folio}</span>
        : <span><span className="font-semibold text-ink">{r.f.folio ? `N.º ${r.f.folio}` : "Nueva"}</span> <span className="text-ink-faint">{fechaCorta(r.f.fecha, hoy)}</span></span> },
    { key: "cliente", label: "Cliente", cell: (r) => {
        if (r.kind === "nc") return <span className="text-ink-muted">resta de la factura {r.de}</span>;
        const n = nombreDeFactura(S, r.f);
        return <span className="block max-w-[11rem] whitespace-normal py-1 leading-snug min-[1440px]:max-w-[15rem]"><VentaDeFactura S={S} f={r.f} ir={ir} texto={n.corto} />{n.razon ? <small className="block text-xs text-ink-muted">factura a nombre de {n.razon}</small> : null}</span>;
      } },
    { key: "neto", label: "Neto", align: "right", cell: (r) => (r.kind === "nc" ? <span className="text-bad"><Monto clp={-Math.abs(r.n.neto)} /></span> : <Monto clp={r.neto} />) },
    { key: "total", label: "Total con IVA", align: "right", cell: (r) => (r.kind === "nc" ? <span className="text-bad"><Monto clp={-Math.abs(r.n.total_con_iva)} /></span> : <Monto clp={r.total} />) },
    ...(ancho ? [{ key: "cobrado", label: "Cobrado con IVA", align: "right" as const, cell: (r: FilaVenta) => (r.kind === "nc" ? null : <Monto clp={r.f.pagado} />) }] : []),
    { key: "archivos", label: "Archivos", cell: (r) => { const f = r.kind === "nc" ? r.n : r.f; return f.id ? <Archivos titulo={`${r.kind === "nc" ? "Nota de crédito" : "Factura"} N.º ${f.folio ?? "nueva"}`} sujeto={{ tipo: "invoice", id: f.id }} docs={f.documents} tipo="factura" /> : null; } },
    { key: "estado", label: "Estado", cell: (r) => { if (r.kind === "nc") return null; const e = estadoFactura(S, r.f); return <Badge tone={e.tone} title={`${e.nota ?? ""}${r.ncs ? " Menos nota de crédito." : ""}`.trim() || undefined}>{e.label}</Badge>; } },
  ];
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-ink-muted">
        Facturas desde el {fmtDate(desde)}: <b className="text-ink">{lista.length}</b> · Por cobrar (con IVA): <b className="text-ink"><Monto clp={porCobrarTotal} /></b> en {n} factura{n === 1 ? "" : "s"}
      </p>
      <FinTable label="Facturas de venta, montos en pesos" cols={cols} rows={filasVenta(S)} rowKey={(r) => (r.kind === "nc" ? `nc${r.n.folio}` : facturaKey(r.f))}
        rowClass={(r) => (r.kind === "nc" ? "bg-canvas-sunken text-ink-muted" : "")} maxHeight="none" empty="Todavía no hay facturas de venta."
        onOpen={(r) => onOpen(r.kind === "nc" ? r.n : r.f)} />
      <p className="text-xs text-ink-faint">
        <Termino id="neto" /> es el monto sin IVA; el total es <Termino id="con_iva" />. En una factura financiada (<Termino id="factoring">factoring</Termino>), «cobrado» es lo que depositó la <Termino id="financiera" />, no lo que pagó el cliente; el descuento es un costo de la venta y los socios aún no confirman cómo se reparte. Una nota de crédito se muestra bajo su factura y se resta.
      </p>
    </div>
  );
}
