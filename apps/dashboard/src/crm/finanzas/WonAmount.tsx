/**
 * «Monto según la OC» — what a won case sold for when the client's OC orders more than the quote priced
 * (`set-won-amount`). The quote is never rewritten: this net replaces it in every Finanzas figure.
 */
import { useRef, useState, type FormEvent } from "react";
import { keyAfterFailure, newCaseCommandKey, useMayRunCaseCommands } from "../caseCommands";
import { formatMoney } from "../money";
import { clpTextToInt } from "../quotes/quoteFormat";
import { Button, FormField, TextInput, toast } from "../ui";
import { financeRefusal, setWonAmount, type VentaFicha } from "./financeApi";

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";

/** «Cotizado $X · OC $Y» when the OC differs from the quote; else the quote's net alone. */
export function wonAmountLine(w: VentaFicha["won_amount"]): string {
  if (w.oc_net !== null && w.oc_net !== w.quoted_net) return `Cotizado ${w.quoted_net === null ? "—" : clp(w.quoted_net)} · OC ${clp(w.oc_net)}`;
  return w.quoted_net === null ? "Sin monto: anota el monto según la OC" : `Cotizado ${clp(w.quoted_net)}`;
}

/** The «Monto según la OC» note of the «Venta sin IVA» row: the line, «Editar» and the form. */
export function WonAmount({ f, onDone }: { f: VentaFicha; onDone: () => void }) {
  const may = useMayRunCaseCommands();
  const [open, setOpen] = useState(false);
  const [net, setNet] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());
  const w = f.won_amount ?? { quoted_net: null, oc_net: null, case_version: null };
  const amount = clpTextToInt(net);
  const valid = amount !== null && reason.trim().length > 0;

  async function send(wonNet: number | null, note: string) {
    if (w.case_version === null) return;
    setBusy(true);
    setError(null);
    try {
      await setWonAmount({ opportunity_id: f.case_id, opportunity_version: w.case_version, won_net: wonNet, note }, key.current);
      key.current = newCaseCommandKey();
      toast(wonNet === null ? "Se usa el monto de la cotización." : "Monto según la OC guardado.", "good");
      setOpen(false);
      onDone();
    } catch (err) {
      key.current = keyAfterFailure(err, key.current);
      setError(financeRefusal(err)?.message ?? (err instanceof Error ? err.message : "No se pudo guardar"));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid && amount !== null) void send(amount, reason.trim());
  }

  return (
    <span className="block" aria-label="Monto según la OC">
      <span className="block" data-testid="won-amount-line">{w.quoted_net === null && w.oc_net === null ? "" : "Monto según la OC: "}{wonAmountLine(w)}</span>
      {f.warnings.filter((x) => x.includes("escaló")).map((x) => <span key={x} className="mt-0.5 block text-xs text-warn" data-testid="won-amount-scaled">{x}</span>)}
      {may && !open && w.case_version !== null && <span className="mt-1 block"><Button type="button" variant="secondary" onClick={() => { setNet(w.oc_net ? String(w.oc_net) : ""); setOpen(true); }}>Editar</Button></span>}
      {open && (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-2 font-normal" aria-label="Editar monto según la OC">
          <FormField label="Monto neto de la OC (CLP)" htmlFor="won-net" required hint="Lo que el cliente pidió en su OC, sin IVA. La cotización no cambia.">
            <TextInput id="won-net" value={net} onChange={(v) => { setNet(v); setError(null); }} />
          </FormField>
          <FormField label="Motivo" htmlFor="won-reason" required>
            <TextInput id="won-reason" value={reason} onChange={(v) => { setReason(v); setError(null); }} maxLength={500} />
          </FormField>
          {error ? <p role="alert" className="text-xs text-bad">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!valid || busy} busy={busy} busyLabel="Guardando…">Guardar</Button>
            {w.oc_net !== null && (
              <Button type="button" variant="quiet" disabled={busy || !reason.trim()} onClick={() => void send(null, reason.trim())}>Usar el monto de la cotización</Button>
            )}
            <Button type="button" variant="quiet" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          </div>
        </form>
      )}
    </span>
  );
}
