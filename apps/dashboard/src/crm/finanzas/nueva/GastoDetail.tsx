/** One expense opened: the neto / exento / IVA breakdown, supplier, origin, who paid, its files, and the «misma compra» decision. */
import { hasPayments, paidByDerived, partlyPaidText } from "./paymentCalc";
import { useRef } from "react";
import { Badge, Button, Drawer, fmtDate } from "../../ui";
import { clp } from "./plataCalc";
import { clientName, docSubject, shortName, sourceText } from "./gastosCalc";
import { singlePayer, type GastoReview, type GastoRow, type PaidBy } from "./gastosApi";
import { DOC_ACCEPT } from "./docsApi";
import type { FinDocument } from "./plataApi";

const PAID: Array<{ value: PaidBy; label: string }> = [{ value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }];
const money = (n: number | null) => (n === null ? <span className="text-ink-faint">sin dato</span> : clp(n));
/** Pagó con / Pagado el live on an order, a manual expense or an SII purchase document (not a credit note, not a tax giro). */
export const canSetPaidBy = (r: GastoRow) => !r.nota_credito && !!docSubject(r) && docSubject(r)!.kind !== "tax_giro";

export function GastoDetail({ r, review, pending, onClose, onPaidBy, onEdit, onRemove, onAttach, onOpenDoc, onHistory, onRemoveDoc, onReview, onCase, onPay, onRealOrder, onEditOrder, onRemovePayment, onRemoveOrder }: {
  r: GastoRow;
  review?: GastoReview;
  pending: boolean;
  onClose: () => void;
  onPaidBy: (p: PaidBy | null) => void;
  onEdit?: () => void;
  onRemove?: () => void;
  onAttach: (f: File) => void;
  onOpenDoc: (d: FinDocument) => void;
  onHistory: () => void;
  onRemoveDoc: (d: FinDocument) => void;
  onReview: (kind: "factura" | "distinta") => void;
  onCase: (id: string) => void;
  onPay?: () => void;
  onRealOrder?: () => void;
  onEditOrder?: () => void;
  onRemovePayment?: (group: string) => void;
  onRemoveOrder?: () => void;
}) {
  const pick = useRef<HTMLInputElement>(null);
  const subject = docSubject(r);
  return (
    <Drawer open onClose={onClose} title={shortName(r)} subtitle={`${r.date ? fmtDate(r.date) : "sin fecha"} · ${sourceText(r.source)}`} busy={pending}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onHistory}>Historial</Button><span className="flex-1" />{onEdit ? <Button variant="secondary" onClick={onEdit} disabled={pending}>Editar</Button> : null}{onRemove ? <Button variant="danger" onClick={onRemove} disabled={pending}>Quitar</Button> : null}</div>}>
      <section aria-label="Montos">
        <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 text-[13px] tabular-nums">
          <dt className="text-ink-muted">Neto</dt><dd>{money(r.neto)}</dd>
          <dt className="text-ink-muted">Exento</dt><dd>{money(r.exento)}</dd>
          <dt className="text-ink-muted">IVA</dt><dd>{money(r.iva)}</dd>
          <dt className="font-semibold text-ink">Total con IVA</dt><dd className="font-bold">{clp(r.total)}</dd>
        </dl>
        <p className="mt-1.5 text-[12px] text-ink-muted">
          {r.amount_kind === "documento" ? "Montos de la factura del SII." : r.amount_kind === "calculado" ? "Neto calculado: el total dividido por 1,19. No hay factura todavía." : r.amount_kind === "incluido" ? "Esta compra ya está contada en otra fila (la misma factura)." : null}
          {r.currency !== "CLP" ? ` Pedido en ${r.currency}: sin IVA.` : ""}
        </p>
      </section>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 text-[13px]">
        {r.description ? <><dt className="text-ink-muted">Nota</dt><dd>{r.description}</dd></> : null}
        <dt className="text-ink-muted">Proveedor</dt><dd>{r.supplier ?? <span className="text-ink-faint">sin dato</span>}</dd>
        <dt className="text-ink-muted">Para</dt>
        <dd>{r.case ? <button type="button" onClick={() => onCase(r.case!.id)} className="font-medium text-accent hover:underline">{clientName(r.case)} · ver el caso</button> : r.kind === "caso" ? <Badge tone="bad">falta el caso</Badge> : r.kind === "empresa" ? "Gasto de la empresa" : r.kind === "impuesto" ? "Impuesto" : "Retiro"}</dd>
        <dt className="text-ink-muted">Pagado con</dt>
        <dd>
          {hasPayments(r) ? <span title="Sale de los pagos: se cambia en la lista de Pagos">{paidByDerived(r)} <span className="text-[12px] text-ink-muted">(según los pagos; para cambiarlo, edita un pago)</span></span> : canSetPaidBy(r) ? (
            <select aria-label="Pagado con" value={singlePayer(r.paid_by)} disabled={pending} onChange={(e) => onPaidBy((e.target.value || null) as PaidBy | null)} className="h-8 rounded-md border border-line bg-canvas-raised px-2 text-[13px]">
              <option value="">Falta dato</option>
              {PAID.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          ) : <span className="text-ink-faint">{r.descuento ? "no salió plata: es el descuento del factoring" : "falta dato (viene del SII, sin pedido ni gasto que lo guarde)"}</span>}
        </dd>
        <dt className="text-ink-muted">Fecha de pago</dt><dd>{r.paid_on ? fmtDate(r.paid_on) : <span className="text-ink-faint">sin pagar</span>}</dd>
        <dt className="text-ink-muted">De las entregas</dt><dd className="tabular-nums">{clp(r.allocated_clp)} cubiertos · falta {clp(r.pending_clp)} <span className="font-sans text-[11px] text-ink-faint">(de la plata que Sebastián entregó, en Mi plata)</span></dd>
      </dl>
      {review ? (
        <section aria-label="Misma compra" className="rounded-lg border border-warn/30 bg-warn-bg p-3 text-[13px]">
          <p className="font-semibold text-warn">¿Es la misma compra? Pedido de {clp(review.order_total)} y factura {review.folio ?? ""} de {clp(review.document_total)}.</p>
          <p className="mt-0.5 text-[12px] text-ink-muted">Si lo confirmas, el costo de la venta usa la factura.</p>
          <div className="mt-2 flex gap-2"><Button variant="primary" onClick={() => onReview("factura")} disabled={pending}>Es la misma compra</Button><Button onClick={() => onReview("distinta")} disabled={pending}>Son compras distintas</Button></div>
        </section>
      ) : r.match === "enlace" ? <p className="text-[12px] text-ink-muted">Pedido y factura enlazados por una persona.</p> : null}
      {onRealOrder ? <section aria-label="Pedido estimado" className="rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-[13px]"><p className="font-semibold text-warn">Este costo es una estimación de la cotización.</p><button type="button" onClick={onRealOrder} className="mt-1 text-[12px] font-medium text-accent underline underline-offset-2">Registrar el pedido real</button></section> : null}
      <section aria-label="Pagos">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-[13px] font-bold text-ink">Pagos</h3>
          {onPay ? <button type="button" onClick={onPay} disabled={pending} className="text-[12px] font-medium text-accent underline underline-offset-2">+ Registrar pago</button> : null}
        </div>
        <p className="mb-1 text-[12px] text-ink-muted">{r.pagado_en_parte ? <Badge tone="warn">{partlyPaidText(r)}</Badge> : null} {(r.pagado_clp ?? 0) === 0 && r.paid_on ? <>Marcado pagado el {fmtDate(r.paid_on)}{r.paid_by ? ` por ${PAID.find((x) => x.value === r.paid_by)?.label}` : ""}, sin transferencia registrada. Registra el pago para que cuente en Mi plata.</> : <>Pagado {clp(r.pagado_clp ?? 0)} de {clp(r.total)}.</>}</p>
        {(r.payments ?? []).length === 0 ? <p className="text-[12px] text-ink-faint">Sin pagos registrados.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
            {(r.payments ?? []).map((p) => (
              <li key={p.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1">{fmtDate(p.paid_on)} · <span className="tabular-nums">{clp(p.amount_clp)}</span><span className="text-ink-muted"> · {p.paid_by ? PAID.find((x) => x.value === p.paid_by)?.label : "falta dato"}</span></span>
                {onRemovePayment ? <button type="button" aria-label={`Quitar el pago del ${fmtDate(p.paid_on)}`} onClick={() => onRemovePayment(p.payment_group)} disabled={pending} className="h-8 w-8 shrink-0 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button> : null}
              </li>
            ))}
          </ul>
        )}
        {onEditOrder ? <p className="mt-2"><button type="button" onClick={onEditOrder} disabled={pending} className="text-[12px] font-medium text-accent underline underline-offset-2">Editar este pedido</button></p> : null}
        {onRemoveOrder ? <p className="mt-2"><button type="button" onClick={onRemoveOrder} disabled={pending} className="text-[12px] text-ink-muted underline underline-offset-2 hover:text-bad">Quitar este pedido</button></p> : null}
      </section>
      <section aria-label="Archivos">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-[13px] font-bold text-ink">Archivos</h3>
          {subject ? <button type="button" onClick={() => pick.current?.click()} disabled={pending} className="text-[12px] font-medium text-accent underline underline-offset-2">+ Adjuntar</button> : null}
          <input ref={pick} type="file" accept={DOC_ACCEPT} className="hidden" aria-label="Adjuntar archivo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onAttach(f); }} />
        </div>
        {r.documents.length === 0 ? <p className="text-[12px] text-ink-faint">{subject ? "Falta el archivo." : "No se puede adjuntar aquí."}</p> : (
          <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
            {r.documents.map((d) => (
              <li key={d.id} className="flex items-center gap-2 px-3 py-1.5">
                <button type="button" onClick={() => onOpenDoc(d)} className="min-w-0 flex-1 truncate text-left font-medium text-accent hover:underline">{d.filename}</button>
                <button type="button" aria-label={`Quitar ${d.filename}`} onClick={() => onRemoveDoc(d)} className="h-8 w-8 shrink-0 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Drawer>
  );
}
