/**
 * «Qué falta» (a checklist: the sale's missing items plus the financed invoices whose client has not yet paid the financing company, each
 * with its source and the button that fixes it) and «Papeles» (what exists and what is missing, read from the cost lines, the invoices and
 * the missing list), with each paper's files: open, attach, remove).
 */
import { useState } from "react";
import { Button, Panel } from "../../../ui";
import { Archivos } from "../docs/Archivos";
import { AdjuntarOrden, type TipoOrden } from "../docs/AdjuntarOrden";
import { OcArchivos } from "../docs/OcArchivos";
import { useMayAttachCaseDocuments } from "../../../caseDocuments";
import { ventaOf } from "../papeles/papelesView";
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { AbrirRegistrar, Fila } from "./bits";
import { porTipo, type VentaVM } from "./ventasView";

const TIPO: Record<string, string> = { plata: "Plata", papel: "Papel", envio: "Envío", costo: "Costo", dato: "Dato" };

export function FaltaBlock({ m }: { m: VentaVM }) {
  const { v } = m;
  const { registrarAbrir, ir } = usePanel();
  // shortcut: ticks live only while the detail is open (nothing is saved); upgrade if the partners want them kept.
  const [hechos, setHechos] = useState<Record<string, boolean>>({});
  if (!m.items.length) return <Panel title="Qué falta" bodyClassName="px-3 py-3"><p className="text-[13px]"><EstBadge kind="real" /> <span className="text-ink-muted">Nada pendiente en esta venta.</span></p></Panel>;
  return (
    <Panel title="Qué falta" note={`${m.n}: ${porTipo(m.items)}`} bodyClassName="px-3 py-1">
      <ul className="divide-y divide-line">
        {m.items.map((f, i) => {
          const key = `${v.caso_id}:${i}`;
          return (
            <li key={key} className="py-2 text-[13px]">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!!hechos[key]} onChange={(e) => setHechos((h) => ({ ...h, [key]: e.target.checked }))} />
                <span className="min-w-0">
                  <EstBadge kind="falta">{TIPO[f.tipo] ?? f.tipo}</EstBadge> <span className={hechos[key] ? "text-ink-muted line-through" : ""}>{f.texto}</span>
                  <span className="block text-[11px] text-ink-faint">Fuente: {f.fuente}</span>
                </span>
              </label>
              <div className="ml-6 mt-1">
                {f.fin ? null : f.tipo === "plata" ? <AbrirRegistrar etiqueta="Registrar cobro" preset={{ tipo: "cobro", ventaId: v.caso_id }} abrir={registrarAbrir} />
                  : f.tipo === "costo" ? <AbrirRegistrar etiqueta="Registrar pago a proveedor" preset={{ tipo: "pago_proveedor", ventaId: v.caso_id }} abrir={registrarAbrir} />
                  : f.tipo === "papel" || f.tipo === "dato" ? <Button variant="quiet" onClick={() => ir("papeles", v.caso_id)}>Ver en Papeles</Button> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

type Estado = "ok" | "falta" | "no";
const ESTADO = { ok: <EstBadge kind="real">está</EstBadge>, falta: <EstBadge kind="falta">falta</EstBadge>, no: <EstBadge kind="estimado">no se sabe</EstBadge> };

export function PapelesBlock({ m }: { m: VentaVM }) {
  const { S, ir } = usePanel();
  const puede = useMayAttachCaseDocuments();
  const [adjuntando, setAdjuntando] = useState<TipoOrden | null>(null);
  const { v } = m;
  const ls = v.costo.lineas;
  const fx = v.falta.map((f) => `${f.texto} ${f.fuente}`).join(" | ");
  const has = (c: string) => ls.some((l) => l.concepto === c);
  const emitir = S.facturas.por_emitir.find((x) => x.caso === v.id);
  const oc: [Estado, string] = /OC del cliente/i.test(fx) ? ["falta", v.falta.find((f) => /OC del cliente/i.test(f.texto))?.texto ?? ""] : /OC \d{5,}/.test(fx) ? ["ok", fx.match(/OC \d{5,}/)?.[0] ?? ""] : !v.falta.length ? ["ok", "La lista «qué falta» está vacía"] : ["no", "La ficha no dice si la OC está guardada"];
  const ped: [Estado, string] = has("pedido") ? ["ok", ls.find((l) => l.concepto === "pedido")?.proveedor ?? ""] : /pedido a proveedor \(no hay\)/i.test(fx) ? ["falta", "No hay pedido a proveedor"] : ["no", has("compra") ? "Hay factura de compra; la ficha no trae el pedido" : "La ficha no dice si hay pedido"];
  const comp: [Estado, string] = has("compra") ? ["ok", ls.find((l) => l.concepto === "compra")?.fuente ?? ""] : v.falta.some((f) => f.tipo === "envio") ? ["falta", "Llega con el envío"] : ["no", "La ficha no trae una factura de compra"];
  const fv: [Estado, React.ReactNode] = v.facturas.length
    ? ["ok", <>{v.facturas.map((f) => (f.folio == null ? "factura nueva" : `N° ${f.folio}`)).join(", ")}{emitir && emitir.falta_facturar_con_iva > 0 ? <> · falta otra por <Monto clp={emitir.falta_facturar_con_iva} base="con_iva" /></> : null}</>]
    : ["falta", emitir ? <>Por emitir: <Monto clp={emitir.falta_facturar_con_iva} base="con_iva" /></> : "Sin factura"];
  const filas: Array<[string, Estado, React.ReactNode]> = [["OC del cliente", ...oc], ["Pedido a proveedor", ...ped], ["Factura de venta", ...fv], ["Factura de compra", ...comp]];
  return (
    <Panel title="Papeles" bodyClassName="px-3 pb-3">
      <dl>{filas.map(([n, e, nota]) => <Fila key={n} label={n} fuente={nota}>{ESTADO[e]}</Fila>)}</dl>
      <ul aria-label="Archivos de la venta" className="mt-2 divide-y divide-line border-t border-line text-[13px]">
        <li className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="text-ink-muted">OC del cliente</span><OcArchivos casoId={v.caso_id} cliente={v.cliente} ocs={(S.facturas.ocs ?? []).filter((o) => o.tipo === "cliente" && (o.caso === v.caso_id || o.caso === v.id))} /></li>
        {v.facturas.filter((f) => f.id).map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="text-ink-muted">Factura de venta {f.folio == null ? "nueva" : `N.º ${f.folio}`}</span><Archivos titulo={`Factura ${f.folio ?? "nueva"} · ${v.cliente}`} sujeto={{ tipo: "invoice", id: f.id }} docs={f.documents} tipo="factura" /></li>
        ))}
        {(S.facturas.pedidos ?? []).filter((p) => p.caso === v.caso_id).map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="min-w-0 truncate text-ink-muted" title={p.proveedor}>Pedido · {p.proveedor}</span><Archivos titulo={p.proveedor} sujeto={{ tipo: "supplier_order", id: p.id }} docs={p.documents} tipo="otro" /></li>
        ))}
        {S.facturas.compras.filter((c) => c.caso && ventaOf(S, c.caso)?.caso_id === v.caso_id).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span className="min-w-0 truncate text-ink-muted" title={c.proveedor}>Compra · {c.proveedor} N.º {c.folio}</span><Archivos titulo={`${c.proveedor} · N.º ${c.folio}`} sujeto={{ tipo: "purchase_document", id: c.id }} docs={c.documents} tipo="factura" /></li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {puede ? <><Button variant="secondary" onClick={() => setAdjuntando("purchase_order")}>Adjuntar OC del cliente</Button><Button variant="secondary" onClick={() => setAdjuntando("supplier_order")}>Adjuntar pedido a proveedor</Button></> : null}
        <Button variant="quiet" onClick={() => ir("papeles", v.caso_id)}>Abrir en Papeles</Button>
      </div>
      {adjuntando ? <AdjuntarOrden casoId={v.caso_id} cliente={v.cliente} tipo={adjuntando} onClose={() => setAdjuntando(null)} /> : null}
      <div className="mt-1"><Fuente>Lo que hay y lo que falta se deduce de los costos, las facturas y «qué falta»; los archivos son los guardados en cada fila.</Fuente></div>
    </Panel>
  );
}
