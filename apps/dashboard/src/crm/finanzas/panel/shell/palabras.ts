/** The words the sentence BEFORE saving («Qué va a pasar») and the toast AFTER saving share: change them here, never in one place only. */
export const CIFRA_TATIANA = "le queda hoy";
export const CIFRA_SEBASTIAN = "lo que puso menos lo que le volvió";
/** The two headlines as the toast names them: «A Tatiana le queda hoy …» · «A Sebastián (lo que puso menos lo que le volvió) …». */
export const CABEZA_TATIANA = `A Tatiana ${CIFRA_TATIANA}`;
export const CABEZA_SEBASTIAN = `A Sebastián (${CIFRA_SEBASTIAN})`;

/** The IVA timing of invoicing an advance, as `reglas-chile.md` §2 words it (secondary source: Oficio SII 13/2010). One line, shown wherever an advance may be invoiced. */
export const AVISO_IVA_ANTICIPO = "Un anticipo no obliga a facturar si la entrega es posterior; si se factura, su IVA es débito de ese mes (Oficio SII 13/2010), antes de que llegue el crédito de la importación.";
/** Where «No incluir» is decided: before the month's F29 is filed (SII FAQ 26 of the Registro de Compras; changing it afterwards is not verified). */
export const AVISO_NO_INCLUIR = "«No incluir» debe quedar marcado antes de presentar el F29 de ese mes (preguntas frecuentes del Registro de Compras, SII). Después de presentarlo, no está verificado qué pasa.";

/** «Pago a proveedor»: Sebastián paid with his own money (said the same before and after saving). */
export const PUSO_SEBASTIAN = "Queda como Entrega de Sebastián (lo que puso), por confirmar; solo con el comprobante queda «probado».";
/** «Pago a proveedor»: the company paid from its account. */
export const PAGO_EMPRESA = "Pagó la empresa desde su cuenta: no cambia lo que puso Sebastián.";
/** «Pago a proveedor» that only records the day. */
export const SOLO_DIA = "Es solo para el calendario: no cuenta como pagado.";
