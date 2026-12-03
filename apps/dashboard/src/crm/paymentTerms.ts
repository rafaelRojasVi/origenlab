/** «Condición de pago» of a case, as `crm.opportunity.payment_terms` spells it (`opportunity_payment_terms_check`). */
export const PAYMENT_TERMS = ["factura_30", "anticipo_50_factura_30", "anticipo_50_entrega"] as const;
export type PaymentTerms = (typeof PAYMENT_TERMS)[number];

/** Null (nobody chose) reads as the first one: it is the default rule of the finance calendar. */
export const DEFAULT_PAYMENT_TERMS: PaymentTerms = "factura_30";

export const PAYMENT_TERMS_LABEL: Record<PaymentTerms, string> = {
  factura_30: "100 % a 30 días de la factura",
  anticipo_50_factura_30: "50 % anticipo + 50 % a 30 días de la factura",
  anticipo_50_entrega: "50 % anticipo + 50 % contra entrega",
};
