/**
 * «Compras y gastos»: the single list of everything going out (supplier orders, SII purchases, company expenses, taxes, estimates),
 * with «Pagó con» and «Pagado el» edited in the cell, rows picked for a bulk change (who paid, the day, the sale) with progress, the
 * failures listed and one «Deshacer», «¿Es la misma compra?» for an order and an SII purchase that look alike, and «Elegir la venta…»
 * for a purchase that no sale claims. It reads `S.salidas` (the same rows as the current Gastos) and every save goes through the store.
 * Why a chip and not columns of the cash table: a cash row is a bank line, with no version or subject to hang «Pagó con» on.
 */
import { useMemo, useState } from "react";
import { fmtDate, SelectInput } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { BulkBar, type BulkFailure } from "../../nueva/BulkBar";
import type { BulkRow } from "../../nueva/bulkApply";
import { FinTable, type Col } from "../../nueva/FinTable";
import { canSetPaidBy } from "../../nueva/GastoDetail";
import { PaidOnCell } from "../../nueva/PaidOnCell";
import { docSubject, shortName } from "../../nueva/gastosCalc";
import { PAID_WORDS, singlePayer, type GastoRow, type PaidBy, type PaidSubject } from "../../nueva/gastosApi";
import { hasPayments, paidByDerived, partlyPaidText } from "../../nueva/paymentCalc";
import { Archivos } from "../docs/Archivos";
import { nombreCliente, nombreVenta } from "../kit/cliente";
import { Termino } from "../kit/Glosario";
import { Monto } from "../kit/Monto";
import { usePanel } from "../shell/store";
import type { PanelSnapshot } from "../snapshot/types";

const LABEL: Record<PaidBy, string> = { sebastian: "Sebastián", tatiana: "Tatiana" };
const kind = (r: GastoRow) => docSubject(r)!.kind as PaidSubject;
const sid = (r: GastoRow) => docSubject(r)!.id;
/** A purchase an SII invoice made that no sale claims: the only rows «Elegir la venta…» can give a sale. */
export const compraSinVenta = (r: GastoRow): string | null => (!r.case && r.kind === "caso" && r.refs.purchase_document_ids[0]) || null;
export const sePuedeElegir = (r: GastoRow) => canSetPaidBy(r) && !hasPayments(r);

/** The one name of the sale a purchase or expense belongs to. */
const nombreDeGasto = (S: PanelSnapshot, c: NonNullable<GastoRow["case"]>) => { const v = S.ventas.find((x) => x.caso_id === c.id); return v ? nombreVenta(S, v) : nombreCliente(c.org_name ?? c.title); };

export function ComprasYGastos({ rows, q }: { rows: GastoRow[]; q: string }) {
  const { S, guardar, guardando } = usePanel();
  const hoy = S.meta.fecha_datos;
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [progreso, setProgreso] = useState<{ done: number; total: number } | null>(null);
  const [fallas, setFallas] = useState<BulkFailure[]>([]);
  const t = q.trim().toLowerCase();
  const nombreDe = (c: NonNullable<GastoRow["case"]>) => nombreDeGasto(S, c);
  const visibles = useMemo(() => rows.filter((r) => !t || [r.supplier, r.description, r.case?.org_name, r.case?.title, r.case ? nombreDeGasto(S, r.case).buscar : ""].filter(Boolean).join(" ").toLowerCase().includes(t) || (t.replace(/\D/g, "").length >= 3 && String(r.total).includes(t.replace(/\D/g, "")))), [rows, t, S]);
  const elegidas = visibles.filter((r) => sel.has(r.id));
  const ocultas = sel.size - elegidas.length;
  const revision = (r: GastoRow) => S.salidas.reviews?.find((v) => v.order_id === r.refs.supplier_order_id || r.refs.purchase_document_ids.includes(v.purchase_document_id));
  const ventas = useMemo(() => S.ventas.map((v) => ({ id: v.caso_id, label: `${nombreVenta(S, v).texto}${v.cotizacion ? ` · ${v.cotizacion}` : ""}` })), [S]);
  const conCompra = elegidas.filter((r) => compraSinVenta(r));

  const lote = async (por: PaidBy | undefined, dia: string | undefined) => {
    const objetivo = elegidas.filter(sePuedeElegir);
    const filas = objetivo.map((r): BulkRow => ({ id: r.id, kind: kind(r), subjectId: sid(r), version: r.version, paid_by: singlePayer(r.paid_by) || null, paid_on: r.paid_on }));
    setFallas([]); setProgreso({ done: 0, total: filas.length });
    const ok = await guardar({ k: "pagado_lote", filas, cambio: { ...(por ? { paid_by: por } : {}), ...(dia ? { paid_on: dia } : {}) }, nombres: Object.fromEntries(rows.map((r) => [r.id, shortName(r)])),
      progreso: (done, total) => setProgreso({ done, total }), fallas: (f) => setFallas(f.map((x) => ({ name: x.nombre, reason: x.motivo }))) });
    setProgreso(null);
    if (ok) setSel((s) => new Set([...s].filter((id) => !objetivo.some((r) => r.id === id))));
  };
  const venta = async (casoId: string) => {
    const ok = await guardar({ k: "compra_venta", documentos: conCompra.map((r) => ({ id: compraSinVenta(r)!, nombre: shortName(r) })), casoId, fallas: (f) => setFallas(f.map((x) => ({ name: x.nombre, reason: x.motivo }))) });
    if (ok) setSel((s) => new Set([...s].filter((id) => !conCompra.some((r) => r.id === id))));
  };
  const unaVenta = (r: GastoRow, casoId: string) => void guardar({ k: "compra_venta", documentos: [{ id: compraSinVenta(r)!, nombre: shortName(r) }], casoId });

  const cols: Col<GastoRow>[] = [
    { key: "que", label: "Qué", cell: (r) => {
      const v = revision(r);
      return (
        <span className="block w-[12rem] whitespace-normal leading-tight"><span className="block truncate" title={[r.supplier, r.description].filter(Boolean).join(" · ")}>{shortName(r)}</span><span className="block text-xs text-ink-faint">{r.date ? fmtDate(r.date) : "sin fecha"}</span>
          {r.estado === "estimado" || r.estado === "aduana" || r.estado === "por_pagar" || r.pagado_en_parte || r.descuento || v ? (
            <span className="mt-0.5 flex flex-wrap gap-1">{r.estado === "estimado" ? <Badge tone="warn">≈ estimado</Badge> : r.estado === "aduana" ? <Badge tone="warn">aduana</Badge> : r.estado === "por_pagar" ? <Badge tone="warn">por pagar</Badge> : null}
              {r.pagado_en_parte ? <Badge tone="warn">pagado en parte</Badge> : null}{r.descuento ? <Badge tone="warn">descuento, no salió plata</Badge> : null}{v ? <Badge tone="warn">¿misma compra?</Badge> : null}</span>) : null}
          {v ? (
            <span className="mt-1 block text-xs text-ink-muted">Pedido {v.supplier} ({v.order_total.toLocaleString("es-CL")}) y factura {v.folio ?? ""} ({v.document_total.toLocaleString("es-CL")}):
              <span className="mt-0.5 flex flex-wrap gap-1">
                <button type="button" disabled={guardando} className="rounded border border-line px-1.5 py-0.5 text-ink hover:bg-canvas-sunken" onClick={(e) => { e.stopPropagation(); void guardar({ k: "compra_enlace", pedidoId: v.order_id, documentoId: v.purchase_document_id, tipo: "factura" }); }}>Es la misma compra</button>
                <button type="button" disabled={guardando} className="rounded border border-line px-1.5 py-0.5 text-ink hover:bg-canvas-sunken" onClick={(e) => { e.stopPropagation(); void guardar({ k: "compra_enlace", pedidoId: v.order_id, documentoId: v.purchase_document_id, tipo: "distinta" }); }}>Son compras distintas</button></span></span>) : null}
          <span className="mt-1 block" onClick={(e) => e.stopPropagation()}>{(() => { const s = docSubject(r); return <Archivos titulo={shortName(r)} sujeto={s ? { tipo: s.kind, id: s.id } : null} docs={r.documents.map((d) => ({ id: d.id, kind: d.kind, filename: d.filename, content_type: d.content_type }))} tipo={s?.kind === "purchase_document" ? "factura" : "comprobante"} />; })()}</span>
        </span>);
    } },
    { key: "para", label: "Venta", cell: (r) => r.case ? <span className="block w-[10rem] whitespace-normal py-1 leading-snug" title={r.case.title}>{nombreDe(r.case).texto}</span>
      : compraSinVenta(r) ? <span onClick={(e) => e.stopPropagation()} className="block w-[6.5rem]"><SelectInput ariaLabel={`Elegir la venta de ${shortName(r)}`} value="" disabled={guardando} onChange={(id) => { if (id) unaVenta(r, id); }} options={[{ value: "", label: "Elegir la venta…" }, ...ventas.map((v) => ({ value: v.id, label: v.label }))]} /></span>
      : r.kind === "caso" ? <Badge tone="bad">sin venta</Badge> : <span className="text-ink-muted">{r.kind === "empresa" ? "Gasto de la empresa" : "Impuesto"}</span> },
    { key: "total", label: "Total", align: "right", cell: (r) => <span className={r.estado === "estimado" || r.estado === "aduana" ? "italic text-ink-faint" : ""}><Monto clp={r.total} estimado={r.estado === "estimado" || r.estimado} base={r.kind === "empresa" ? "pagado" : "con_iva"} />{partlyPaidText(r) ? <span className="block text-xs not-italic text-warn">{partlyPaidText(r)}</span> : null}</span> },
    { key: "paga", label: "Pagó con y pagado el", cell: (r) => <span className="block w-[8rem] space-y-0.5">{hasPayments(r) ? <span className="block" title="Sale de los pagos de la fila">{paidByDerived(r)}</span> : canSetPaidBy(r) ? (
      <span className="block" onClick={(e) => e.stopPropagation()}>
        <select aria-label={`Pagó con, ${shortName(r)}`} value={singlePayer(r.paid_by)} disabled={guardando} onChange={(e) => void guardar({ k: "pagado_por", sujeto: kind(r), id: sid(r), version: r.version, nombre: shortName(r), valor: (e.target.value || null) as PaidBy | null, antes: singlePayer(r.paid_by) || null })}
          className={`h-7 rounded-md border border-transparent bg-transparent px-1 text-[13px] hover:border-line-strong focus-visible:border-brand-600 ${r.paid_by ? "" : "text-ink-faint"}`}>
          <option value="">falta dato</option>
          {(Object.keys(LABEL) as PaidBy[]).map((p) => <option key={p} value={p}>{LABEL[p]}</option>)}
        </select>
      </span>) : r.paid_by ? <span className="block">{PAID_WORDS[r.paid_by]}</span> : <span className="block text-ink-faint" title="Viene del SII sin pedido ni gasto que guarde quién pagó">falta dato</span>}<PaidOnCell value={r.paid_on} editable={canSetPaidBy(r)} max={hoy} label={shortName(r)} disabled={guardando}
      onChange={(dia) => void guardar({ k: "pagado_el", sujeto: kind(r), id: sid(r), version: r.version, nombre: shortName(r), valor: dia, antes: r.paid_on })} /></span> },
  ];
  const alternar = (r: GastoRow) => setSel((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; });
  const todas = () => setSel((s) => { const ids = visibles.filter(sePuedeElegir).map((r) => r.id); const todo = ids.every((i) => s.has(i)); const n = new Set(s); ids.forEach((i) => (todo ? n.delete(i) : n.add(i))); return n; });
  const falta = visibles.filter((r) => canSetPaidBy(r) && !r.paid_by).length;
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-ink-muted">Todo lo que sale: pedidos a proveedor, facturas de compra del SII, gastos de la empresa e impuestos. <b className="text-ink">{visibles.length}</b> filas · <b className="text-ink">{falta}</b> sin «pagó con». Elige varias para cambiar quién pagó, el día o la venta de una vez.</p>
      <FinTable label="Compras y gastos" cols={cols} rows={visibles} rowKey={(r) => r.id} maxHeight="none" selection={{ selected: sel, canSelect: sePuedeElegir, onToggle: alternar, onToggleAll: todas }}
        empty={<><b className="text-ink">No hay compras ni gastos que mostrar.</b></>} />
      <BulkBar hidden={ocultas} n={elegidas.length} totalClp={elegidas.reduce((a, r) => a + r.total, 0)} today={hoy} busy={guardando} progress={progreso} failures={fallas} caseChoices={ventas} assignable={conCompra.length}
        onPay={(por, dia) => void lote(por, dia)} onAssign={(id) => void venta(id)} onClear={() => { setSel(new Set()); setFallas([]); }} />
      <p className="text-xs text-ink-faint">Cada monto dice si es <Termino id="con_iva" /> o, en un gasto de la empresa sin factura, el monto pagado; ≈ (<Termino id="aprox" />) es estimado. Una fila con pagos registrados toma «Pagó con» de sus pagos: para cambiarlo se quita el pago (en Papeles → Pedidos a proveedor). «Elegir la venta…» solo aparece en compras del SII que ninguna venta reclama. «Es la misma compra» hace que el costo de la venta use la factura.</p>
    </div>
  );
}
