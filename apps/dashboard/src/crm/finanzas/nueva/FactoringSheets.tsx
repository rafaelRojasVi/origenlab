/** Factoring sheets: «Ceder a factoring» and «Registrar liquidación» / «Liberar retención» (one sheet, two modes). */
import { useRef, useState } from "react";
import { FormField, TextInput } from "../../ui";
import { DayInput } from "./DayInput";
import { DOC_ACCEPT, docProblem } from "./docsApi";
import { checkSettlement, type Cesion } from "./factoringCalc";
import { FormSheet } from "./FormSheet";
import { clp } from "./plataCalc";
import { amountEcho } from "./TransferSheet";

export interface CedeArgs { ceded_on: string; factor_name: string; factor_rut?: string; amount_ceded?: number }

export function CederSheet({ total, today, busy, error, onClose, onSave }: { total: number; today: string; busy: boolean; error: string | null; onClose: () => void; onSave: (a: CedeArgs) => void }) {
  const [date, setDate] = useState(today);
  const [name, setName] = useState("");
  const [rut, setRut] = useState("");
  const [text, setText] = useState("");
  const a = text.trim() ? amountEcho(text) : { value: total, echo: "", error: null };
  const future = date > today;
  const canSubmit = !!date && !future && name.trim().length > 1 && a.value !== null && a.value > 0 && a.value <= total;
  return (
    <FormSheet title="Ceder a factoring" subtitle="La factura la cobra el factoring; tú recibes lo que liquide." onClose={onClose} busy={busy} canSubmit={canSubmit} submitLabel="Ceder factura" error={error}
      onSubmit={() => onSave({ ceded_on: date, factor_name: name.trim(), ...(rut.trim() ? { factor_rut: rut.trim() } : {}), ...(text.trim() ? { amount_ceded: a.value! } : {}) })}>
      <FormField label="Factoring" htmlFor="ced-name" required><TextInput id="ced-name" value={name} onChange={setName} placeholder="Nombre del factoring" /></FormField>
      <FormField label="RUT del factoring (opcional)" htmlFor="ced-rut"><TextInput id="ced-rut" value={rut} onChange={setRut} placeholder="11.111.111-1" /></FormField>
      <FormField label="Fecha de la cesión" htmlFor="ced-date" required error={future ? "La fecha no puede ser futura." : null}><DayInput id="ced-date" value={date} onChange={setDate} invalid={future} /></FormField>
      <FormField label="Monto cedido, con IVA (déjalo vacío si cedes toda la factura)" htmlFor="ced-amt" error={a.error ?? (a.value !== null && a.value > total ? `Pasa del total de la factura (${clp(total)}).` : null)} hint={a.echo || `Toda la factura: ${clp(total)}`}>
        <TextInput id="ced-amt" value={text} onChange={setText} placeholder={String(total)} />
      </FormField>
    </FormSheet>
  );
}

export interface PayoutArgs { paid_on: string; amount_received: number; retained_amount?: number; file?: File }

export function PayoutSheet({ mode, cesion, today, busy, error, onClose, onSave, initial }: { initial?: { day: string; amount: number }; mode: "payout" | "release"; cesion: Cesion; today: string; busy: boolean; error: string | null; onClose: () => void; onSave: (a: PayoutArgs) => void }) {
  const [date, setDate] = useState(initial?.day ?? today);
  const [rec, setRec] = useState(initial ? String(initial.amount) : "");
  const [ret, setRet] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const r = amountEcho(rec);
  const t = ret.trim() ? amountEcho(ret) : { value: 0, echo: "", error: null };
  const future = date > today;
  const release = mode === "release";
  const chk = r.value !== null && t.value !== null && !release ? checkSettlement(cesion, r.value, t.value) : null;
  const over = release && r.value !== null && r.value > cesion.retenido_clp;
  const canSubmit = !!date && !future && r.value !== null && r.value > 0 && t.value !== null && !chk?.error && !over && !fileProblem;
  return (
    <FormSheet title={release ? "Liberar retención" : "Registrar liquidación"} subtitle={`${cesion.factor_name} · cedido ${clp(cesion.amount_ceded)}`} onClose={onClose} busy={busy} canSubmit={canSubmit}
      submitLabel={release ? "Guardar liberación" : "Guardar liquidación"} error={error}
      onSubmit={() => onSave({ paid_on: date, amount_received: r.value!, ...(!release && t.value ? { retained_amount: t.value } : {}), file: file ?? undefined })}>
      <FormField label="Fecha en que te depositaron" htmlFor="liq-date" required error={future ? "La fecha no puede ser futura." : null}><DayInput id="liq-date" value={date} onChange={setDate} invalid={future} /></FormField>
      <FormField label="Monto que te depositaron, en pesos" htmlFor="liq-rec" required error={r.error ?? (over ? `El factoring solo retiene ${clp(cesion.retenido_clp)}.` : null)} hint={r.echo || "Lo que llegó a la cuenta."}>
        <TextInput id="liq-rec" value={rec} onChange={setRec} placeholder="900.000" />
      </FormField>
      {!release ? (
        <FormField label="Monto que el factoring retiene (opcional)" htmlFor="liq-ret" error={t.error} hint={t.echo || "Lo que te devuelve después, si no hay retención déjalo vacío."}>
          <TextInput id="liq-ret" value={ret} onChange={setRet} placeholder="0" />
        </FormField>
      ) : null}
      {chk && !chk.error && r.value !== null ? <p className="text-[12px] text-ink-muted" aria-live="polite">Descuento del factoring (su comisión): <b className="tabular-nums text-ink">{clp(chk.descuento)}</b>. Es un costo de esa venta, no plata que salió de tu bolsillo.</p> : null}
      {chk?.error ? <p role="alert" className="text-[12px] text-bad">{chk.error}</p> : null}
      <div>
        <button type="button" onClick={() => pick.current?.click()} className="text-[13px] font-medium text-accent underline underline-offset-2">{file ? `Archivo: ${file.name} (cambiar)` : "+ Adjuntar la liquidación (PDF, opcional)"}</button>
        <input ref={pick} type="file" accept={DOC_ACCEPT} className="hidden" aria-label="Liquidación del factoring"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const p = docProblem(f); setFileProblem(p); setFile(p ? null : f); }} />
        {fileProblem ? <p role="alert" className="mt-1 text-[12px] text-bad">{fileProblem}</p> : null}
      </div>
    </FormSheet>
  );
}
