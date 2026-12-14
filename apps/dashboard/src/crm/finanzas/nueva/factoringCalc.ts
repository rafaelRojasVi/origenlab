/** Factoring: what a ceded sales invoice says, in words, and the arithmetic of a settlement. */
export interface CesionPayout { id: string; kind: "payout" | "release"; paid_on: string; amount_clp: number; retained_clp: number; document_id: string | null }
export interface Cesion {
  id: string; version: number; ceded_on: string; factor_name: string; factor_rut: string | null; amount_ceded: number;
  recibido_clp: number; retenido_clp: number; descuento_clp: number;
  estado: "cedida_sin_liquidar" | "liquidada" | "con_retencion"; falta_liquidacion: boolean;
  attach_to: { subject_kind: "invoice_cession"; subject_id: string };
  documents: Array<{ id: string; filename: string; kind: string; content_type: string; byte_size: number; attached_at: string; attached_by: string }>;
  payouts: CesionPayout[];
}

export const CESION_STATE: Record<Cesion["estado"], string> = {
  cedida_sin_liquidar: "cedida, falta la liquidación",
  liquidada: "cedida y liquidada",
  con_retencion: "cedida, con retención pendiente",
};

/** The alerts of a ceded invoice, each with what to do. */
export function cesionAlerts(alertas: string[] | undefined): Array<{ key: string; text: string; fix: string }> {
  const out: Array<{ key: string; text: string; fix: string }> = [];
  if (alertas?.includes("falta_liquidacion")) out.push({ key: "falta_liquidacion", text: "El factoring todavía no liquida: esta factura no cuenta como cobrada.", fix: "Cuando te depositen, usa «Registrar liquidación»." });
  if (alertas?.includes("pagos_de_cliente_no_cuentan")) out.push({ key: "pagos_de_cliente_no_cuentan", text: "Esta factura tiene pagos del cliente anotados, pero al estar cedida no cuentan.", fix: "Si ese pago en realidad fue lo que depositó el factoring, usa «Es la liquidación del factoring» en el pago. Si el cliente pagó a la empresa, deshaz la cesión. Quita un pago solo si de verdad se anotó por error." });
  if (alertas?.includes("pago_podria_ser_la_liquidacion")) out.push({ key: "pago_podria_ser_la_liquidacion", text: "Un pago anotado como del cliente parece ser el depósito del factoring (el total, después de la cesión).", fix: "Usa «Es la liquidación del factoring» en ese pago: se quita de los pagos del cliente y queda como liquidación." });
  return out;
}

/** What is still retained (ceded minus received, retained and the discount it was settled with) is the API's `retenido_clp`; this checks a typed settlement against the cession. */
export function checkSettlement(c: Pick<Cesion, "amount_ceded" | "recibido_clp" | "retenido_clp" | "descuento_clp" | "payouts">, received: number, retained: number): { descuento: number; error: string | null } {
  const used = c.payouts.filter((p) => p.kind === "payout").reduce((a, p) => a + p.amount_clp + p.retained_clp, 0);
  const room = c.amount_ceded - used;
  const descuento = room - received - retained;
  if (descuento < 0) return { descuento, error: `Lo recibido más lo retenido pasa del monto cedido por ${(-descuento).toLocaleString("es-CL")} pesos.` };
  return { descuento, error: null };
}
