/** Add or edit a manual expense of the company: what, when, how much (con IVA, whole pesos), who paid. */
import { useState } from "react";
import { FormField, SelectInput, TextInput, TextareaInput } from "../../ui";
import type { UpsertExpenseArgs } from "../financeApi";
import { FormSheet } from "./FormSheet";
import type { GastoRow, PaidBy } from "./gastosApi";
import { amountEcho } from "./TransferSheet";

export function GastoSheet({ today, existing, busy, error, onClose, onSave }: {
  today: string;
  existing?: GastoRow;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (args: UpsertExpenseArgs) => void;
}) {
  const [what, setWhat] = useState(existing?.description ?? "");
  const [date, setDate] = useState(existing?.date ?? today);
  const [amount, setAmount] = useState(existing ? String(existing.total) : "");
  const [paidBy, setPaidBy] = useState<PaidBy>(existing?.paid_by ?? "empresa");
  const [notes, setNotes] = useState("");
  const a = amountEcho(amount);
  const submit = () => {
    if (a.value === null) return;
    onSave({
      ...(existing ? { expense_id: existing.refs.expense_id ?? undefined, expected_version: existing.version } : {}),
      month: `${date.slice(0, 7)}-01`, category: what.trim(), amount_clp: a.value, paid_by: paidBy,
      ...(notes.trim() ? { expense_notes: notes.trim() } : {}),
    });
  };
  return (
    <FormSheet title={existing ? "Editar gasto" : "Agregar gasto"} subtitle="Un gasto de la empresa que no viene de un pedido ni del SII." onClose={onClose} onSubmit={submit}
      busy={busy} canSubmit={a.value !== null && what.trim().length > 0 && !!date} error={error}>
      <FormField label="Qué es" htmlFor="gs-what" required><TextInput id="gs-what" value={what} onChange={setWhat} placeholder="Arriendo de oficina" maxLength={120} /></FormField>
      <FormField label="Total con IVA, en pesos" htmlFor="gs-amount" required error={a.error} hint={a.echo || "Sin decimales. El desglose de IVA queda «sin dato»."}>
        <TextInput id="gs-amount" value={amount} onChange={setAmount} placeholder="119.000" invalid={!!a.error} describedBy="gs-amount-error" />
      </FormField>
      <FormField label="Fecha" htmlFor="gs-date" required><TextInput id="gs-date" type="date" value={date} onChange={setDate} /></FormField>
      <FormField label="Pagado con" htmlFor="gs-paid">
        <SelectInput id="gs-paid" value={paidBy} onChange={(v) => setPaidBy(v as PaidBy)} options={[{ value: "empresa", label: "Plata de la empresa" }, { value: "sebastian", label: "Plata de Sebastián" }, { value: "tatiana", label: "Plata de Tatiana" }]} />
      </FormField>
      <FormField label="Nota (opcional)" htmlFor="gs-notes"><TextareaInput id="gs-notes" value={notes} onChange={setNotes} rows={2} maxLength={500} /></FormField>
    </FormSheet>
  );
}
