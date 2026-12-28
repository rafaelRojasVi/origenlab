/** «Registrar F29» from a month's row in Impuestos: what the F29 said (PPM, total) and the payment. Uses the existing `record-tax-period`. */
import { useRef, useState } from "react";
import { keyAfterFailure, newCaseCommandKey } from "../../caseCommands";
import { FormField, TextInput, toast } from "../../ui";
import type { IvaMonth, RecordTaxPeriodArgs } from "../financeApi";
import { isStaleFinanceEdit, recordTaxPeriod, STALE_FINANCE_TEXT } from "../financeApi";
import { DayInput } from "./DayInput";
import { FormSheet } from "./FormSheet";
import { periodText } from "./impuestosCalc";
import { plainError } from "./plainError";
import { amountEcho } from "./TransferSheet";

const opt = (text: string) => (text.trim() ? amountEcho(text) : { value: undefined as number | undefined | null, echo: "", error: null as string | null });
const asText = (n: number | null | undefined) => (n == null ? "" : String(n));

/** `onGuardar` lets a caller that saves its own way (the new Finanzas: command, one reload, «Deshacer») take the fields; true = saved, the sheet closes. */
export function F29Sheet({ month, today, onClose, onSaved, onGuardar }: { month: IvaMonth; today: string; onClose: () => void; onSaved: () => void; onGuardar?: (args: Omit<RecordTaxPeriodArgs, "period" | "expected_version">) => Promise<boolean> }) {
  const r = month.recorded;
  const [rate, setRate] = useState(r?.ppm_rate == null ? "" : String(Math.round(r.ppm_rate * 100000) / 1000));
  const [ppm, setPpm] = useState(asText(r?.ppm_amount));
  const [total, setTotal] = useState(asText(r?.f29_total));
  const [paidOn, setPaidOn] = useState(r?.paid_on ?? "");
  const [paid, setPaid] = useState(asText(r?.paid_amount));
  const [notes, setNotes] = useState(r?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());
  const a = { ppm: opt(ppm), total: opt(total), paid: opt(paid) };
  const rateNum = rate.trim() === "" ? undefined : Number(rate.replace(",", ".")) / 100;
  const rateBad = rateNum !== undefined && !Number.isFinite(rateNum);
  const pairBad = (paidOn === "") !== (a.paid.value === undefined);
  const future = paidOn > today;
  const empty = rateNum === undefined && paidOn === "" && [a.ppm, a.total, a.paid].every((x) => x.value === undefined);
  const canSubmit = !empty && !rateBad && !pairBad && !future && [a.ppm, a.total, a.paid].every((x) => !x.error);
  const save = async () => {
    setBusy(true); setError(null);
    if (onGuardar) {
      const ok = await onGuardar({ ppm_rate: rateNum, ppm_amount: a.ppm.value ?? undefined, f29_total: a.total.value ?? undefined, paid_on: paidOn || undefined, paid_amount: a.paid.value ?? undefined, tax_notes: notes.trim() || undefined });
      setBusy(false);
      if (ok) onClose();
      return;
    }
    try {
      await recordTaxPeriod({ period: month.period, ...(r ? { expected_version: r.version } : {}), ppm_rate: rateNum, ppm_amount: a.ppm.value ?? undefined, f29_total: a.total.value ?? undefined,
        paid_on: paidOn || undefined, paid_amount: a.paid.value ?? undefined, tax_notes: notes.trim() || undefined }, key.current);
      toast("F29 guardado.");
      onSaved(); onClose();
    } catch (err) {
      key.current = keyAfterFailure(err, key.current);
      if (isStaleFinanceEdit(err)) { toast(STALE_FINANCE_TEXT, "bad"); onSaved(); onClose(); return; }
      setError(plainError(err));
    } finally { setBusy(false); }
  };
  return (
    <FormSheet title={`F29 de ${periodText(month.period)}`} subtitle={r ? "Ya hay un F29 anotado: lo que guardes lo reemplaza." : month.to_pay == null ? "Todavía no hay un F29 anotado de este mes." : `Estimado: ${month.to_pay.toLocaleString("es-CL")} pesos de IVA a pagar.`} onClose={onClose} onSubmit={() => void save()} busy={busy} canSubmit={canSubmit} submitLabel="Guardar F29"
      error={error ?? (pairBad ? "Indica el día y el monto pagado, o ninguno de los dos." : null)}>
      {empty ? <p role="note" className="text-[12px] text-ink-muted">Escribe al menos el total del F29 o el pago para poder guardar.</p> : null}
      <FormField label="Total del F29 (con lo que dice el formulario del SII)" htmlFor="f29-total" error={a.total.error} hint={a.total.echo || "Pasa a ser el valor oficial del mes."}><TextInput id="f29-total" value={total} onChange={setTotal} placeholder="1.250.000" /></FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="PPM, tasa (%)" htmlFor="f29-rate" error={rateBad ? "Escribe un número, por ejemplo 0,25." : null}><TextInput id="f29-rate" value={rate} onChange={setRate} placeholder="0,25" /></FormField>
        <FormField label="PPM, monto en pesos" htmlFor="f29-ppm" error={a.ppm.error} hint={a.ppm.echo}><TextInput id="f29-ppm" value={ppm} onChange={setPpm} /></FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Pagado el" htmlFor="f29-paid-on" error={future ? "La fecha no puede ser futura." : null}><DayInput id="f29-paid-on" value={paidOn} onChange={setPaidOn} invalid={future} /></FormField>
        <FormField label="Monto pagado, en pesos" htmlFor="f29-paid" error={a.paid.error} hint={a.paid.echo}><TextInput id="f29-paid" value={paid} onChange={setPaid} /></FormField>
      </div>
      <FormField label="Notas (opcional)" htmlFor="f29-notes"><TextInput id="f29-notes" value={notes} onChange={setNotes} /></FormField>
    </FormSheet>
  );
}
