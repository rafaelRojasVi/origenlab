/**
 * «Anticipo recibido» — the advance a client paid with the OC, before any factura exists (`set-case-advance-received`).
 * Finanzas stops asking for it and Hoy asks for the factura instead; «Quitar» undoes a mistake.
 */
import { useRef, useState, type FormEvent } from "react";
import { keyAfterFailure, newCaseCommandKey, useMayRunCaseCommands } from "../caseCommands";
import { clpTextToInt } from "../quotes/quoteFormat";
import { Button, FormField, TextInput, fmtDate, toast } from "../ui";
import { financeRefusal, setCaseAdvanceReceived, type VentaFicha } from "./financeApi";
import { clp, santiagoToday } from "./hoyFormat";

const REFUSED: Record<string, string> = {
  advance_received_in_future: "La fecha no puede ser futura.",
  case_version_conflict: "Alguien cambió esta venta recién; se recargó. Vuelve a intentarlo.",
};

export function AdvanceReceived({ f, onDone, patch }: { f: VentaFicha; onDone: () => void; patch: (change: (f: VentaFicha) => VentaFicha) => void }) {
  const may = useMayRunCaseCommands();
  const today = santiagoToday();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(today);
  const [amount, setAmount] = useState(f.sale ? String(Math.round(f.sale.total / 2)) : "");
  const [busy, setBusy] = useState(false);
  const key = useRef(newCaseCommandKey());
  const version = f.won_amount?.case_version ?? null;
  const n = clpTextToInt(amount);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && n !== null;

  async function send(on: string | null, clpAmount: number | null) {
    if (version === null || busy) return;
    setBusy(true);
    setOpen(false);
    // Shown at once; the command moves the case to the next version. A refusal puts the ficha back.
    patch((x) => ({ ...x, advance_received: on && clpAmount !== null ? { on, clp: clpAmount } : null, won_amount: { ...x.won_amount, case_version: version + 1 } }));
    try {
      await setCaseAdvanceReceived({ opportunity_id: f.case_id, opportunity_version: version, advance_received_on: on, advance_received_clp: clpAmount }, key.current);
      key.current = newCaseCommandKey();
      toast(on ? "Anticipo recibido guardado." : "Se quitó el anticipo recibido.", "good");
    } catch (err) {
      patch(() => f);
      setOpen(on !== null);
      key.current = keyAfterFailure(err, key.current);
      toast(REFUSED[financeRefusal(err)?.code ?? ""] ?? "No se pudo guardar. Revisa la conexión y vuelve a intentar.", "bad");
    } finally {
      setBusy(false);
      onDone();
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) void send(day, n);
  }

  const a = f.advance_received;
  return (
    <div className="mt-3 border-t border-line pt-3" data-testid="anticipo-recibido">
      {a ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[13px]">Anticipo recibido el {fmtDate(a.on)}: <b className="tabular-nums">{clp(a.clp)}</b></p>
          {may && version !== null ? <Button variant="quiet" disabled={busy} onClick={() => void send(null, null)}>Quitar</Button> : null}
        </div>
      ) : may && version !== null ? (
        open ? (
          <form onSubmit={submit} className="flex flex-wrap items-end gap-3" aria-label="Anticipo recibido">
            <FormField label="Fecha en que llegó" htmlFor="advance-day" required>
              <input id="advance-day" type="date" value={day} max={today} required disabled={busy} onChange={(e) => setDay(e.target.value)}
                className="h-10 rounded-md border border-line bg-canvas-raised px-2.5 text-[13px] text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600" />
            </FormField>
            <FormField label="Monto con IVA (CLP)" htmlFor="advance-amount" required>
              <TextInput id="advance-amount" value={amount} onChange={setAmount} />
            </FormField>
            <Button type="submit" variant="primary" disabled={!valid || busy} busy={busy} busyLabel="Guardando…">Guardar</Button>
            <Button type="button" variant="quiet" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          </form>
        ) : <Button variant="secondary" onClick={() => setOpen(true)}>Anticipo recibido</Button>
      ) : null}
    </div>
  );
}
