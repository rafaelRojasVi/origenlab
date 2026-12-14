/** Register or edit one entrega / pago (Sebastián or Tatiana). Whole-peso typing with an echo of what was understood. */
import { useState } from "react";
import { FormField, SelectInput, TextInput, TextareaInput } from "../../ui";
import { clpTextToInt } from "../../quotes/quoteFormat";
import { FormSheet } from "./FormSheet";
import { clp } from "./plataCalc";
import type { Partner, Transfer, UpsertTransferArgs } from "./plataApi";

export type TransferMode = "entrega" | "pago";

export function amountEcho(text: string): { value: number | null; echo: string; error: string | null } {
  if (!text.trim()) return { value: null, echo: "", error: null };
  const value = clpTextToInt(text);
  return value === null
    ? { value: null, echo: "", error: "Escribe pesos enteros, por ejemplo 250.000." }
    : { value, echo: `Son ${clp(value)}`, error: null };
}

export function TransferSheet({ mode, today, existing, busy, error, onClose, onSave }: {
  mode: TransferMode;
  today: string;
  existing?: Transfer;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (args: UpsertTransferArgs) => void;
}) {
  const [partner, setPartner] = useState<Partner>(existing?.partner ?? "sebastian");
  const [date, setDate] = useState(existing?.date ?? today);
  const [amount, setAmount] = useState(existing ? String(existing.amount_clp) : "");
  const [paidTo, setPaidTo] = useState<"empresa" | "proveedor">(existing?.paid_to ?? "empresa");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const a = amountEcho(amount);
  const entrega = mode === "entrega";
  const future = date > today;
  const title = existing ? "Editar " + (entrega ? "entrega" : "pago") : entrega ? "Registrar entrega" : "Registrar pago";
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
        <TextInput id="ts-date" type="date" value={date} onChange={setDate} invalid={future} />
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
