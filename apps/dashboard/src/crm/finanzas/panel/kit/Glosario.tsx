/**
 * Usage: `<Termino id="ppm" />` (shows the term) or `<Termino id="factoring">financiamiento de factura (factoring)</Termino>`.
 * The term is a button with a dotted underline: tap, Enter or Space opens its plain-Spanish explanation right below it (no hover needed);
 * Escape, a second tap or a tap elsewhere closes it. Put it where the term first appears on a tab.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export const GLOSARIO = {
  neto: { nombre: "neto", texto: "El monto sin IVA." },
  con_iva: { nombre: "con IVA", texto: "El monto con el IVA (19 %) incluido: lo que de verdad paga el cliente o cobra el proveedor." },
  iva: { nombre: "IVA", texto: "Impuesto de 19 % que va sumado a cada venta y compra. Lo que cobramos se entrega al SII, menos el IVA de nuestras compras." },
  debito: { nombre: "débito", texto: "El IVA de lo que vendimos: es lo que se le debe al SII." },
  credito: { nombre: "crédito", texto: "El IVA de lo que compramos: se descuenta del débito. Si sobra, queda a favor para el mes siguiente." },
  remanente: { nombre: "remanente", texto: "IVA a favor que sobró de un mes y se descuenta en la declaración del mes siguiente." },
  ppm: { nombre: "PPM", texto: "Pago provisorio mensual: un pago a cuenta del impuesto a la renta de abril. Es un porcentaje pequeño de la venta neta y se paga cada mes junto con el IVA." },
  anticipo: { nombre: "anticipo", texto: "Plata que el cliente paga por una venta antes de que exista la factura. No es un adelanto: el adelanto lo saca un socio." },
  adelanto: { nombre: "adelanto", texto: "Plata que un socio saca por cuenta de su mitad de la ganancia (hoy, los retiros de Tatiana). No es un anticipo: el anticipo lo paga un cliente." },
  f29: { nombre: "F29", texto: "La declaración mensual de IVA y PPM que se presenta al SII." },
  giro: { nombre: "giro", texto: "Un cobro que emite el SII por un impuesto que no se pagó a tiempo. Se paga en Tesorería, con recargos." },
  convenio: { nombre: "convenio", texto: "Un plan de pagos en cuotas acordado con Tesorería para una deuda de impuestos. Si se dejan 3 cuotas sin pagar, el convenio se pierde." },
  din: { nombre: "DIN", texto: "Declaración de ingreso: el papel de la aduana de una importación, con los derechos y el IVA de importación pagados." },
  utm: { nombre: "UTM", texto: "Unidad Tributaria Mensual: una medida en pesos que fija el SII cada mes; con ella se expresan multas y topes." },
  cesion: { nombre: "cesión", texto: "Ceder una factura es venderla a una financiera: ella paga hoy (menos un descuento) y después le cobra al cliente." },
  factoring: { nombre: "financiamiento de factura (factoring)", texto: "Una financiera nos adelanta la plata de una factura, menos un descuento, y después le cobra al cliente. Hasta que el cliente le pague a ella, la venta sigue abierta." },
  financiera: { nombre: "financiera", texto: "La empresa que adelanta la plata de una factura cedida (factoring). El cliente le paga a ella, no a nosotros." },
  retencion: { nombre: "retención", texto: "Parte del monto cedido que la financiera guarda y libera después, cuando el cliente paga." },
  traspaso: { nombre: "traspaso", texto: "Plata que pasa entre un socio y la empresa: una entrega de Sebastián, una devolución a Sebastián o un adelanto de Tatiana." },
  conciliar: { nombre: "conciliar", texto: "Comparar el saldo del banco con lo anotado aquí y buscar la diferencia." },
  aprox: { nombre: "≈", texto: "Aproximado: algún dato todavía es una estimación y la cifra puede cambiar cuando llegue el dato real." },
  por_confirmar: { nombre: "por confirmar", texto: "Lo anotó una persona y todavía no lo confirma la otra. Cuenta en las cifras, pero puede cambiar." },
  fecha_supuesta: { nombre: "fecha supuesta", texto: "Un día que alguien asume para ubicar el pago en el calendario. No es un pago hecho." },
  oc: { nombre: "OC", texto: "Orden de compra: el documento con que el cliente nos encarga el equipo." },
  no_incluir: { nombre: "No incluir", texto: "Una marca en el Registro de Compras del SII para que una compra personal no cuente como crédito de IVA de la empresa." },
} as const;

export type TerminoId = keyof typeof GLOSARIO;

export function Termino({ id, children }: { id: TerminoId; children?: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const uid = useId();
  const caja = useRef<HTMLSpanElement>(null);
  const t = GLOSARIO[id];
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => { if (!caja.current?.contains(e.target as Node)) setAbierto(false); };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [abierto]);
  return (
    <span ref={caja} onKeyDown={(e) => { if (e.key === "Escape" && abierto) { e.stopPropagation(); setAbierto(false); } }}>
      <button type="button" aria-expanded={abierto} aria-controls={abierto ? uid : undefined} onClick={() => setAbierto((v) => !v)}
        className="max-sm:!min-h-0 cursor-help rounded-sm underline decoration-dotted decoration-ink-faint underline-offset-2 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
        {children ?? t.nombre}
      </button>
      {abierto ? <span role="note" id={uid} className="my-1 block max-w-prose whitespace-normal rounded-md border border-line bg-canvas-sunken px-2.5 py-1.5 text-left text-xs font-normal leading-snug text-ink"><b className="font-semibold">{t.nombre}:</b> {t.texto}</span> : null}
    </span>
  );
}
