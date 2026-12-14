/** Add or edit a manual expense of the company: what, when, how much (con IVA, whole pesos), who paid. */
import { useState } from "react";
import { FormField, SelectInput, TextInput } from "../../ui";
import type { UpsertExpenseArgs } from "../financeApi";
import { DayInput } from "./DayInput";
import { FormSheet } from "./FormSheet";
import { singlePayer, type GastoRow, type PaidBy } from "./gastosApi";
import { CATEGORY_LABEL } from "./gastosCalc";
import { amountEcho } from "./TransferSheet";

export function GastoSheet({ today, existing, busy, error, onClose, onSave }: {
  today: string;
  existing?: GastoRow;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (args: UpsertExpenseArgs) => void;
}) {
  const [category, setCategory] = useState(existing && CATEGORY_LABEL[existing.description ?? ""] ? existing.description! : "otros");
  const [date, setDate] = useState(existing?.date ?? today);
  const [amount, setAmount] = useState(existing ? String(existing.total) : "");
  const [paidBy, setPaidBy] = useState<PaidBy | "">(singlePayer(existing?.paid_by));
  const [notes, setNotes] = useState(existing && !CATEGORY_LABEL[existing.description ?? ""] ? (existing.description ?? "") : "");
  const a = amountEcho(amount);
  const submit = () => {
    if (a.value === null) return;
    onSave({
      ...(existing ? { expense_id: existing.refs.expense_id ?? undefined, expected_version: existing.version } : {}),
      month: `${date.slice(0, 7)}-01`, spent_on: date, category, amount_clp: a.value, ...(paidBy ? { paid_by: paidBy } : singlePayer(existing?.paid_by) ? { paid_by: null } : {}),
      ...(notes.trim() ? { expense_notes: notes.trim() } : {}),
    });
  };
  return (
    <FormSheet title={existing ? "Editar gasto" : "Agregar gasto"} subtitle="Un gasto de la empresa que no viene de un pedido ni del SII." onClose={onClose} onSubmit={submit}
      busy={busy} canSubmit={a.value !== null && !!date && date <= today} error={error}>
      <FormField label="Categoría" htmlFor="gs-cat" required hint={existing ? "Revisa la categoría: la lista no la trae." : undefined}>
        <SelectInput id="gs-cat" value={category} onChange={setCategory} options={Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))} />
      </FormField>
      <FormField label="Detalle (opcional)" htmlFor="gs-notes"><TextInput id="gs-notes" value={notes} onChange={setNotes} placeholder="Arriendo de diciembre" maxLength={200} /></FormField>
      <FormField label="Total con IVA, en pesos" htmlFor="gs-amount" required error={a.error} hint={a.echo || "Sin decimales. El desglose de IVA queda «sin dato»."}>
        <TextInput id="gs-amount" value={amount} onChange={setAmount} placeholder="119.000" invalid={!!a.error} describedBy="gs-amount-error" />
      </FormField>
      <FormField label="Fecha" htmlFor="gs-date" required error={date > today ? "La fecha no puede ser futura." : null}><DayInput id="gs-date" value={date} onChange={setDate} invalid={date > today} /></FormField>
      <FormField label="Pagado con" htmlFor="gs-paid">
        <SelectInput id="gs-paid" value={paidBy} onChange={(v) => setPaidBy(v as PaidBy | "")} options={[{ value: "", label: "Falta dato" }, { value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }]} />
      </FormField>
    </FormSheet>
  );
}
