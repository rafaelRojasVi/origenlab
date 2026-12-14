/** «Pedido a proveedor» from Gastos: a real order (or the real one of an estimated row). Uses the existing `upsert-supplier-order`. */
import { useState } from "react";
import { FormField, SelectInput, TextInput } from "../../ui";
import type { UpsertSupplierOrderArgs } from "../financeApi";
import { DayInput } from "./DayInput";
import { FormSheet } from "./FormSheet";
import { amountEcho } from "./TransferSheet";

export interface PedidoInit { caseId?: string; amountClp?: number; supplier?: string }

export function PedidoSheet({ today, init, cases, busy, error, onClose, onSave }: {
  today: string; init?: PedidoInit; cases: Array<{ id: string; label: string }> | null; busy: boolean; error: string | null; onClose: () => void; onSave: (a: UpsertSupplierOrderArgs) => void;
}) {
  const [caseId, setCaseId] = useState(init?.caseId ?? "");
  const [supplier, setSupplier] = useState(init?.supplier ?? "");
  const [orderedOn, setOrderedOn] = useState(today);
  const [currency, setCurrency] = useState("CLP");
  const [amount, setAmount] = useState(init?.amountClp ? String(init.amountClp) : "");
  const [clpText, setClpText] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [notes, setNotes] = useState("");
  const a = amountEcho(amount);
  const c = clpText.trim() ? amountEcho(clpText) : { value: undefined as number | undefined | null, echo: "", error: null as string | null };
  const foreign = currency !== "CLP";
  const future = orderedOn > today || paidOn > today;
  const canSubmit = supplier.trim().length > 1 && !!orderedOn && a.value !== null && a.value > 0 && !c.error && !future;
  return (
    <FormSheet title="Pedido a proveedor" subtitle="Un pedido real: reemplaza al costo estimado de la cotización." onClose={onClose} busy={busy} canSubmit={canSubmit} error={error} submitLabel="Guardar pedido"
      onSubmit={() => onSave({ supplier_name: supplier.trim(), ordered_on: orderedOn, amount_original: a.value!, currency, ...(caseId ? { opportunity_id: caseId } : {}), ...(paidOn ? { paid_on: paidOn } : {}),
        ...(foreign && c.value ? { amount_clp: c.value } : {}), ...(!foreign ? { amount_clp: a.value! } : {}), ...(notes.trim() ? { order_notes: notes.trim() } : {}) })}>
      <FormField label="Venta a la que se compró (opcional)" htmlFor="ped-case"><SelectInput id="ped-case" value={caseId} onChange={setCaseId} options={[{ value: "", label: cases ? "Sin venta" : "Cargando ventas…" }, ...(cases ?? []).map((x) => ({ value: x.id, label: x.label }))]} /></FormField>
      <FormField label="Proveedor" htmlFor="ped-sup" required><TextInput id="ped-sup" value={supplier} onChange={setSupplier} placeholder="Nombre del proveedor" /></FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Fecha del pedido" htmlFor="ped-date" required error={orderedOn > today ? "La fecha no puede ser futura." : null}><DayInput id="ped-date" value={orderedOn} onChange={setOrderedOn} invalid={orderedOn > today} /></FormField>
        <FormField label="Moneda" htmlFor="ped-cur"><SelectInput id="ped-cur" value={currency} onChange={setCurrency} options={["CLP", "USD", "EUR"].map((x) => ({ value: x, label: x }))} /></FormField>
      </div>
      <FormField label={foreign ? `Monto en ${currency}, sin IVA` : "Monto en pesos, con IVA"} htmlFor="ped-amt" required error={a.error} hint={a.echo}><TextInput id="ped-amt" value={amount} onChange={setAmount} /></FormField>
      {foreign ? <FormField label="Lo que costó en pesos (opcional)" htmlFor="ped-clp" error={c.error} hint={c.echo || "Si no lo sabes, el sistema usa el dólar del día y lo marca estimado."}><TextInput id="ped-clp" value={clpText} onChange={setClpText} /></FormField> : null}
      <FormField label="Pagado el (opcional)" htmlFor="ped-paid" error={paidOn > today ? "La fecha no puede ser futura." : null}><DayInput id="ped-paid" value={paidOn} onChange={setPaidOn} invalid={paidOn > today} /></FormField>
      <FormField label="Notas (opcional)" htmlFor="ped-notes"><TextInput id="ped-notes" value={notes} onChange={setNotes} /></FormField>
    </FormSheet>
  );
}
