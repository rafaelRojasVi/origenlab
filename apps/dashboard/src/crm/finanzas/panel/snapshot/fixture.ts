/**
 * A FICTIONAL snapshot for tests and for tab builders: two partners, four invented sales, a few
 * movements, invoices, tax rows and calendar events. Nothing here comes from the real books (the repo
 * is public): never paste a real row into this file. Dates are December 2026; ids are placeholders.
 */
import type { CostoConcepto, PanelSnapshot, Venta, VentaEstado } from "./types";

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const fuente = "Fixture de prueba";

function venta(n: number, p: { cliente: string; neto: number; costo: number | null; cobrado: number; estado: VentaEstado; grupo?: Venta["grupo"]; cedida?: boolean }): Venta {
  const iva = Math.round(p.neto * 0.19);
  const total = p.neto + iva;
  const ppm = Math.round(p.neto * 0.00125);
  const ganancia = p.costo === null ? 0 : p.neto - p.costo - ppm;
  const pct = Math.round((p.cobrado / total) * 1000) / 10; // percent 0..100, as the real data
  const ganado = Math.round((ganancia * pct) / 200);
  const parte = { ganado, con_el_saldo: Math.round(ganancia / 2) - ganado, total: Math.round(ganancia / 2), estimado: p.costo === null };
  const linea = (concepto: CostoConcepto, neto: number) => ({ concepto, proveedor: "Proveedor Demo", neto, iva: Math.round(neto * 0.19), con_iva: Math.round(neto * 1.19), pagado_el: "2026-12-10", estimado: false, fuente });
  return {
    id: `V${n}`,
    caso_id: ID(n),
    cliente: p.cliente,
    cotizacion: `CN0987${n}`,
    ganada_el: "2026-12-02",
    grupo: p.grupo ?? "abierta",
    condiciones_pago: "factura_30",
    venta: { neto: p.neto, iva, total_con_iva: total, fuente },
    costo: {
      neto: p.costo ?? 0,
      lineas: p.costo === null ? [] : [linea("pedido", p.costo)],
      importacion_estimada_neto: 0,
      ppm_neto: ppm,
      ppm_tasa: 0.00125,
      neto_con_importacion: p.costo ?? 0,
    },
    ganancia: { neto: ganancia, estimado: p.costo === null, formula: "venta neto − costo neto − PPM", fuente },
    mitad_cada_uno: { sebastian: Math.round(ganancia / 2), tatiana: Math.round(ganancia / 2) },
    por_socio: { tatiana: parte, sebastian: { ...parte } },
    pct_cobrado: pct,
    // what the API computes for the bar of «Cobros» (the whole balance, or the whole sale once it is collected); a fictional split that adds up
    partes_del_cobro: (() => {
      const debe = total - p.cobrado, base = debe > 0 ? debe : total, tatiana = debe > 0 ? parte.con_el_saldo : parte.total, impuestos = Math.round((iva + ppm) * (base / total));
      return { base, tatiana, sebastian: tatiana, impuestos, capital: base - 2 * tatiana - impuestos, cabe: p.costo !== null, completa: debe <= 0, proximo: false };
    })(),
    cobrado_en_dic_con_iva: p.cobrado,
    cobrado_antes_del_1_dic_con_iva: 0,
    cobrado_total_con_iva: p.cobrado,
    por_cobrar_con_iva: total - p.cobrado,
    descuento_factoring: 0,
    facturas: [{ id: `inv-${n}`, version: 1, documents: [], folio: 100 + n, tipo: 33, fecha: "2026-12-05", neto: p.neto, total_con_iva: total, pagado: p.cobrado, saldo: total - p.cobrado, cedida: p.cedida ?? false }],
    pagos: p.cobrado > 0 ? [{ fecha: "2026-12-12", monto_con_iva: p.cobrado, tipo: "factura", factura: 100 + n, fuente }] : [],
    falta: p.costo === null ? [{ tipo: "costo", texto: "Falta el costo de la compra", fuente }] : [],
    caso_version: 1,
    anticipo: null,
    repartida_el: null,
    monto_oc: null,
    estado: p.estado,
    estado_texto: p.estado === "cobrada" ? "Cobrada completa" : p.estado === "falta_costo" ? "Falta el costo" : "Saldo abierto",
  };
}

const ventas = [
  venta(1, { cliente: "Cliente Ficticio", neto: 1000000, costo: 600000, cobrado: 1190000, estado: "cobrada", grupo: "cobrada_en_diciembre" }),
  venta(2, { cliente: "Laboratorio Ficticio", neto: 2000000, costo: 1200000, cobrado: 1190000, estado: "saldo_abierto" }),
  venta(3, { cliente: "Universidad Ejemplo", neto: 500000, costo: null, cobrado: 0, estado: "falta_costo" }),
  venta(4, { cliente: "Cliente Demo S.A.", neto: 3200000, costo: 2000000, cobrado: 0, estado: "saldo_abierto", cedida: true }),
];

/** The partner headlines are computed from the sales and the transfers below, as the real snapshot keeps them (queda = cobrado − adelanto; le debemos = puso + su mitad cobrada − devuelto). */
const GASTO_CADA_UNO = 56000;
const mitad = (campo: "ganado" | "con_el_saldo") => ventas.reduce((a, v) => a + (v.por_socio.tatiana[campo] ?? 0), 0);
const ANTES = mitad("ganado");
const COBRADA = ANTES - GASTO_CADA_UNO;
const POR_COBRAR = mitad("con_el_saldo");
const PUSO = 1800000;
const DEVUELTO = 1120000;
const ADELANTO = 240000;
const LE_DEBEMOS = PUSO + COBRADA - DEVUELTO;
const cobrada = { clp: COBRADA, estimado: false, fuente, neto: true as const, antes_de_gastos: ANTES, gastos_restados: GASTO_CADA_UNO };
const gastoSuMitad = { clp: GASTO_CADA_UNO, estimado: false, fuente, neto: true as const, por_confirmar_con_los_socios: true };

/** A file as the API sends it, with the row it hangs on (the viewer asks for the link with THIS pair). */
const DOC = (id: string, kind: string, subject: { kind: string; id: string } = { kind: "fixture_row", id: `fx-${id}` }) => ({ id, kind, filename: `${id}.pdf`, content_type: "application/pdf", subject_kind: subject.kind, subject_id: subject.id });

export const fixtureSnapshot: PanelSnapshot = {
  meta: {
    fecha_datos: "2026-12-25", inicio_cuentas: "2026-12-01", moneda: "CLP",
    fuentes: [
      { clave: "sii", nombre: "SII (facturas, compras y giros)", estado: "leido", leido_el: "2026-12-24T12:30:00+00:00", por: null },
      { clave: "banco", nombre: "Saldo del banco", estado: "a_mano", leido_el: "2026-12-20", por: "Operadora Uno" },
      { clave: "dhl", nombre: "DHL (flete)", estado: "sin_conectar", leido_el: null, por: null },
    ],
  },
  reparto: {
    regla: "De cada cobro desde el 1-dic: el IVA y el PPM van al SII, cada socio recibe su mitad y el resto es capital que vuelve.",
    meses: [{
      mes: "2026-12", entro: 1_190_000, iva: 190_000, ppm: 1_250, capital: 300_000, ganancia_repartida: 698_750, gastos_empresa: 96_000, gastos_cada_uno: 48_000,
      tatiana: 301_375, sebastian: 301_375, estimado: false,
      ventas: [{ caso_id: ID(1), cliente: "Cliente Ficticio", cobrado: 1_190_000, iva: 190_000, ppm: 1_250, tatiana: 349_375, sebastian: 349_375, capital: 300_000, estimado: false, sin_ficha: false }],
      sin_ficha: [{ caso_id: ID(3), cliente: "Universidad Ejemplo", cobrado: 119_000, iva: 0, ppm: 0, tatiana: 0, sebastian: 0, capital: 0, estimado: false, sin_ficha: true }],
    }],
    por_venta: [
      { caso_id: ID(1), cliente: "Cliente Ficticio", cobrado: 1_190_000, iva: 190_000, ppm: 1_250, tatiana: 349_375, sebastian: 349_375, capital: 300_000, estimado: false, sin_ficha: false },
      { caso_id: ID(3), cliente: "Universidad Ejemplo", cobrado: 119_000, iva: 0, ppm: 0, tatiana: 0, sebastian: 0, capital: 0, estimado: false, sin_ficha: true },
    ],
  },
  socios: {
    desde: "2026-12-01",
    regla: "Mitad y mitad de la ganancia; el IVA no se reparte.",
    tatiana: {
      falta: null,
      mitad_cobrada: cobrada,
      mitad_por_cobrar: { clp: POR_COBRAR, estimado: true, fuente },
      adelanto_tomado: { clp: ADELANTO, estimado: false, fuente, confirmado: 0, por_confirmar: ADELANTO, n: 1, n_sin_comprobante: 0 },
      queda_hoy: { clp: COBRADA - ADELANTO, estimado: false, fuente },
      queda_con_el_saldo: { clp: COBRADA + POR_COBRAR - ADELANTO, estimado: true, fuente },
      gastos_empresa_que_pago: { clp: 0, estimado: false, fuente },
      gastos_empresa_su_mitad: gastoSuMitad,
    },
    sebastian: {
      falta: null,
      mitad_cobrada: { ...cobrada },
      mitad_por_cobrar: { clp: POR_COBRAR, estimado: true, fuente },
      capital_puesto: { clp: PUSO, estimado: false, fuente, confirmado: PUSO, por_confirmar: 0, n: 1, n_sin_comprobante: 0 },
      devuelto: { clp: DEVUELTO, estimado: false, fuente, confirmado: DEVUELTO, por_confirmar: 0, n: 1, n_sin_comprobante: 1 },
      le_debemos_hoy: { clp: LE_DEBEMOS, estimado: false, fuente },
      le_debemos_con_el_saldo: { clp: LE_DEBEMOS + POR_COBRAR, estimado: true, fuente },
      capital_por_poner: { clp: 560000, estimado: true, fuente, neto: true },
      puso_menos_le_volvio: { clp: PUSO - DEVUELTO, estimado: false, fuente },
      gastos_empresa_su_mitad: { ...gastoSuMitad },
    },
    gastos_empresa: {
      total: 2 * GASTO_CADA_UNO,
      cada_uno: GASTO_CADA_UNO,
      por_confirmar_con_los_socios: true,
      items: [{ fecha: "2026-12-08", monto: 2 * GASTO_CADA_UNO, texto: "Gasto de oficina ficticio", pagado_desde: "caja de la empresa", estimado: false, id: "g1", documents: [] }],
    },
  },
  ventas,
  financiamientos: {
    items: [
      {
        cesion_id: "ces-1",
        cesion_version: 1,
        documents: [],
        factura: 104,
        cliente: "Cliente Demo S.A.",
        caso_id: ID(4),
        venta: "V4",
        factura_neto: 3200000,
        factura_total_con_iva: 3808000,
        cedida_el: "2026-12-15",
        factora: "Factora Ficticia",
        factora_rut: null,
        monto_cedido_con_iva: 3808000,
        depositado: 3600000,
        depositado_el: "2026-12-16",
        descuento_perdido: 208000,
        descuento_pct: 0.0577,
        vence_cliente_a_factora: "2027-01-14",
        vence_aviso: null,
        cliente_pago_a_la_factora: null,
        cliente_pago_falta: "Nadie registra todavía que el cliente pagó a la factora",
        enviado_al_socio: null,
        enviado_falta: "Falta decir a qué socio se envió el depósito",
        estado_sii: "Cedida",
        fuente,
        venta_anterior: false,
        factura_id: "inv-4",
        estado: "con_retencion",
        retenido: 300000,
        falta_liquidacion: false,
        alertas: [],
        liquidaciones: [{ id: "liq-1", tipo: "liquidacion", fecha: "2026-12-16", monto: 3600000, retenido: 300000, documento: null }],
      },
    ],
    totales: { cedido: 3808000, depositado: 3600000, descuento_perdido: 208000, sin_liquidar: { n: 0, total_con_iva: 0 }, retenido: 300000 },
  },
  movimientos: {
    socios: [
      { id: "m1", fecha: "2026-12-03", tipo: "entrega", tipo_texto: "Entrega", socio: "sebastian", monto: 1800000, confirmado: true, estado: "confirmada", confirmado_el: "2026-12-04", comprobante: true, cuenta_en_las_cifras: true, antes_del_inicio: false, pagado_a: "proveedor", asignado: 1800000, por_asignar: 0, asignaciones: [{ id: "al-1", monto: 1800000, nota: null, destino: { tipo: "supplier_order", id: "so-1", etiqueta: "Proveedor Demo — pedido 7-26" } }], notas: null, quitada_por: null, fuente, documents: [DOC("d1", "comprobante")], version: 2, registrada_por: { id: "op-s", name: "Socio Dos" }, editada_por_id: null },
      { id: "m2", fecha: "2026-12-18", tipo: "te_volvio", tipo_texto: "Devolución", socio: "sebastian", monto: 1120000, confirmado: true, estado: "confirmada", confirmado_el: "2026-12-19", comprobante: false, cuenta_en_las_cifras: true, antes_del_inicio: false, pagado_a: "empresa", asignado: 0, por_asignar: 0, notas: null, quitada_por: null, fuente, documents: [], version: 2, registrada_por: { id: "op-t", name: "Socia Uno" }, editada_por_id: null },
      { id: "m3", fecha: "2026-12-20", tipo: "retiro", tipo_texto: "Adelanto", socio: "tatiana", monto: 240000, confirmado: false, estado: "por_confirmar", confirmado_el: null, comprobante: true, cuenta_en_las_cifras: true, antes_del_inicio: false, pagado_a: "empresa", asignado: 0, por_asignar: 0, notas: "Nota de prueba", quitada_por: null, fuente, documents: [DOC("d2", "comprobante")], version: 1, registrada_por: { id: "op-t", name: "Socia Uno" }, editada_por_id: null },
    ],
    caja: [
      { fecha: "2026-12-12", tipo: "invoice_payment", tipo_texto: "Cobro", texto: "Cobro de Laboratorio Ficticio", entra: 1190000, sale: 0, saldo_corrido: 1190000, fecha_estimada: false, fuente, documents: [], sujeto: { tipo: "invoice", id: "inv-2" } },
      { fecha: "2026-12-18", tipo: "transfer_out", tipo_texto: "Devolución", texto: "Devolución a Sebastián", entra: 0, sale: 1000000, saldo_corrido: 190000, fecha_estimada: false, fuente, documents: [], sujeto: null },
    ],
    resumen: { n_traspasos: 3, n_confirmados: 2, n_por_confirmar: 1, n_sin_comprobante: 1, saldo_caja_en_la_base: 190000, saldo_banco_real: null },
  },
  facturas: {
    ventas: [
      { folio: 101, tipo: 33, tipo_texto: "Factura", fecha: "2026-12-05", cliente: "Cliente Ficticio", caso: "V1", neto: 1000000, iva: 190000, total_con_iva: 1190000, pagado: 1190000, saldo: 0, cedida: false, cesion_id: null, pagos: [{ id: "pay-1", fecha: "2026-12-12", monto: 1190000, posible_liquidacion: false }], refiere_a: null, fuente, id: "inv-1", version: 1, documents: [DOC("d3", "factura", { kind: "invoice", id: "inv-1" })] },
      { folio: 104, tipo: 33, tipo_texto: "Factura", fecha: "2026-12-14", cliente: "Cliente Demo S.A.", caso: "V4", neto: 3200000, iva: 608000, total_con_iva: 3808000, pagado: 0, saldo: 3808000, cedida: true, cesion_id: "ces-1", pagos: [], refiere_a: null, fuente, id: "inv-4", version: 1, documents: [] },
    ],
    ocs: [
      { id: "oc1", tipo: "cliente", caso: "V1", cliente: "Cliente Ficticio", numero: "OC-9001", archivo: "OC 9001.pdf", content_type: "application/pdf", fecha: "2026-12-03", fuente },
      { id: "oc2", tipo: "proveedor", caso: "V1", cliente: "Cliente Ficticio", numero: "P-77", archivo: "Pedido 77.pdf", content_type: "application/pdf", fecha: "2026-12-04", fuente },
    ],
    pedidos: [{ id: "so-1", proveedor: "Proveedor Demo — pedido 7-26", caso: "V1", cliente: "Cliente Ficticio", fecha: "2026-12-02", moneda: "USD", monto_original: "3000.00", pagado_el: null, documents: [DOC("d7", "aduana")], fuente }],
    por_emitir: [{ caso: "V3", cliente: "Universidad Ejemplo", cotizacion: "CN09873", falta_facturar_con_iva: 595000, ya_facturado_con_iva: 0, venta_con_iva: 595000, fuente }],
    compras: [{ id: "pd-1", documents: [], tipo: 33, proveedor: "Proveedor Demo", folio: 5001, fecha: "2026-12-06", neto: 600000, iva_recuperable: 114000, total_con_iva: 714000, clasificacion: "mercaderia", pagado_por: "sebastian", periodo_sii: "2026-12", caso: "V1", fuente }],
  },
  impuestos: {
    periodos_f29: [{ periodo: "2026-11", version: 1, debito: 190000, credito: 114000, remanente_anterior: 0, ppm_tasa: 0.00125, ppm: 1250, total_f29: 77250, pagado_el: "2026-12-12", pagado: 77250, fuente }],
    giros: [{ id: "gi-1", documents: [], en_convenio_anotado: false, folio: 9001, periodo: "2026-09", emitido: "2026-10-05", vence: "2026-10-31", saldo_sii: 500000, estado: "Vencido", convenio: null, vencido: true, total_con_recargos_tgr: 540000, fuente }],
    convenios: [],
    deuda_tgr: null,
    giro_sin_convenio: { folio: 9001, saldo_sii: 500000, total_tgr: 540000, vencido_desde: "2026-10-31", fuente },
    proximo_f29: { periodo: "2026-12", vence: "2027-01-12", debito: 760000, credito: 342000, remanente_anterior: 0, ppm: 5000, a_pagar: 423000, estimado: true, fuente },
    siguiente_f29: null,
    renta_at2027: null,
    regimen: "Régimen de prueba",
  },
  pedidos: {
    items: [
      { id: "so-1", version: 2, proveedor: "Proveedor Demo — pedido 7-26", referencia: "Pedido ficticio 7", cotizacion_id: null, caso_id: ID(1), cliente: "Cliente Ficticio", moneda: "USD", monto_original: 3000, monto_clp: 3000000,
        dolar: { tasa: 1000, estimado: true }, pagado_clp: 0, debe_clp: 3000000, pedido_el: "2026-12-02", pagado_el: null, pagado_el_dicho: null, pagado_por: null, estimado: false, esperado_el: "2027-01-20", recibido_el: null, fecha_supuesta: null,
        envio: { proveedor: "Proveedor Demo — pedido 7-26", estimacion_neto: 640000, tu_parte_neto: 640000, origen: "la más alta de las cotizaciones del envío", ventas: 1 },
        ventas: [{ caso_id: ID(1), cliente: "Cliente Ficticio", vendido_con_iva: 1190000, cobrado_con_iva: 1190000, por_cobrar_con_iva: 0 }], sin_venta: false, ya_transfirio_clp: 0, documents: [DOC("d7", "aduana")], pagos: [] },
      { id: "so-2", version: 1, proveedor: "Otro Proveedor Demo", referencia: null, cotizacion_id: null, caso_id: ID(2), cliente: "Laboratorio Ficticio", moneda: "CLP", monto_original: 500000, monto_clp: 500000,
        dolar: null, pagado_clp: 500000, debe_clp: 0, pedido_el: "2026-12-04", pagado_el: "2026-12-10", pagado_el_dicho: "2026-12-10", pagado_por: "tatiana", estimado: false, esperado_el: null, recibido_el: "2026-12-12", fecha_supuesta: null, envio: null,
        ventas: [{ caso_id: ID(2), cliente: "Laboratorio Ficticio", vendido_con_iva: 2380000, cobrado_con_iva: 1190000, por_cobrar_con_iva: 1190000 }], sin_venta: false, ya_transfirio_clp: 0, documents: [],
        pagos: [{ grupo: "g-1", fecha: "2026-12-10", monto: 500000, pagado_por: "tatiana", documento: null }] },
    ],
    por_pagar: {
      transferir: [{ id: "so-1", supplier: "Proveedor Demo — pedido 7-26", ordered_on: "2026-12-02", supplier_key: "proveedor demo", payee: { id: "py-1", details: "Cuenta ficticia 000-1", version: 1 }, amount_clp: 3000000, overdue_days: 23, source: "pedido_pdf", sin_venta: false, held_clp: 0,
        parts: [{ order_id: "so-1", version: 2, label: "Cliente Ficticio", case_id: ID(1), quote_id: null, amount_clp: 3000000, total_clp: 3000000, paid_clp: 0, currency: "USD", amount_original: 3000, ordered_on: "2026-12-02", supplier_name: "Proveedor Demo — pedido 7-26", expected_arrival_on: "2027-01-20", received_on: null, notes: null }] }],
      total: 3000000,
      nosotros: { id: "py-2", details: "Nuestra cuenta ficticia 000-2", version: 1 },
    },
  },
  salidas: { period: null, rows: [], reviews: [], totals: { total: 0, count: 0, dinero_salido: { total: 0, count: 0 }, notas_credito: { total: 0, count: 0 }, paid_by: { sebastian: { total: 0, count: 0 }, tatiana: { total: 0, count: 0 }, sin_dato: { total: 0, count: 0 } }, estado: { pagado: { total: 0, count: 0 }, sin_fecha_de_pago: { total: 0, count: 0 }, por_pagar: { total: 0, count: 0 }, estimado: { total: 0, count: 0 }, aduana: { total: 0, count: 0 } } } },
  calendario: {
    hoy: "2026-12-25",
    hasta: "2027-03-25",
    eventos: [
      { id: "e1", fecha: "2026-12-30", direccion: "entra", tipo: "saldo_cliente", monto: 1190000, texto: "Saldo de Laboratorio Ficticio", estimado: false, caso: "V2", fuente, falta: null, reparto: { tatiana: 150000, sebastian: 150000, capital: 700000, impuestos: 190000 } },
      { id: "e2", fecha: "2027-01-12", direccion: "sale", tipo: "f29", monto: 423000, texto: "F29 de diciembre", estimado: true, caso: null, fuente, falta: null, paga: "empresa" },
      { id: "e3", fecha: "2027-01-14", direccion: "entra", tipo: "factoring_vence", monto: 3808000, texto: "Vence la factura financiada", estimado: false, caso: "V4", fuente, falta: null },
    ],
    atrasados: [{ id: "a1", fecha: "2026-12-20", direccion: "entra", tipo: "saldo_cliente", monto: 595000, texto: "Cobro atrasado", estimado: false, caso: "V3", fuente, falta: "Falta emitir la factura" }],
    sin_fecha: [],
    caja_empresa: { inicial: 190000, al: "2026-12-25", origen: "movimientos", banco: null },
    primer_deficit: null,
    punto_mas_bajo: { fecha: "2027-01-12", monto: 120000 },
    aporte_sebastian: { total: 0, total_con_fecha: 0, items: [] },
    totales: { entra_con_fecha: 4998000, sale_con_fecha: 423000, sale_empresa_con_fecha: 423000, sale_sebastian_con_fecha: 0 },
  },
  pendientes: [{ id: "p1", tipo: "costo", texto: "Falta el costo de la venta V3", caso: "V3", fuente, bloquea_cifras: true }],
};
