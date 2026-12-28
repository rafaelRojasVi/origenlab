/** A refused button, in words the owner and Tatiana read: never raw JSON, always «no se cambió nada». */
import { envelopeOfError, refusalOfError } from "../../../api/refusalEnvelope";

const TEXT: Record<string, string> = {
  allocation_not_sebastian: "Solo se puede separar una entrega de Sebastián en compras que pagó él. Cambia «Pagó con» de esa compra, o elige otra.",
  possible_duplicate_transfer: "Ese mismo traspaso se anotó hace un momento. Revisa Movimientos: si es otro distinto, cambia la fecha o el monto.",
  duplicate_payment_line: "Una fila aparece dos veces en el pago. Junta los montos en una sola línea.",
  row_has_payments: "Esta fila ya tiene pagos registrados, y quién pagó y cuándo salen de ellos. Para cambiarlo, edita o quita un pago en la lista de Pagos de la fila.",
  row_paid_by_hand: "Esta fila tiene una fecha de pago puesta a mano. Quita esa fecha (en «Pagado el») y luego registra el pago.",
  fx_rate_missing: "No hay dólar guardado para esa fecha, así que no se pueden calcular los pesos. Escribe lo que costó en pesos y vuelve a guardar.",
  payment_not_found: "Ese pago ya no existe. Recarga la página.",
  payment_removed: "Ese pago ya está quitado. Recarga la página.",
  invoice_not_ceded: "Esta factura no está cedida a un factoring.",
  payment_not_a_settlement: "Ese pago no calza con una liquidación (el total, desde la fecha de la cesión). Si fue un error, quítalo; si no, registra la liquidación a mano.",
  payment_not_removed: "Ese pago no está quitado.",
  amount_clp_required: "No hay dólar del día para calcular los pesos. Escribe lo que costó en pesos y vuelve a guardar.",
  stale_version: "Otra persona cambió esta fila mientras la editabas. Ya cargué lo último; lo que escribiste sigue aquí. Revísalo y vuelve a Guardar.",
  confirmation_by_registrant: "No la puedes confirmar tú: la tiene que confirmar otra persona, no quien la anotó. Hasta entonces no cuenta en Mi plata (queda en $0).",
  partner_transfer_confirmed: "Ya está confirmada.",
  partner_transfer_removed: "Esa fila está quitada.",
  partner_transfer_not_removed: "Esa fila no está quitada.",
  partner_transfer_has_allocations: "Esta entrega ya está separada en gastos. Vacía primero lo separado.",
  transfer_below_allocated: "El monto no puede ser menor que lo ya separado.",
  partner_transfer_not_entrega: "Solo una entrega se puede separar.",
  allocation_over_transfer: "Lo separado pasa del monto de la entrega.",
  allocation_target_not_found: "Esa compra ya no existe. Recarga y elige otra.",
  invoice_ceded: "Esta factura está cedida a un factoring: lo cobrado es lo que el factoring liquida, no un pago del cliente. Registra la liquidación.",
  invoice_not_cedable: "Una nota de crédito o de débito no se puede ceder.",
  invoice_annulled: "Esa factura está anulada: no se puede ceder.",
  invoice_already_ceded: "Esta factura ya está cedida. Recarga para verla.",
  amount_exceeds_invoice: "El monto cedido pasa del total de la factura.",
  cession_before_invoice: "La cesión no puede ser antes de la fecha de la factura.",
  cession_has_payouts: "Esta cesión ya tiene liquidaciones. Quítalas primero y luego deshaz la cesión.",
  payout_exceeds_cession: "Lo recibido más lo retenido pasa del monto cedido.",
  payout_before_cession: "La liquidación no puede ser antes de la fecha de la cesión.",
  document_not_on_cession: "El archivo debe estar adjunto a la cesión.",
  release_exceeds_retention: "Esa liberación pasa de lo que el factoring aún retiene.",
  payout_has_releases: "Esta liquidación tiene liberaciones de retención. Quítalas primero.",
  payout_already_removed: "Esa liquidación ya estaba quitada.",
  payment_exceeds_row: "Ese pago pasa de lo que falta pagar en una de las filas.",
  supplier_order_paid: "Ese pedido ya está pagado. Recarga la página.",
  amount_not_owed: "Los pedidos en pesos se pagan exactos y el monto no calza con lo que se debe. Revisa los pesos que salieron de su cuenta.",
  supplier_payee_empty: "Escribe los datos para pagar.",
  row_has_no_total: "Una de las filas no tiene monto: no se le puede registrar un pago.",
  document_not_on_row: "El comprobante debe estar adjunto a una de las filas del pago.",
  duplicate_payment_row: "Una fila aparece dos veces en el pago. Junta los montos en una sola línea.",
  payment_already_removed: "Ese pago ya estaba quitado.",
  supplier_order_holds_allocation: "Este pedido tiene plata separada de una entrega. Vacía primero lo separado.",
  supplier_order_has_links: "Este pedido está enlazado a una factura. Quita primero el enlace.",
  supplier_order_has_payments: "Este pedido tiene pagos registrados. Quita primero los pagos.",
  supplier_order_removed: "Ese pedido ya está quitado.",
  supplier_order_not_removed: "Ese pedido no está quitado.",
  supplier_order_not_found: "Ese pedido ya no existe.",
  expense_not_removed: "Ese gasto ya está devuelto.",
  document_not_removed: "Ese archivo ya está devuelto.",
  purchase_allocation_not_removed: "Esa asignación ya está devuelta.",
  subject_removed: "La fila de este archivo está quitada: devuélvela primero.",
  expense_document_reclassified: "Ese gasto cambió de tipo y ya no se puede devolver.",
  purchase_allocation_case_taken: "Esa compra ya está asignada a otro caso.",
  purchase_allocation_over_one: "Devolver esa asignación pasaría de la compra completa.",
  expense_in_future: "La fecha no puede ser futura.",
  paid_on_in_future: "La fecha de pago no puede ser futura.",
  date_in_future: "La fecha no puede ser futura.",
  document_already_attached: "Ese archivo ya está en esta fila.",
  document_already_removed: "Ese archivo ya estaba quitado.",
  conflict: "Ese archivo ya está adjunto en otra fila. Ábrelo desde allá o sube otro.",
  storage_unavailable: "Aquí no está configurado el almacenamiento de archivos.",
};

export function plainError(err: unknown): string {
  const r = refusalOfError(err);
  if (!r) return "No se pudo guardar. Revisa la conexión; no se cambió nada.";
  const details = envelopeOfError(err).details;
  if (r.code === "payment_exceeds_row" && details && typeof details.total_clp === "number" && typeof details.paid_clp === "number") {
    const f = (n: number) => `$ ${n.toLocaleString("es-CL")}`;
    return `Ese pago pasa de lo que falta en una fila: vale ${f(details.total_clp)} y ya tiene ${f(details.paid_clp)} pagados.`;
  }
  if (r.code.endsWith("_removed") && !TEXT[r.code]) return "Una de las filas está quitada: recarga la página.";
  // The API writes this one in Spanish, with who registered it and what to do: show it as is.
  if (r.code === "confirmation_by_registrant" && r.message && !/^[a-z_]+$/.test(r.message)) return r.message;
  if (TEXT[r.code]) return TEXT[r.code];
  if (r.status === 415) return "Solo se aceptan archivos PDF, JPG o PNG, o un aviso del banco como texto (.txt o .eml). Un texto solo va como comprobante.";
  if (r.status === 413) return "El archivo pesa más de 20 MB.";
  if (r.status === 403) return "Tu usuario no puede hacer este cambio.";
  return "No se pudo guardar. No se cambió nada.";
}
