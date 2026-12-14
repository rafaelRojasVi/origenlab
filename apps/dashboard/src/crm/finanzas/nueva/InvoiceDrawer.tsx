/**
 * One sales invoice opened: state, papers, the sale, each client payment (with «Corregir» / «Registrar cobro»)
 * and, when it is ceded, the factoring section.
 */
import { useState, type ReactNode } from "react";
import { Badge, Button, Drawer, fmtDate } from "../../ui";
import { DayInput } from "./DayInput";
import { DocCell } from "./DocCell";
import { cesionAlerts, CESION_STATE, type Cesion } from "./factoringCalc";
import { invoiceState, type VentaInvoice } from "./FacturasVenta";
import { clientName } from "./gastosCalc";
import { clp } from "./plataCalc";
import type { FinDocument } from "./plataApi";
import { amountEcho } from "./TransferSheet";

export interface InvoiceActions {
  onClose: () => void;
  onCorrect: (paymentId: string, paidOn: string, amount: number) => void;
  onCollect: (paidOn: string, amount: number) => void;
  onRemovePayment: (paymentId: string) => void;
  onOpenDoc: (d: FinDocument) => void;
  onAttach: (f: File) => void;
  onSale: (caseId: string) => void;
  onHistory: () => void;
  onCede: () => void;
  onPayout: (mode: "payout" | "release", initial?: { day: string; amount: number }) => void;
  onUndoCession: () => void;
  onRemovePayout: (payoutId: string) => void;
  onOpenCessionDoc: (d: FinDocument) => void;
  onAttachCession: (f: File) => void;
}

function DateAmount({ initial, label, busy, onSave, onCancel }: { initial: { day: string; amount: number } | null; label: string; busy: boolean; onSave: (day: string, amount: number) => void; onCancel: () => void }) {
  const [day, setDay] = useState(initial?.day ?? "");
  const [text, setText] = useState(initial ? String(initial.amount) : "");
  const a = amountEcho(text);
  return (
    <div className="mt-2 space-y-2">
      <label className="block text-[12px] text-ink-muted">Fecha del pago<DayInput value={day} onChange={setDay} label="Fecha correcta" /></label>
      <label className="block text-[12px] text-ink-muted">Monto, en pesos, con IVA<input value={text} onChange={(e) => setText(e.target.value)} aria-label="Monto correcto" aria-invalid={!!a.error} className="mt-0.5 h-10 w-full rounded-md border border-line-strong bg-canvas-raised px-3 text-[14px]" /></label>
      <p className={`text-[12px] ${a.error ? "text-bad" : "text-ink-muted"}`}>{a.error ?? a.echo}</p>
      <div className="flex gap-2">
        <Button variant="primary" disabled={!day || a.value === null || busy} busy={busy} busyLabel="Guardando…" onClick={() => onSave(day, a.value!)}>{label}</Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancelar</Button>
      </div>
    </div>
  );
}

const Section = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="mt-4"><div className="mb-1 flex items-center justify-between"><h3 className="text-[13px] font-bold text-ink">{title}</h3>{aside}</div>{children}</section>
);
const link = "text-[12px] font-medium text-accent underline underline-offset-2";

function CesionBox({ c, alertas, busy, a }: { c: Cesion; alertas: string[] | undefined; busy: boolean; a: InvoiceActions }) {
  return (
    <section aria-label="Cedida a factoring" className="mt-4 rounded-lg border border-warn/40 bg-warn-bg/40 p-3">
      <div className="flex items-center gap-2"><Badge tone="warn">Cedida a factoring</Badge><span className="text-[12px] text-ink-muted">{CESION_STATE[c.estado]}</span></div>
      <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-y-1 text-[13px] tabular-nums">
        <dt className="text-ink-muted">Factoring</dt><dd>{c.factor_name}{c.factor_rut ? ` · ${c.factor_rut}` : ""}</dd>
        <dt className="text-ink-muted">Fecha de la cesión</dt><dd>{fmtDate(c.ceded_on)}</dd>
        <dt className="text-ink-muted">Monto cedido (con IVA)</dt><dd>{clp(c.amount_ceded)}</dd>
        <dt className="text-ink-muted">Recibido</dt><dd>{clp(c.recibido_clp)}</dd>
        <dt className="text-ink-muted">Retenido por el factoring</dt><dd>{clp(c.retenido_clp)}</dd>
        <dt className="text-ink-muted">Descuento (su comisión)</dt><dd>{clp(c.descuento_clp)}</dd>
      </dl>
      {cesionAlerts(alertas).map((x) => (
        <p key={x.key} role="note" className="mt-2 rounded-md border border-warn/40 bg-canvas-raised px-3 py-2 text-[12px] text-ink"><b className="font-semibold text-warn">{x.text}</b> {x.fix}</p>
      ))}
      <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-canvas-raised text-[13px]">
        {c.payouts.length === 0 ? <li className="px-3 py-1.5 text-[12px] text-ink-faint">Sin liquidaciones registradas.</li> : c.payouts.map((p) => (
          <li key={p.id} className="flex items-center gap-2 px-3 py-1.5">
            <span className="min-w-0 flex-1">{p.kind === "release" ? "Liberación" : "Liquidación"} · {fmtDate(p.paid_on)} · <span className="tabular-nums">{clp(p.amount_clp)}</span>{p.kind === "payout" && p.retained_clp ? <span className="text-ink-muted"> · retiene {clp(p.retained_clp)}</span> : null}</span>
            <button type="button" aria-label={`Quitar la ${p.kind === "release" ? "liberación" : "liquidación"} del ${fmtDate(p.paid_on)}`} onClick={() => a.onRemovePayout(p.id)} disabled={busy} className="h-8 w-8 shrink-0 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <button type="button" className={link} disabled={busy} onClick={() => a.onPayout("payout")}>+ Registrar liquidación</button>
        {c.retenido_clp > 0 ? <button type="button" className={link} disabled={busy} onClick={() => a.onPayout("release")}>+ Liberar retención</button> : null}
        <button type="button" className={`${link} !text-ink-muted`} disabled={busy} onClick={a.onUndoCession}>Deshacer cesión</button>
      </div>
      <div className="mt-2 text-[12px] text-ink-muted">
        Papeles de la cesión (aviso del SII, liquidación):
        <div className="mt-1"><DocCell docs={c.documents as FinDocument[]} onOpen={a.onOpenCessionDoc} onAttach={a.onAttachCession} disabled={busy} /></div>
      </div>
    </section>
  );
}

export function InvoiceDrawer({ r, busy, error, actions: a }: { r: VentaInvoice; busy: boolean; error: string | null; actions: InvoiceActions }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);
  const s = invoiceState(r);
  const ceded = !!r.cesion;
  const isNote = r.doc_type === 61;
  return (
    <Drawer open onClose={a.onClose} title={`${isNote ? "Nota de crédito" : "Factura"} ${r.folio}`} subtitle={`${r.date ? fmtDate(r.date) : "sin fecha"} · ${r.case ? clientName(r.case) : r.client}`} busy={busy}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={a.onHistory}>Historial</Button><span className="flex-1" />{!ceded && !isNote && !r.anulada_por ? <Button variant="secondary" onClick={a.onCede} disabled={busy}>Ceder a factoring</Button> : null}</div>}>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-[13px] tabular-nums">
        <dt className="text-ink-muted">Total con IVA</dt><dd className="font-semibold">{clp(r.total)}</dd>
        <dt className="text-ink-muted">Cobrado</dt><dd>{clp(r.cobrado)}</dd>
        <dt className="text-ink-muted">Por cobrar</dt><dd>{clp(r.por_cobrar)}</dd>
        <dt className="text-ink-muted">Estado</dt><dd><Badge tone={s.tone === "good" ? "good" : "warn"}>{s.text}</Badge></dd>
        <dt className="text-ink-muted">La venta</dt>
        <dd className="font-sans">{r.case ? <button type="button" onClick={() => a.onSale(r.case!.id)} className="font-medium text-accent hover:underline">{clientName(r.case)} · ver la venta</button> : <span className="text-ink-faint">sin venta enlazada</span>}</dd>
      </dl>
      {error ? <p role="alert" className="mt-3 rounded-md border border-bad/40 bg-bad-bg px-3 py-2 text-[13px] text-bad">{error}</p> : null}
      <Section title="Papeles"><DocCell docs={r.documents} onOpen={a.onOpenDoc} onAttach={a.onAttach} disabled={busy} /></Section>
      {r.alertas?.includes("pago_antes_de_emitir") ? <p role="note" className="mt-3 rounded-md border border-warn/40 bg-warn-bg/40 px-3 py-2 text-[12px]"><b className="font-semibold text-warn">Hay un pago fechado antes de emitir la factura.</b> Revisa la fecha: corrígela con «Corregir» en «Pagos del cliente», o quita el pago si no es de esta factura.</p> : null}
      {r.cesion ? <CesionBox c={r.cesion as Cesion} alertas={r.alertas} busy={busy} a={a} /> : null}
      <Section title={ceded ? "Pagos del cliente (no cuentan: está cedida)" : "Pagos del cliente"} aside={!ceded && !isNote && r.por_cobrar > 0 && !collecting ? <button type="button" className={link} onClick={() => setCollecting(true)} disabled={busy}>+ Registrar cobro</button> : null}>
        {collecting ? <DateAmount initial={{ day: "", amount: r.por_cobrar }} label="Guardar cobro" busy={busy} onSave={(d, m) => { a.onCollect(d, m); setCollecting(false); }} onCancel={() => setCollecting(false)} /> : null}
        {r.payments.length === 0 ? <p className="text-[12px] text-ink-faint">Todavía no hay pagos registrados.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
            {r.payments.map((p) => (
              <li key={p.id} className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">{fmtDate(p.paid_on)} · <span className="tabular-nums">{clp(p.amount_clp)}</span></span>
                  {editing !== p.id ? (ceded
                    ? <span className="flex flex-wrap gap-x-3">{r.cesion?.falta_liquidacion && p.amount_clp <= r.cesion.amount_ceded && p.amount_clp >= r.cesion.amount_ceded * 0.8 ? <button type="button" onClick={() => a.onPayout("payout", { day: p.paid_on, amount: p.amount_clp })} disabled={busy} className={link}>Es la liquidación del factoring</button> : null}<button type="button" onClick={() => a.onRemovePayment(p.id)} disabled={busy} className={link}>Quitar pago</button></span>
                    : <button type="button" onClick={() => setEditing(p.id)} disabled={busy} className={link}>Corregir</button>) : null}
                </div>
                {editing === p.id ? <><DateAmount initial={{ day: p.paid_on, amount: p.amount_clp }} label="Guardar corrección" busy={busy} onSave={(d, m) => { a.onCorrect(p.id, d, m); setEditing(null); }} onCancel={() => setEditing(null)} /><p className="mt-1 text-[12px] text-ink-muted">Se quita este pago y se registra el correcto.</p></> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Drawer>
  );
}
