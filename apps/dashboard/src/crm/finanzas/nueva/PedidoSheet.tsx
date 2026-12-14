/** «Pedido a proveedor» from Gastos: a real order (or the real one of an estimated row). Uses the existing `upsert-supplier-order`. */
import { useState } from "react";
import { parseAmount } from "../../fx";
import { FormField, SelectInput, TextInput } from "../../ui";
import type { SupplierOrder, UpsertSupplierOrderArgs } from "../financeApi";
import { DayInput } from "./DayInput";
import { FormSheet } from "./FormSheet";
import { amountEcho } from "./TransferSheet";

/** What the API answered for an order saved in USD/EUR without pesos: the pesos and the dollar it used, or null when it did not convert. */
export function fxReceiptText(rec: { amount_clp?: number; fx?: { currency: string; rate: number; as_of: string; estimado: boolean } | null }): string | null {
  if (!rec.fx || typeof rec.amount_clp !== "number") return null;
  const n = (v: number, d = 0) => v.toLocaleString("es-CL", { minimumFractionDigits: d, maximumFractionDigits: d });
  return `Pedido en ${rec.fx.currency}: $${n(rec.amount_clp)} con el valor ${rec.fx.currency} de $${n(rec.fx.rate, 2)} del ${rec.fx.as_of.split("-").reverse().join("-")}${rec.fx.estimado ? " (estimado hasta que se pague)" : ""}.`;
}

export interface PedidoInit { caseId?: string; amountClp?: number; supplier?: string; existing?: SupplierOrder }

export function PedidoSheet({ today, init, cases, busy, error, onClose, onSave }: {
  today: string; init?: PedidoInit; cases: Array<{ id: string; label: string }> | null; busy: boolean; error: string | null; onClose: () => void; onSave: (a: UpsertSupplierOrderArgs) => void;
}) {
  const ex = init?.existing;
  const [caseId, setCaseId] = useState(ex?.opportunity_id ?? init?.caseId ?? "");
  const [supplier, setSupplier] = useState(ex?.supplier_name ?? init?.supplier ?? "");
  const [orderedOn, setOrderedOn] = useState(ex?.ordered_on ?? today);
  const [currency, setCurrency] = useState(ex?.currency ?? "CLP");
  const [amount, setAmount] = useState(ex ? String(ex.amount_original) : init?.amountClp ? String(init.amountClp) : "");
  const [clpText, setClpText] = useState(ex && ex.currency !== "CLP" && ex.amount_clp ? String(ex.amount_clp) : "");
  const initClp = ex && ex.currency !== "CLP" && ex.amount_clp ? String(ex.amount_clp) : "";
  const [paidOn, setPaidOn] = useState(ex?.paid_on ?? "");
  const [arrival, setArrival] = useState(ex?.expected_arrival_on ?? "");
  const [received, setReceived] = useState(ex?.received_on ?? "");
  const [notes, setNotes] = useState(ex?.notes ?? "");
  const foreignNow = currency !== "CLP";
  // Pesos take whole pesos; a dollar or euro amount takes cents («250,50»).
  const money = (text: string) => { if (!foreignNow) return amountEcho(text); const v = text.trim() === "" ? null : parseAmount(text); return text.trim() === "" ? { value: null as number | null, echo: "", error: null as string | null } : v === null || v <= 0 ? { value: null, echo: "", error: "Escribe el monto con coma para los centavos, por ejemplo 250,50." } : { value: v, echo: `${currency} ${v.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, error: null }; };
  const a = money(amount);
  const c = clpText.trim() ? amountEcho(clpText) : { value: undefined as number | undefined | null, echo: "", error: null as string | null };
  const foreign = currency !== "CLP";
  const future = orderedOn > today || paidOn > today || received > today;
  const canSubmit = supplier.trim().length > 1 && !!orderedOn && a.value !== null && a.value > 0 && !c.error && !future;
  return (
    <FormSheet title={ex ? "Editar pedido" : "Pedido a proveedor"} subtitle="Un pedido real: reemplaza al costo estimado de la cotización." onClose={onClose} busy={busy} canSubmit={canSubmit} error={error} submitLabel="Guardar pedido"
      onSubmit={() => onSave({ ...(ex ? { order_id: ex.order_id, expected_version: ex.version } : {}), ...(arrival ? { expected_arrival_on: arrival } : {}), ...(received ? { received_on: received } : {}), supplier_name: supplier.trim(), ordered_on: orderedOn, amount_original: a.value!, currency, ...(caseId ? { opportunity_id: caseId } : {}), ...(paidOn ? { paid_on: paidOn } : {}),
        ...(foreign ? (c.value && (clpText !== initClp || (a.value === ex?.amount_original && currency === ex?.currency) || !ex) ? { amount_clp: c.value } : {}) : {}), ...(!foreign ? { amount_clp: a.value! } : {}), ...(notes.trim() ? { order_notes: notes.trim() } : {}) })}>
      <FormField label="Venta a la que se compró (opcional)" htmlFor="ped-case"><SelectInput id="ped-case" value={caseId} onChange={setCaseId} options={[{ value: "", label: cases ? "Sin venta" : "Cargando ventas…" }, ...(cases ?? []).map((x) => ({ value: x.id, label: x.label }))]} /></FormField>
      <FormField label="Proveedor" htmlFor="ped-sup" required><TextInput id="ped-sup" value={supplier} onChange={setSupplier} placeholder="Nombre del proveedor" /></FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Fecha del pedido" htmlFor="ped-date" required error={orderedOn > today ? "La fecha no puede ser futura." : null}><DayInput id="ped-date" value={orderedOn} onChange={setOrderedOn} invalid={orderedOn > today} /></FormField>
        <FormField label="Moneda" htmlFor="ped-cur"><SelectInput id="ped-cur" value={currency} onChange={setCurrency} options={["CLP", "USD", "EUR"].map((x) => ({ value: x, label: x }))} /></FormField>
      </div>
      <FormField label={foreign ? `Monto en ${currency}, sin IVA` : "Monto en pesos, con IVA"} htmlFor="ped-amt" required error={a.error} hint={a.echo}><TextInput id="ped-amt" value={amount} onChange={setAmount} /></FormField>
      {foreign ? <FormField label="Lo que costó en pesos (opcional)" htmlFor="ped-clp" error={c.error} hint={c.echo || "Si lo dejas vacío, el servidor lo calcula con el último dólar guardado y te dice cuál usó."}><TextInput id="ped-clp" value={clpText} onChange={setClpText} /></FormField> : null}
      <FormField label="Pagado el (opcional)" htmlFor="ped-paid" error={paidOn > today ? "La fecha no puede ser futura." : null}><DayInput id="ped-paid" value={paidOn} onChange={setPaidOn} invalid={paidOn > today} /></FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Llegada esperada (opcional)" htmlFor="ped-arr"><DayInput id="ped-arr" value={arrival} onChange={setArrival} /></FormField>
        <FormField label="Recibido el (opcional)" htmlFor="ped-rec" error={received > today ? "La fecha no puede ser futura." : null}><DayInput id="ped-rec" value={received} onChange={setReceived} invalid={received > today} /></FormField>
      </div>
      <FormField label="Notas (opcional)" htmlFor="ped-notes"><TextInput id="ped-notes" value={notes} onChange={setNotes} /></FormField>
    </FormSheet>
  );
}
