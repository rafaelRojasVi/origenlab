/**
 * «Qué va a pasar»: the sentence under the form that says, before «Guardar», what the saving will do. NO money arithmetic lives here
 * (the browser's own estimate was deleted on purpose): a figure appears only when the API already gave it (the split of an expected
 * payment, `partes_del_cobro` / the calendar's `reparto`), otherwise the sentence states the rule and the direction with no number.
 * The words come from `shell/palabras.ts`, the same ones the toast after saving uses.
 */
import { moneyText } from "../kit/Monto";
import { estadoF29 } from "../shell/f29";
import { AVISO_IVA_ANTICIPO, CABEZA_SEBASTIAN, CABEZA_TATIANA, PAGO_EMPRESA, PUSO_SEBASTIAN, SOLO_DIA } from "../shell/palabras";
import { fraseConfirma } from "../shell/yo";
import type { GastoRow } from "../../nueva/gastosApi";
import type { PanelSnapshot, PartesDePago } from "../snapshot/types";
import type { EstadoReparto } from "./useReparto";
import { eventosF29, impuestosPagables, lineasDeEntrega, periodoDe, SIN_IVA, ventaDe, type Form } from "./formulario";

const T = `«${CABEZA_TATIANA}»`;
const S_ = `«${CABEZA_SEBASTIAN}»`;
const con = (n: number) => moneyText(n, { base: "con_iva" });

/** The split of THIS payment as the API gives it, when what was typed is exactly the payment it expects (the sale's next payment, or a dated one in the calendar). */
export function partesDelMonto(S: PanelSnapshot, casoId: string, monto: number): PartesDePago | null {
  const v = ventaDe(S, casoId);
  if (!v || !(monto > 0)) return null;
  const p = v.partes_del_cobro;
  if (p && p.cabe && p.base === monto) return p;
  return S.calendario.eventos.find((e) => e.direccion === "entra" && e.caso === v.id && e.monto === monto && e.reparto)?.reparto ?? null;
}

/** Where the saving shows afterwards, by kind: the tab and the list. */
const DONDE: Record<Form["tipo"], string> = {
  cobro: "Lo ves en Movimientos, lista «Cobros», y en la venta.",
  pago_proveedor: "Lo ves en Movimientos, lista «Pagos a proveedor»; si lo pagó Sebastián, también en «Entregas» y «Por confirmar».",
  gasto: "Lo ves en Movimientos, lista «Gastos».",
  entrega: "Lo ves en Movimientos, lista «Entregas» (en «Por confirmar» hasta que se confirme).",
  devolucion: "Lo ves en Movimientos, lista «Devoluciones» (en «Por confirmar» hasta que se confirme).",
  adelanto: "Lo ves en Movimientos, lista «Adelantos» (en «Por confirmar» hasta que se confirme).",
  factoring: "Lo ves en Papeles, «Facturas de venta», y en la venta.",
  impuesto: "Lo ves en la pestaña Impuestos y en el calendario.",
};

/** The lines to show, first the one that matters. Empty while there is nothing to say yet. */
export function queVaAPasar(S: PanelSnapshot, f: Form, filas: GastoRow[] = [], exacto: EstadoReparto = { estado: "nada", datos: null }): string[] {
  const L: string[] = [];
  const monto = f.monto > 0 ? ` de ${moneyText(f.monto)}` : "";
  switch (f.tipo) {
    case "cobro": {
      const v = ventaDe(S, f.ventaId);
      if (!v) { L.push("Se guarda como «Cobro»: elige el cliente y la venta, y si es el cobro de una factura o un anticipo, para ver qué cambia."); break; }
      const como = f.factura ? `«Cobro de la factura ${f.factura}»` : "«Anticipo recibido» (la venta aún no tiene factura)";
      if (f.reemplaza && v?.anticipo && !f.factura) L.push(`Se guarda como ${como}: reemplaza el anticipo anterior de ${con(v.anticipo.clp)}; «Deshacer» lo devuelve.`);
      else L.push(`Se guarda como ${como}${monto ? ` ${monto.trim()}` : ""}.`);
      if (v && (v.ganancia.neto === null || v.por_socio.tatiana.total === null)) L.push("Esa venta todavía no tiene costo: el cobro se anota pero no se reparte hasta que lo tenga.");
      else L.push(`Sube ${T} con su mitad de la ganancia de este cobro. ${S_} solo cambia con plata que él pone o que se le devuelve. El IVA nunca se reparte.`);
      const partes = partesDelMonto(S, f.ventaId, f.monto);
      const d = exacto.estado === "listo" ? exacto.datos : null;
      if (d?.partes) {
        const x = d.partes;
        L.push(`Se reparte así${d.estimado ? " (aproximado, porque la venta aún tiene costos estimados)" : ""}: ${con(x.tatiana)} a Tatiana, ${con(x.sebastian)} a Sebastián (su mitad), ${con(x.capital)} de capital que Sebastián puso y ${con(x.impuestos)} de impuestos (IVA y PPM).`);
        L.push(d.pasa_de_lo_que_falta ? "Ese monto pasa de lo que falta cobrar de la venta." : `Después de este cobro faltan ${con(d.falta_cobrar_despues)} por cobrar de la venta (antes: ${con(d.falta_cobrar_antes)}).`);
      } else if (d?.texto) L.push(d.texto);
      else if (partes) L.push(`Es el cobro que se esperaba (${con(f.monto)}). Se reparte así: ${con(partes.tatiana)} a Tatiana, ${con(partes.sebastian)} a Sebastián (su mitad), ${con(partes.capital)} de capital que Sebastián puso y ${con(partes.impuestos)} de impuestos (IVA y PPM).`);
      else if (v && f.monto > 0) L.push("No es el monto esperado de esta venta: el reparto exacto aparece al guardar, en el aviso.");
      if (exacto.estado === "calculando") L.push("Calculando el reparto exacto de este monto…");
      if (!f.factura) L.push(AVISO_IVA_ANTICIPO);
      break;
    }
    case "adelanto":
      L.push(`Se guarda como «Adelanto de Tatiana»${monto}. Baja ${T} en lo que escribas: es plata que ya sacó de su mitad. No cambia la ganancia de las ventas ni ${S_}. Cuenta desde ya, marcado «por confirmar». ${fraseConfirma(f.yo, "adelanto")}`);
      break;
    case "entrega": {
      L.push(`Se guarda como «Entrega de Sebastián»${monto}. Sube ${S_} en lo que escribas: es plata que la empresa le debe devolver. ${T} no cambia. Cuenta desde ya, marcada «por confirmar». ${fraseConfirma(f.yo, "entrega")}`);
      const n = lineasDeEntrega(f, filas).length;
      if (f.compras.length) L.push(n ? `Se guarda junto con su reparto: la entrega paga ${n === 1 ? "1 compra" : `${n} compras`}, cada una por lo que le falta, y lo que sobre queda «por separar». Si algo falla, no se guarda nada.` : "Las compras elegidas no tienen saldo por pagar: la entrega se guardaría sin repartir.");
      break;
    }
      break;
    case "devolucion":
      L.push(`Se guarda como «Devolución a Sebastián»${monto}. Baja ${S_} en lo que escribas: es plata que se le devuelve de lo que puso. ${T} no cambia. Cuenta desde ya, marcada «por confirmar». ${fraseConfirma(f.yo, "devolucion")}`);
      break;
    case "gasto": {
      const sin = SIN_IVA[f.categoria];
      L.push(`Se guarda como «Gasto»${monto}${sin ? ` (${f.categoria === "sueldos" ? "sueldos" : "honorarios"}, bruto)` : ""}. Sale una vez de la ganancia a repartir: mitad cada socio, y nadie lo reembolsa (por confirmar con los socios). Baja ${T}; ${S_} no cambia, pero su mitad del gasto baja lo que se le debe.`);
      if (sin) L.push("La retención queda anotada en el gasto, tal como sale en el papel: el sistema no la calcula. Si la empresa retiene, esa retención va en el F29 (código 151) y se declara en la DJ 1879 (SII).");
      break;
    }
    case "pago_proveedor": {
      const n = f.pedidos.length;
      const que = n === 1 ? "el pedido o compra elegido" : n > 1 ? `los ${n} pedidos o compras elegidos` : "lo que elijas";
      const cuanto = f.pago !== "aun_no" && f.monto > 0 ? `, ${con(f.monto)}` : "";
      if (f.pago === "empresa") L.push(`Se guarda como «Pago a proveedor» (${que}${cuanto}), pagado desde la cuenta de la empresa. ${PAGO_EMPRESA} Sale de la caja; si el costo era una estimación, pasa a real y la ganancia de esa venta puede cambiar.`);
      else if (f.pago === "socio") {
        const ordenes = f.pedidos.length > 0 && f.pedidos.every((id) => filas.find((r) => r.id === id)?.refs.supplier_order_id);
        if (ordenes) L.push(`Se guarda como «Pago a proveedor» (${que}${cuanto}), con plata de Sebastián (${f.pagadoA === "empresa" ? "nos la transfirió y la empresa pagó" : "pagó directo al proveedor"}). Sube ${S_}. ${PUSO_SEBASTIAN} ${fraseConfirma(f.yo, "entrega")}`);
        else L.push(`Se guarda como «Pago a proveedor» (${que}${cuanto}), con plata de Sebastián. Se registra también su Entrega, en el mismo paso: sube ${S_} por lo que esa compra aún no tenía contado (si ya había una entrega separada para ella, no se suma otra vez). ${PUSO_SEBASTIAN} ${fraseConfirma(f.yo, "entrega")} «Deshacer» quita el pago y la entrega juntos.`);
      } else L.push(`No se paga nada: se anota que ${que} se pagará el día que escribas. ${SOLO_DIA} Ninguna cifra de los socios cambia.`);
      L.push(f.pago === "aun_no" ? "El día queda en Papeles, «Pedidos a proveedor», y en el calendario." : DONDE.pago_proveedor);
      return L;
    }
    case "factoring":
      L.push(`Se guarda como cesión de la factura ${f.factura || "elegida"} a la financiera${f.factora.trim() ? ` ${f.factora.trim()}` : ""} y su depósito${monto ? ` (${moneyText(f.monto)}, sin IVA)` : ""}. Esa parte de la venta cuenta como cobrada: sube ${T}. La diferencia con la factura es el descuento de la financiera, un costo de esa venta que comparten los dos (por confirmar con los socios). Desde ahí el cliente le paga a la financiera, no a nosotros.`);
      break;
    case "impuesto": {
      const x = impuestosPagables(S).find((y) => y.id === f.impEv);
      if (x?.cuota) {
        const c = S.impuestos.convenios.find((k) => k.cuotas.some((q) => q.id === x.cuota!.id));
        L.push(`Se guarda como pago de la cuota ${x.cuota.numero} del convenio ${c?.resolucion ?? ""}: queda marcada como pagada en Impuestos y sale del calendario. No cambia ${T} ni ${S_}.`);
        if (c && c.atrasadas > 0) L.push(`Ese convenio tiene ${c.atrasadas} ${c.atrasadas === 1 ? "cuota atrasada" : "cuotas atrasadas"}: con 3 impagas Tesorería lo da por caducado.`);
      } else {
        L.push(`Se guarda como pago del F29${x ? ` (${x.texto.toLowerCase()})` : ""}${monto}: queda anotado el día y el monto pagado en Impuestos y sale del calendario. No cambia ${T} ni ${S_}: el IVA y el PPM no se reparten.`);
        const e = x && eventosF29(S).find((y) => y.id === x.id);
        const per = e ? periodoDe(e) : null;
        if (per) L.push(estadoF29(S, per).presentado ? `El F29 de ese mes ya figura presentado en Impuestos: este pago solo anota que se pagó.` : `El F29 de ese mes todavía no figura presentado en Impuestos.`);
      }
      break;
    }
  }
  L.push(DONDE[f.tipo]);
  return L;
}
