/** One sales invoice opened: its state and each client payment, with «Corregir» (remove that payment, register the right one). */
import { useState } from "react";
import { Badge, Button, Drawer, fmtDate } from "../../ui";
import { DayInput } from "./DayInput";
import { clp } from "./plataCalc";
import { amountEcho } from "./TransferSheet";
import { invoiceState, type VentaInvoice } from "./FacturasVenta";
import { clientName } from "./gastosCalc";

export function InvoiceDrawer({ r, today, busy, error, onClose, onCorrect }: {
  r: VentaInvoice; today: string; busy: boolean; error: string | null; onClose: () => void;
  onCorrect: (paymentId: string, paidOn: string, amount: number) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [text, setText] = useState("");
  const a = amountEcho(text);
  const s = invoiceState(r);
  const future = day > today;
  const open = (p: VentaInvoice["payments"][number]) => { setEditing(p.id); setDay(p.paid_on); setText(String(p.amount_clp)); };
  return (
    <Drawer open onClose={onClose} title={`${r.doc_type === 61 ? "Nota de crédito" : "Factura"} ${r.folio}`} subtitle={`${r.date ? fmtDate(r.date) : "sin fecha"} · ${r.case ? clientName(r.case) : r.client}`} busy={busy}>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-[13px] tabular-nums">
        <dt className="text-ink-muted">Total con IVA</dt><dd className="font-semibold">{clp(r.total)}</dd>
        <dt className="text-ink-muted">Cobrado</dt><dd>{clp(r.cobrado)}</dd>
        <dt className="text-ink-muted">Por cobrar</dt><dd>{clp(r.por_cobrar)}</dd>
        <dt className="text-ink-muted">Estado</dt><dd><Badge tone={s.tone === "good" ? "good" : "warn"}>{s.text}</Badge></dd>
      </dl>
      {error ? <p role="alert" className="mt-3 rounded-md border border-bad/40 bg-bad-bg px-3 py-2 text-[13px] text-bad">{error}</p> : null}
      <section aria-label="Pagos del cliente" className="mt-4">
        <h3 className="mb-1 text-[13px] font-bold text-ink">Pagos del cliente</h3>
        {r.payments.length === 0 ? <p className="text-[12px] text-ink-faint">Todavía no hay pagos registrados.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
            {r.payments.map((p) => (
              <li key={p.id} className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">{fmtDate(p.paid_on)} · <span className="tabular-nums">{clp(p.amount_clp)}</span></span>
                  {editing !== p.id ? <button type="button" onClick={() => open(p)} disabled={busy} className="text-[12px] font-medium text-accent underline underline-offset-2">Corregir</button> : null}
                </div>
                {editing === p.id ? (
                  <div className="mt-2 space-y-2">
                    <label className="block text-[12px] text-ink-muted">Fecha del pago<DayInput value={day} onChange={setDay} invalid={future} label="Fecha correcta" /></label>
                    {future ? <p className="text-[12px] text-bad">La fecha no puede ser futura.</p> : null}
                    <label className="block text-[12px] text-ink-muted">Monto, en pesos<input value={text} onChange={(e) => setText(e.target.value)} aria-label="Monto correcto" aria-invalid={!!a.error} className="mt-0.5 h-10 w-full rounded-md border border-line-strong bg-canvas-raised px-3 text-[14px]" /></label>
                    <p className={`text-[12px] ${a.error ? "text-bad" : "text-ink-muted"}`}>{a.error ?? a.echo}</p>
                    <p className="text-[12px] text-ink-muted">Se quita este pago y se registra el correcto.</p>
                    <div className="flex gap-2">
                      <Button variant="primary" disabled={!day || future || a.value === null || busy} busy={busy} busyLabel="Guardando…" onClick={() => onCorrect(p.id, day, a.value!)}>Guardar corrección</Button>
                      <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy}>Cancelar</Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Drawer>
  );
}
