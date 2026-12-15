/** Register or edit one entrega / pago (Sebastián or Tatiana). Whole-peso typing with an echo of what was understood. */
import { useState } from "react";
import { FormField, SelectInput, TextInput, TextareaInput } from "../../ui";
import { clpTextToInt } from "../../quotes/quoteFormat";
import { DayInput } from "./DayInput";
import { FormSheet } from "./FormSheet";
import { clp } from "./plataCalc";
import type { Partner, Transfer, UpsertTransferArgs } from "./plataApi";

export type TransferMode = "entrega" | "pago";

const MAX_PESOS = 50_000_000;
/** The ONE reading of a typed amount for every sheet: whole pesos, never a guessed «250,000», never a typo of zeros. */
export function amountEcho(text: string): { value: number | null; echo: string; error: string | null } {
  const t = text.trim().replace(/\s+/g, "").replace(/^\$/, "");
  if (!t) return { value: null, echo: "", error: null };
  // «250,000» is how other countries write a thousand; Chile writes a decimal comma: ask instead of saving $250.
  if (/^\d{1,3}(,\d{3})+$/.test(t)) return { value: null, echo: "", error: `¿Quisiste decir ${t.replace(/,/g, ".")}? Usa punto para los miles.` };
  const value = clpTextToInt(text);
  if (value === null) return { value: null, echo: "", error: "Escribe pesos enteros, por ejemplo 250.000." };
  if (value > MAX_PESOS) return { value: null, echo: "", error: `${clp(value)} es mucho: revisa los ceros.` };
  return { value, echo: `Son ${clp(value)}`, error: null };
}

export function TransferSheet({ mode, today, existing, initialPartner, busy, error, onClose, onSave }: {
  mode: TransferMode;
  today: string;
  existing?: Transfer;
  /** «Registrar retiro de Tatiana» opens the pago with her already chosen. */
  initialPartner?: Partner;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (args: UpsertTransferArgs) => void;
}) {
  const [partner, setPartner] = useState<Partner>(existing?.partner ?? initialPartner ?? "sebastian");
  const [date, setDate] = useState(existing?.date ?? today);
  const [amount, setAmount] = useState(existing ? String(existing.amount_clp) : "");
  const [paidTo, setPaidTo] = useState<"empresa" | "proveedor">(existing?.paid_to ?? "empresa");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const a = amountEcho(amount);
  const entrega = mode === "entrega";
  const future = date > today;
  const title = existing ? "Editar " + (entrega ? "entrega" : "pago") : entrega ? "Registrar entrega" : initialPartner === "tatiana" ? "Registrar retiro de Tatiana" : "Registrar pago";
  const submit = () => {
    if (a.value === null) return;
    onSave({
      ...(existing ? { transfer_id: existing.id, expected_version: existing.version } : {}),
      partner, direction: entrega ? "in" : "out", transferred_on: date, amount_clp: a.value,
      paid_to: entrega && partner === "sebastian" ? paidTo : "empresa",
      ...(notes.trim() ? { transfer_notes: notes.trim() } : {}),
      note: existing ? "Editada desde Mi plata." : "Registrada desde Mi plata.",
    });
  };
  return (
    <FormSheet title={title} subtitle={entrega ? "Plata que un socio puso en la empresa." : "Plata que la empresa le pagó a un socio."}
      onClose={onClose} onSubmit={submit} busy={busy} canSubmit={a.value !== null && !future && !!date} error={error}>
      <FormField label={entrega ? "Quién la puso" : "A quién se le pagó"} htmlFor="ts-partner">
        <SelectInput id="ts-partner" value={partner} onChange={(v) => setPartner(v as Partner)} options={[{ value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }]} />
      </FormField>
      <FormField label="Monto en pesos" htmlFor="ts-amount" required error={a.error} hint={a.echo || "Sin decimales."}>
        <TextInput id="ts-amount" value={amount} onChange={setAmount} placeholder="250.000" invalid={!!a.error} describedBy="ts-amount-error" />
      </FormField>
      <FormField label="Fecha" htmlFor="ts-date" required error={future ? "La fecha no puede ser futura." : null}>
        <DayInput id="ts-date" value={date} onChange={setDate} invalid={future} />
      </FormField>
      {entrega && partner === "sebastian" ? (
        <FormField label="A quién se pagó" htmlFor="ts-paidto" hint="Si Sebastián le pagó directo al proveedor, cuenta como separado completo.">
          <SelectInput id="ts-paidto" value={paidTo} onChange={(v) => setPaidTo(v as "empresa" | "proveedor")} options={[{ value: "empresa", label: "A la empresa" }, { value: "proveedor", label: "Directo al proveedor" }]} />
        </FormField>
      ) : null}
      <FormField label="Nota (opcional)" htmlFor="ts-notes">
        <TextareaInput id="ts-notes" value={notes} onChange={setNotes} rows={2} maxLength={500} />
      </FormField>
    </FormSheet>
  );
}
