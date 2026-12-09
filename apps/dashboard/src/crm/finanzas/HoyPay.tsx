/** The row of one thing to do in «Hoy», and the small form that opens under it («Transferir», «Cobrar»): the payment day, today by default and never in the future. */
import { useId, useState, type ReactNode } from "react";
import { Badge, Button, type Tone } from "../ui";
import { financeRefusal } from "./financeApi";
import { clp, santiagoToday } from "./hoyFormat";

export interface ActChip { tone: Tone | "plain" | "miss"; text: string }

/** A chip: a tone, a dashed «estimated», or a plain source line. */
export function Chip({ c }: { c: ActChip }) {
  if (c.tone === "plain") return <span className="inline-flex items-center rounded-full border border-line-strong bg-canvas-raised px-2 text-[11.5px] leading-[18px] text-ink-muted">{c.text}</span>;
  if (c.tone === "miss") return <Badge tone="bad">{c.text}</Badge>;
  return <Badge tone={c.tone}>{c.text}</Badge>;
}

export function PayForm({ verb, busy, onConfirm, onCancel, label = "Fecha de pago" }: { verb: string; busy: boolean; onConfirm: (day: string) => void; onCancel: () => void; label?: string }) {
  const id = useId();
  const today = santiagoToday();
  const [day, setDay] = useState(today);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today;
  return (
    <form
      className="col-span-full mt-1 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-canvas-sunken p-3"
      onSubmit={(e) => { e.preventDefault(); if (valid) onConfirm(day); }}
    >
      <div className="min-w-0">
        <label htmlFor={id} className="block text-xs font-medium text-ink">{label}</label>
        <input
          id={id} type="date" autoFocus value={day} max={today} required disabled={busy} aria-invalid={!valid || undefined}
          onChange={(e) => setDay(e.target.value)}
          className="mt-1 h-10 rounded-md border border-line bg-canvas-raised px-2.5 text-[13px] text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
        />
        {!valid ? <p className="mt-1 text-[11px] text-bad">La fecha no puede ser futura.</p> : null}
      </div>
      <Button type="submit" variant="primary" busy={busy} busyLabel="Guardando…" disabled={!valid} className="!h-10 !px-4 !text-[13px]">{verb}</Button>
      <Button onClick={onCancel} disabled={busy} className="!h-10 !px-3 !text-[13px]">Cancelar</Button>
      <p className="basis-full text-[11.5px] text-ink-muted">Sin banco conectado, esto es una marca hecha a mano: nadie comprueba que la plata se movió.</p>
    </form>
  );
}

export function refusalText(err: unknown): string {
  const r = financeRefusal(err);
  if (r?.code === "stale_version" || r?.code === "invoice_version_conflict") return "Alguien cambió esto recién; se recargó la lista. Vuelve a intentarlo.";
  if (r?.code === "paid_on_in_future") return "La fecha de pago no puede ser futura.";
  return "No se pudo guardar. Revisa la conexión y vuelve a intentar.";
}

/** One item: rank, title, why, parts, chips, the amount and its action. `action` is the button (or the form's opener). */
export function ActRow({ rank, title, why, parts, chips, link, amount, estimated, action, form }: {
  rank: number; title: string; why: string; parts?: { label: string; amount: number }[]; chips: ActChip[];
  link?: ReactNode; amount: number; estimated?: boolean; action: ReactNode; form?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-1 gap-2.5 border-t border-line px-[18px] py-3.5 first:border-t-0 sm:grid-cols-[1fr_auto] sm:gap-4">
      <div className="flex min-w-0 items-start gap-2.5">
        <span aria-hidden="true" className="mt-px grid h-[22px] w-[22px] flex-none place-items-center rounded-full border border-line-strong bg-canvas-sunken text-[11.5px] font-bold">{rank}</span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold leading-snug text-ink">{title}</h3>
          <p className="mb-2 mt-0.5 text-[12.5px] text-ink-muted">{why}</p>
          {parts && parts.length > 1 ? (
            <ul className="mb-2 grid gap-0.5 text-[12.5px] text-ink-muted" aria-label="Partes del pedido">
              {parts.map((p, i) => <li key={i} className="flex justify-between gap-3"><span>{p.label}</span><span className="tabular-nums">{clp(p.amount)}</span></li>)}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">{chips.map((c, i) => <Chip key={i} c={c} />)}{link}</div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end sm:justify-start sm:gap-2">
        <span className={`text-[17px] font-bold tracking-tight tabular-nums ${estimated ? "border-b border-dashed border-warn italic" : ""}`}>{estimated ? "≈ " : ""}{clp(amount)}</span>
        {action}
      </div>
      {form}
    </li>
  );
}
