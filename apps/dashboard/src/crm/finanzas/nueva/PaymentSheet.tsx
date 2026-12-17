/** «Registrar pago»: one payment (a transfer) over one or several rows; the lines must add up to it. */
import { useRef, useState } from "react";
import { FormField, SelectInput, TextInput } from "../../ui";
import { DayInput } from "./DayInput";
import { DOC_ACCEPT, docProblem } from "./docsApi";
import { FormSheet } from "./FormSheet";
import { singlePayer, type GastoRow, type PaidBy, type PaymentLine } from "./gastosApi";
import { docSubject, shortName } from "./gastosCalc";
import { checkPayment, payable, remaining } from "./paymentCalc";
import { clp } from "./plataCalc";
import { amountEcho } from "./TransferSheet";

export interface PaymentArgs { paid_on: string; paid_by?: PaidBy; lines: PaymentLine[]; file?: File; firstRow: GastoRow }

export function PaymentSheet({ today, first, rows, busy, error, onClose, onSave }: {
  today: string;
  first: GastoRow;
  /** Every row of the page: the ones that can take a payment are offered as «otra fila». */
  rows: GastoRow[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (a: PaymentArgs) => void;
}) {
  const [date, setDate] = useState(today);
  const [paidBy, setPaidBy] = useState<PaidBy | "">(singlePayer(first.paid_by));
  const [amount, setAmount] = useState(remaining(first) ? String(remaining(first)) : "");
  const [picked, setPicked] = useState<Array<{ row: GastoRow; text: string }>>([{ row: first, text: "" }]);
  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const a = amountEcho(amount);
  const single = picked.length === 1;
  const lines = picked.map((p) => ({ row: p.row, amount: single ? a.value ?? 0 : amountEcho(p.text).value ?? 0, ok: single || amountEcho(p.text).value !== null }));
  const check = a.value === null ? null : checkPayment(a.value, lines);
  const others = rows.filter((r) => payable(r) && !picked.some((p) => p.row.id === r.id) && remaining(r) > 0);
  const future = date > today;
  const canSubmit = a.value !== null && !!date && !future && !check?.error && lines.every((l) => l.ok && l.amount > 0) && !fileProblem;
  const submit = () => {
    if (!canSubmit) return;
    onSave({
      paid_on: date, ...(paidBy ? { paid_by: paidBy } : {}), file: file ?? undefined, firstRow: first,
      lines: lines.map((l) => ({ subject_kind: docSubject(l.row)!.kind as PaymentLine["subject_kind"], subject_id: docSubject(l.row)!.id, amount_clp: l.amount })),
    });
  };
  return (
    <FormSheet wide title="Registrar pago" subtitle="Una transferencia que pagó una o varias filas." onClose={onClose} onSubmit={submit} busy={busy} canSubmit={canSubmit}
      submitLabel="Guardar pago" error={error ?? (check?.error && !single ? check.error : null)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Fecha del pago" htmlFor="pay-date" required error={future ? "La fecha no puede ser futura." : null}>
          <DayInput id="pay-date" value={date} onChange={setDate} invalid={future} />
        </FormField>
        <FormField label="Quién pagó" htmlFor="pay-by">
          <SelectInput id="pay-by" value={paidBy} onChange={(v) => setPaidBy(v as PaidBy | "")} options={[{ value: "", label: "Falta dato" }, { value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }]} />
        </FormField>
      </div>
      <FormField label="Monto del pago, en pesos" htmlFor="pay-amount" required error={a.error} hint={a.echo || "Lo que salió de la cuenta, con IVA."}>
        <TextInput id="pay-amount" value={amount} onChange={setAmount} placeholder="616.420" invalid={!!a.error} />
      </FormField>
      <div>
        <h3 className="mb-1 text-[13px] font-bold text-ink">Qué pagó</h3>
        <ul className="space-y-2">
          {picked.map((p, i) => (
            <li key={p.row.id} className="flex items-start gap-2">
              <span className="min-w-0 flex-1 pt-1.5 text-[13px] text-ink">{shortName(p.row)}<span className="block text-[11px] text-ink-muted">Falta pagar {clp(remaining(p.row))} de {clp(p.row.total)}</span></span>
              {single ? <span className="w-28 shrink-0 pt-1.5 text-right text-[13px] tabular-nums">{a.value !== null ? clp(a.value) : "—"}</span> : (
                <div className="w-32 shrink-0">
                  <TextInput value={p.text} onChange={(v) => setPicked((ps) => ps.map((x, j) => (j === i ? { ...x, text: v } : x)))} placeholder="Monto" invalid={!lines[i].ok} />
                  {a.value !== null && check && check.left > 0 ? <button type="button" onClick={() => setPicked((ps) => ps.map((x, j) => (j === i ? { ...x, text: String(Math.min(remaining(x.row), (amountEcho(x.text).value ?? 0) + check.left)) } : x)))} className="mt-0.5 text-[11px] font-medium text-accent underline underline-offset-2">Poner lo que falta</button> : null}
                  {!lines[i].ok ? <p className="mt-0.5 text-[11px] text-bad">{amountEcho(p.text).error ?? "Escribe el monto"}</p> : null}
                </div>
              )}
              {i > 0 ? <button type="button" aria-label={`Quitar ${shortName(p.row)} del pago`} onClick={() => setPicked((ps) => ps.filter((_, j) => j !== i))} className="h-8 w-8 shrink-0 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button> : <span className="w-8 shrink-0" />}
            </li>
          ))}
        </ul>
        {others.length ? (
          <div className="mt-2">
            <SelectInput id="pay-more" value="" onChange={(id) => { const r = rows.find((x) => x.id === id); if (r) setPicked((ps) => [...ps.map((p, i) => (i === 0 && !p.text && a.value ? { ...p, text: String(Math.min(a.value, remaining(p.row))) } : p)), { row: r, text: "" }]); }}
              options={[{ value: "", label: "+ Pagar también otra fila…" }, ...others.slice(0, 80).map((r) => ({ value: r.id, label: `${shortName(r)} · falta ${clp(remaining(r))}` }))]} />
          </div>
        ) : null}
        {!single && check ? <p className={`mt-2 text-[12px] ${check.left === 0 && !check.error ? "text-good" : "text-warn"}`} aria-live="polite">Suman {clp(check.sum)} de {a.value !== null ? clp(a.value) : "—"}{check.left ? ` · ${check.left > 0 ? "faltan" : "sobran"} ${clp(Math.abs(check.left))}` : " · cuadra"}</p> : null}
        {single && check?.error ? <p className="mt-2 text-[12px] text-bad" role="alert">{check.error}</p> : null}
      </div>
      <div>
        <button type="button" onClick={() => pick.current?.click()} className="text-[13px] font-medium text-accent underline underline-offset-2">{file ? `Comprobante: ${file.name} (cambiar)` : "+ Adjuntar el comprobante de la transferencia (opcional)"}</button>
        <input ref={pick} type="file" accept={DOC_ACCEPT} className="hidden" aria-label="Comprobante del pago"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const p = docProblem(f); setFileProblem(p); setFile(p ? null : f); }} />
        {fileProblem ? <p role="alert" className="mt-1 text-[12px] text-bad">{fileProblem}</p> : null}
        {file ? <p className="mt-1 text-[11px] text-ink-muted">Se adjunta a {shortName(first)} y queda ligado al pago.</p> : null}
      </div>
    </FormSheet>
  );
}
