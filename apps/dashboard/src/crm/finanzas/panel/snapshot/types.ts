/**
 * The ONE snapshot that feeds every tab of «Finanzas (nuevo)», as `GET /v2/workspace/finance/panel` answers it
 * (Spanish field names). Amounts are whole CLP, signed; `null` means
 * unknown and the nearby `falta` / `*_falta` / `nota` field says what is missing. Fields the prototype
 * only used as audit aids (`referencia_*`, `verificacion*`, `*_nota` diagnostics) are not typed.
 */
import type { HoyTransfer, Payee } from "../../financeApi";
import type { DocSubject } from "../../nueva/docsApi";
import type { GastosData } from "../../nueva/gastosApi";
export type Clp = number;
/** A calendar day, "2026-12-25". */
export type Iso = string;
export type Socio = "tatiana" | "sebastian";

/** A file on a row, as the snapshot lists it: the viewer asks the API for it by the row (`subject`) and this id, never by a path. */
/** A file of a row; `subject_*` is the row it hangs on (null for a case document, which has its own link). */
export interface Doc { id: string; kind: string | null; filename: string | null; content_type: string | null; subject_kind?: string | null; subject_id?: string | null }

/** The finance row a file hangs on (`attach-finance-document`'s `subject_kind` + `subject_id`). */
export interface Sujeto { tipo: DocSubject; id: string }

/** What the headline of a partner leaves out: the sales with no cost line yet. */
export interface FaltaSocio {
  texto: string;
  venta_neto: Clp;
  cobrado_con_iva: Clp;
  ventas: Array<{ caso_id: string; cliente: string; venta_neto: Clp; cobrado_con_iva: Clp }>;
}

/** A money figure with its provenance. `estimado` → shown with «≈»; `fuente` is plain Spanish a partner can read. */
export interface Dinero {
  clp: Clp;
  estimado: boolean;
  fuente: string;
  nota?: string;
}

/** A figure made of confirmed + still-unconfirmed transfers. */
export interface DineroConfirmable extends Dinero {
  confirmado: Clp;
  por_confirmar: Clp;
  n: number;
  n_sin_comprobante: number;
}

/** How fresh one source of the numbers is: the SII is read by a robot, the bank balance is typed by a person, DHL has no source. */
export interface Fuente {
  clave: "sii" | "sii_ventas" | "sii_compras" | "sii_giros" | "tesoreria" | "banco" | "dhl";
  nombre: string;
  estado: "leido" | "sin_lectura" | "a_mano" | "sin_dato" | "sin_conectar";
  /** When it was read (a day or a moment), `null` when never. */
  leido_el: string | null;
  /** Who typed it (the bank balance). */
  por: string | null;
}

export interface Meta {
  /** Today (the day the page was built): what «hoy», lateness and the calendar use. NOT the age of the data. */
  fecha_datos: Iso;
  /** The age of the data: the OLDEST day among the reads the page rests on (each one is in `fuentes`). Absent on an older API. */
  datos_al?: Iso | null;
  inicio_cuentas: Iso;
  moneda: string;
  fuentes?: Fuente[];
}

/** One sale's share of what was collected in a month (or in all): where each peso went. */
export interface RepartoFila {
  caso_id: string;
  cliente: string;
  /** Collected, con IVA. */
  cobrado: Clp;
  iva: Clp;
  ppm: Clp;
  tatiana: Clp;
  sebastian: Clp;
  /** What is left: the cost that goes back to whoever paid it (and the odd peso). */
  capital: Clp;
  estimado: boolean;
  /** The sale has no cost yet: nothing is split. */
  sin_ficha: boolean;
}
export interface RepartoMes {
  mes: string;
  entro: Clp;
  iva: Clp;
  ppm: Clp;
  capital: Clp;
  ganancia_repartida: Clp;
  gastos_empresa: Clp;
  gastos_cada_uno: Clp;
  tatiana: Clp;
  sebastian: Clp;
  estimado: boolean;
  ventas: RepartoFila[];
  sin_ficha: RepartoFila[];
  /** Why «IVA de lo cobrado» differs from the F29's débito of that month. Absent when they agree or the month has no F29 figure. */
  puente_iva?: PuenteIva;
}
export interface Reparto { regla: string; meses: RepartoMes[]; por_venta: RepartoFila[] }

export interface TitularTatiana {
  sentido: "a_favor" | "adelanto_mayor";
  diferencia: Clp;
  estimado: boolean;
  puede_cambiar_de_signo: boolean;
  peso_de_las_estimaciones: Clp;
  frase: string;
  /** One short reason for the «≈»; the rest is in `detalle` and `por_que_aproximado`. */
  motivo_corto?: string | null;
  detalle?: string[];
  cuando_se_cobre: { clp: Clp; estimado: true; frase: string };
  por_que_aproximado: string[];
  fuente: string;
}

export interface SociosBloque {
  desde: Iso;
  regla: string;
  tatiana: {
    falta: FaltaSocio | null;
    mitad_cobrada: Dinero & { neto: true; antes_de_gastos: Clp; gastos_restados: Clp };
    mitad_por_cobrar: Dinero;
    adelanto_tomado: DineroConfirmable;
    queda_hoy: Dinero;
    queda_con_el_saldo: Dinero;
    /** The headline as sentences (an advance is not a debt). Absent on an older API. */
    titular?: TitularTatiana;
    gastos_empresa_que_pago: Dinero;
    gastos_empresa_su_mitad: Dinero & { neto: true; por_confirmar_con_los_socios: boolean };
  };
  sebastian: {
    falta: FaltaSocio | null;
    mitad_cobrada: Dinero & { neto: true; antes_de_gastos: Clp; gastos_restados: Clp };
    mitad_por_cobrar: Dinero;
    capital_puesto: DineroConfirmable;
    devuelto: DineroConfirmable;
    le_debemos_hoy: Dinero;
    le_debemos_con_el_saldo: Dinero;
    capital_por_poner: Dinero & { neto: true };
    puso_menos_le_volvio: Dinero;
    /** Only what the other person already confirmed / what still waits for confirmation (entregas menos devoluciones). Absent on an older API. */
    puso_menos_le_volvio_confirmado?: Dinero;
    puso_menos_le_volvio_sin_confirmar?: Dinero;
    le_debemos_hoy_confirmado?: Dinero;
    /** What he would receive if everything pending were collected and everything owed paid today. */
    si_se_cierra_todo?: Dinero;
    gastos_empresa_su_mitad: Dinero & { neto: true; por_confirmar_con_los_socios: boolean };
  };
  gastos_empresa: {
    total: Clp;
    cada_uno: Clp;
    por_confirmar_con_los_socios: boolean;
    items: Array<{ id: string | null; fecha: Iso; monto: Clp; texto: string; pagado_desde: string; estimado: boolean; documents: Doc[]; retencion_clp?: Clp | null; sin_iva?: boolean }>;
    nota?: string;
  };
}

/** `null` while the sale has no cost: `falta` says why and nothing is shared yet. */
export interface ParteSocio {
  ganado: Clp | null;
  con_el_saldo: Clp | null;
  total: Clp | null;
  estimado: boolean;
  falta?: string;
}

export type CostoConcepto = "pedido" | "producto" | "compra" | "flete" | "din" | "importacion_estimada" | "est_import" | "factoring";
export type VentaEstado = "esperando_envio" | "sin_papeles" | "falta_costo" | "cobrada" | "saldo_abierto";
export type CondicionesPago = "factura_30" | "anticipo_50_factura_30" | "anticipo_50_entrega";

export interface VentaFactura {
  id: string;
  version: number | null;
  documents: Doc[];
  /** `null` while the invoice is only marked «emitida» and the SII has not given it a folio. */
  folio: number | null;
  tipo: number;
  fecha: Iso;
  neto: Clp;
  total_con_iva: Clp;
  pagado: Clp;
  saldo: Clp;
  cedida: boolean;
}

export interface VentaPago {
  fecha: Iso;
  monto_con_iva: Clp;
  tipo: string;
  factura: number | null;
  fuente: string;
}

export interface Venta {
  /** Display id of the sale (short). */
  id: string;
  /** The case UUID: the id used in the URL (`ir("ventas", caso_id)`). */
  caso_id: string;
  cliente: string;
  cotizacion: string | null;
  ganada_el: Iso | null;
  grupo: "abierta" | "cobrada_en_diciembre" | "anterior";
  condiciones_pago: CondicionesPago | null;
  venta: { neto: Clp; iva: Clp; total_con_iva: Clp; fuente: string };
  costo: {
    /** `null` while the sale has no cost line at all (the profit then is «sin dato»). */
    neto: Clp | null;
    lineas: Array<{
      concepto: CostoConcepto;
      proveedor: string;
      /** `null` while the price is missing; `falta` says why. */
      neto: Clp | null;
      iva: Clp | null;
      con_iva: Clp | null;
      pagado_el: Iso | null;
      estimado: boolean;
      falta?: string;
      fuente: string;
    }>;
    importacion_estimada_neto: Clp | null;
    importacion_fuente?: string;
    /** The shipment this sale's freight + customs belong to: where its estimate and assumed pay day are set (one per shipment). */
    envio?: {
      proveedor: string;
      estimacion_clp: Clp | null;
      /** Who typed the estimate and when; `null` when it is the quotes'. */
      estimacion_anotada: { por: string | null; el: Iso } | null;
      fecha_supuesta: Iso | null;
      pedidos: Array<{ id: string; version: number; fecha_supuesta: Iso | null; import_estimate_clp: Clp | null; import_estimate_at?: string | null; import_estimate_by_id?: string | null }>;
    };
    ppm_neto: Clp;
    ppm_tasa: number;
    neto_con_importacion: Clp | null;
  };
  ganancia: {
    neto: Clp | null; estimado: boolean; formula: string; fuente: string; falta?: string;
    /** What the previous Finanzas ficha gave this sale and why it differs (only when the sale is in a shipment: one estimate per shipment, split by dollars). */
    ficha_actual?: { neto: Clp; diferencia: Clp; texto: string };
  };
  mitad_cada_uno: { sebastian: Clp | null; tatiana: Clp | null; nota?: string };
  por_socio: { tatiana: ParteSocio; sebastian: ParteSocio };
  /** The share collected, a PERCENT 0..100 (50 = half), never a fraction. */
  pct_cobrado: number;
  cobrado_en_dic_con_iva: Clp;
  cobrado_antes_del_1_dic_con_iva: Clp;
  cobrado_total_con_iva: Clp;
  por_cobrar_con_iva: Clp;
  descuento_factoring: Clp;
  facturas: VentaFactura[];
  pagos: VentaPago[];
  falta: Array<{ tipo: "papel" | "envio" | "dato" | "costo" | "plata"; texto: string; fuente: string }>;
  estado: VentaEstado;
  estado_texto: string;
  entre_las_8_abiertas?: boolean;
  /** What a save on the case needs, so none reads it first. `caso_version` is `null` when the case row is not readable. */
  caso_version: number | null;
  /** The bar of «Cobros»; absent on an older API. */
  partes_del_cobro?: ParteDelCobro;
  /** The sale's ONE advance; a new one REPLACES it (`set-case-advance-received`). */
  anticipo: { on: Iso; clp: Clp } | null;
  repartida_el: Iso | null;
  /** The short name the sales list shows and the legal name on the invoice (`null` while no invoice names it). */
  cliente_corto?: string;
  razon_social?: string | null;
  /** Only on `anteriores.ventas`: the profit was shared out (`repartida`) or not yet (`por_repartir`). */
  estado_reparto?: "repartida" | "por_repartir";
  monto_oc: { neto: Clp; motivo: string; antes: Clp } | null;
  saldo_en_duda?: boolean;
  saldo_en_duda_nota?: string;
}

/** Whose money a client payment is: each partner's half, the sale's IVA and PPM, and the rest back to Sebastián. All con IVA, one base. */
export interface PartesDePago { tatiana: Clp; sebastian: Clp; capital: Clp; impuestos: Clp }
/** The bar of «Cobros» of a sale (the API computes it): the next payment, else the balance, else the whole sale as it was shared. `cabe` false = «sin dato». */
export interface ParteDelCobro extends PartesDePago { base: Clp; cabe: boolean; completa: boolean; proximo: boolean }

/** A deposit of a financed invoice sent on to a partner. */
export interface EnvioAlSocio {
  fecha: Iso;
  monto: Clp;
  a: Socio | string;
  vinculo?: string;
}

export interface Financiamiento {
  cesion_id: string;
  cesion_version: number;
  documents: Doc[];
  factura: number;
  cliente: string;
  /** The short name of the sale and the legal name on the invoice (= `cliente`). */
  cliente_corto?: string;
  razon_social?: string | null;
  caso_id: string;
  venta: string;
  factura_neto: Clp;
  factura_total_con_iva: Clp;
  cedida_el: Iso;
  factora: string;
  factora_rut: string | null;
  monto_cedido_con_iva: Clp;
  depositado: Clp;
  depositado_el: Iso | null;
  descuento_perdido: Clp;
  descuento_pct: number;
  descuento_nota?: string;
  vence_cliente_a_factora: Iso | null;
  vence_fuente?: string;
  vence_aviso: string | null;
  /** Nothing records the client paying the factor yet: `null` + `cliente_pago_falta`. */
  cliente_pago_a_la_factora: { fecha: Iso; monto: Clp; anotado_por?: string | null } | null;
  /** The due day passed and the client has not paid. */
  atrasado?: boolean;
  cliente_pago_falta?: string;
  enviado_al_socio: EnvioAlSocio[] | null;
  enviado_falta?: string;
  estado_sii: string | null;
  fuente: string;
  venta_anterior: boolean;
  /** The invoice this cession hangs on (`FacturaVentaFila.id`). */
  factura_id: string;
  estado: "cedida_sin_liquidar" | "liquidada" | "con_retencion";
  /** What the financing company still holds back, con IVA (0 when nothing). */
  retenido: Clp;
  /** No deposit has been recorded yet: the whole cession is still expected (the discount is not known until it deposits). */
  falta_liquidacion: boolean;
  alertas: Array<"falta_liquidacion" | "pago_podria_ser_la_liquidacion" | "pagos_de_cliente_no_cuentan">;
  /** Each deposit and each release of the retention, oldest first: every one can be taken out again. */
  liquidaciones: Liquidacion[];
}

/** A deposit of the financing company (`liquidacion`) or a release of what it held back (`liberacion`). */
export interface Liquidacion { id: string; tipo: "liquidacion" | "liberacion"; fecha: Iso; monto: Clp; retenido: Clp; documento: string | null }

export type TransferenciaTipo = "entrega" | "te_volvio" | "retiro" | "aporte";

export interface Asignacion { id: string; monto: Clp; nota: string | null; destino: { tipo: "supplier_order" | "purchase_document" | "expense" | "case" | "retiro"; id: string | null; etiqueta: string } }

export interface MovimientoSocio {
  id: string;
  fecha: Iso;
  tipo: TransferenciaTipo;
  tipo_texto: string;
  socio: Socio;
  monto: Clp;
  confirmado: boolean;
  estado: "por_confirmar" | "confirmada" | "quitada";
  confirmado_el: Iso | null;
  comprobante: boolean;
  cuenta_en_las_cifras: boolean;
  antes_del_inicio: boolean;
  pagado_a: "empresa" | "proveedor";
  asignado: Clp;
  por_asignar: Clp;
  /** What the money was split to (an order, a purchase, an expense, a sale, or Tatiana's withdrawal): needed to take the split back out. */
  asignaciones?: Asignacion[];
  notas: string | null;
  /** The bank's own reference typed inside the note (`ID TEF_…`, the reading file), apart from the words; `notas_sin_referencia` is the note without it. */
  referencia_banco?: { id: string | null; archivo: string | null } | null;
  notas_sin_referencia?: string | null;
  quitada_por: { at: string; by: string; reason: string } | null;
  fuente: string;
  monto_nota?: string;
  /** The OTHER partner, who must confirm it. */
  confirma?: Socio;
  documents: Doc[];
  version: number | null;
  /** The API refuses a confirmation by the one who registered the transfer or edited it last. */
  registrada_por: { id: string; name: string } | null;
  editada_por_id: string | null;
  confirmado_por?: Socio;
  /** Entered in this session, not read from the books. */
  nuevo?: true;
  archivo?: string | null;
  kind?: RegistrarTipo;
}

export interface MovimientoCaja {
  fecha: Iso;
  tipo: string;
  tipo_texto: string;
  texto: string;
  entra: Clp;
  sale: Clp;
  saldo_corrido: Clp;
  fecha_estimada: boolean;
  fuente: string;
  documents: Doc[];
  /** The row a file of this movement hangs on; `null` when the movement has no row of its own to attach to. */
  sujeto: Sujeto | null;
  /** Rows entered in this session also carry these; the calendar's cash line starts from the bank plus the `nuevo` rows. */
  nuevo?: true;
  monto?: Clp;
  direccion?: "entra" | "sale";
  archivo?: string | null;
  comprobante?: boolean;
  kind?: RegistrarTipo;
}

export interface Movimientos {
  socios: MovimientoSocio[];
  caja: MovimientoCaja[];
  resumen: {
    n_traspasos: number;
    n_confirmados: number;
    n_por_confirmar: number;
    n_sin_comprobante: number;
    saldo_caja_en_la_base: Clp;
    saldo_caja_nota?: string;
    /** The bank is not connected: entered by hand, or absent. */
    saldo_banco_real: { id: string; clp: Clp; fecha: Iso; cuenta: string; leido_por: string; detalle: string; fuente: string } | null;
    /** Why the bank balance is `null`. */
    saldo_banco_falta?: string;
    diferencia_con_el_banco?: Clp;
  };
  /** «Plata de Sebastián en un gasto de la empresa»: money he put in was split to a company expense, or he paid one himself (it should have paid a sale). */
  alertas?: Array<{ id: string; tipo: "seba_en_gasto_empresa" | "seba_pago_gasto_empresa"; monto: Clp; texto: string; explicacion: string; gasto_id: string | null; traspaso_id: string | null; asignacion_id: string | null; fuente: string }>;
  /** What each registration of this session changed, so it can be taken out again. */
  efectos?: Record<string, unknown>;
  /** A log of the changes made in this session, newest first. */
  historial?: Array<{ hora: string; texto: string }>;
}

export interface FacturaVentaFila {
  id: string;
  version: number | null;
  documents: Doc[];
  /** `null` while the invoice is only marked «emitida» and the SII has not given it a folio. */
  folio: number | null;
  tipo: number;
  tipo_texto: string;
  fecha: Iso;
  cliente: string;
  caso: string | null;
  /** The sale this invoice belongs to (`Venta.caso_id`), its short name and the invoice's legal name (= `cliente`). */
  caso_id?: string | null;
  cliente_corto?: string | null;
  razon_social?: string | null;
  neto: Clp;
  iva: Clp;
  total_con_iva: Clp;
  pagado: Clp;
  saldo: Clp;
  cedida: boolean;
  /** The cession of a financed invoice (`Financiamiento.cesion_id`). */
  cesion_id?: string | null;
  /** The client's payments, each with its id. On a financed invoice they do not count, unless one is really the financing company's deposit. */
  pagos?: Array<{ id: string; fecha: Iso; monto: Clp; posible_liquidacion: boolean }>;
  refiere_a: number | string | null;
  fuente: string;
}

/** A purchase order attached to a sale: the client's OC to us, or our order to the supplier. `fecha` is the day it was attached. */
export interface OrdenCompra { id: string; tipo: "cliente" | "proveedor"; caso: string; cliente: string; cliente_corto?: string; razon_social?: string | null; numero: string | null; archivo: string; content_type: string | null; fecha: Iso; fuente: string }

/** A supplier order of a sale, with its papers (proforma, supplier invoice, customs, payment receipts): the «Otros papeles» view. */
export interface PedidoProveedor { id: string; proveedor: string; caso: string; cliente: string | null; cliente_corto?: string | null; razon_social?: string | null; fecha: Iso | null; moneda: string; monto_original: string; pagado_el: Iso | null; documents: Doc[]; fuente: string }

export interface Facturas {
  ocs?: OrdenCompra[];
  pedidos?: PedidoProveedor[];
  ventas: FacturaVentaFila[];
  por_emitir: Array<{ caso: string; cliente: string; cotizacion: string | null; falta_facturar_con_iva: Clp; ya_facturado_con_iva: Clp; venta_con_iva: Clp; fuente: string }>;
  compras: Array<{
    id: string;
    documents: Doc[];
    tipo: number;
    proveedor: string;
    folio: number;
    fecha: Iso;
    neto: Clp;
    iva_recuperable: Clp;
    total_con_iva: Clp;
    clasificacion: "mercaderia" | "flete" | "gasto" | "importacion" | "personal";
    pagado_por: string | null;
    periodo_sii: string | null;
    caso: string | null;
    /** The sale this purchase was assigned to and its short name. */
    caso_id?: string | null;
    cliente_corto?: string | null;
    fuente: string;
  }>;
  notas?: string[];
}

/** What is from before the accounts' start: out of the partners' figures, visible and workable. */
export interface Anteriores {
  desde_antes_de: Iso;
  /** Whole sales, same shape as `ventas[]` (`estado_reparto`, `repartida_el` and `caso_version` serve «Marcar repartida»), newest first. */
  ventas: Venta[];
  /** Invoices older than the ones `facturas` lists (those from October on are there), same shape. */
  facturas_venta: FacturaVentaFila[];
  facturas_compra: Facturas["compras"];
  nota: string;
}

/** What can be paid to a supplier now: ONE list for «Hay que pagar ahora» and the Registrar's «Pago a proveedor». */
export interface Pagables {
  items: Array<{
    /** The `salidas.rows[].id` of the row (`supplier_order:<id>` / `purchase_document:<id>`). */
    id: string;
    tipo: "pedido" | "compra";
    proveedor: string | null;
    descripcion: string | null;
    fecha: Iso | null;
    caso_id: string | null;
    cliente_corto: string | null;
    moneda: string | null;
    monto_original: number | null;
    total_con_iva: Clp;
    pagado_clp: Clp;
    falta_clp: Clp;
    supplier_order_id: string | null;
    purchase_document_id: string | null;
    pagado_por: string | null;
    fuente: string;
  }>;
  total_con_iva: Clp;
  n: number;
  /** Imports Sebastián will have to put money for that nobody gave a day: the copy for him lists them as «por confirmar fecha». */
  por_confirmar_fecha: Array<{ texto: string; monto: Clp; base: "neto" | "con IVA"; estimado: true; minimo: boolean; evento: string; nota: string | null }>;
  por_confirmar_fecha_total: Clp;
  /** Where to pay each supplier of any order and «nosotros» (our account): the door to the payee sheets exists even when nothing is unpaid. */
  datos_de_pago: { nosotros: { id: string; details: string; version: number } | null; proveedores: Array<{ supplier_key: string; proveedor: string; payee: { id: string; details: string; version: number } | null }> };
  nota: string;
}

/** A sale a supplier order serves and what comes back from it (the sale's own figures, con IVA). */
export interface PedidoVenta { caso_id: string; cliente: string; vendido_con_iva: Clp; cobrado_con_iva: Clp; por_cobrar_con_iva: Clp }

/** One live supplier order, as «Pedidos a proveedor» shows it. Pesos are `null` while the order has none (never 0). */
export interface PedidoFila {
  id: string;
  /** An edit, a removal and a payment send it back as `expected_version`. */
  version: number;
  proveedor: string;
  /** The order's own reference or note (the database keeps no separate order number). */
  referencia: string | null;
  cotizacion_id: string | null;
  caso_id: string | null;
  cliente: string | null;
  /** The sale's short name and the legal name on its invoice. */
  cliente_corto?: string | null;
  razon_social?: string | null;
  moneda: string;
  monto_original: number;
  monto_clp: Clp | null;
  /** Pesos per unit of the foreign currency the pesos were made with; `estimado` until the order is paid. */
  dolar: { tasa: number; estimado: boolean } | null;
  pagado_clp: Clp;
  debe_clp: Clp | null;
  pedido_el: Iso;
  pagado_el: Iso | null;
  /** The day a person typed on the order (`pagado_el` can also come from its payments). */
  pagado_el_dicho: Iso | null;
  pagado_por: "tatiana" | "sebastian" | "ambos" | null;
  /** Nobody has confirmed it (foreign currency, no payment, no receipt): it counts in the sale's profit («≈») but is no payment to make. */
  estimado: boolean;
  esperado_el: Iso | null;
  recibido_el: Iso | null;
  /** The day a person assumes it will be paid (calendar only). */
  fecha_supuesta: Iso | null;
  /** The shipment's ONE freight + customs estimate (neto), and this order's sale's share of it. */
  envio: { proveedor: string; estimacion_neto: Clp | null; tu_parte_neto: Clp | null; origen: string | null; ventas: number } | null;
  ventas: PedidoVenta[];
  sin_venta: boolean;
  /** Sebastián's money already split to this order. */
  ya_transfirio_clp: Clp;
  documents: Doc[];
  pagos: Array<{ grupo: string; fecha: Iso; monto: Clp; pagado_por: string | null; documento: string | null }>;
}

export interface Pedidos {
  items: PedidoFila[];
  /** «Hay que pagar ahora»: the unpaid orders grouped by supplier and day, in the shape the current Finanzas uses. */
  por_pagar: { transferir: HoyTransfer[]; total: Clp; nosotros: Payee | null };
}

export interface Cuota { id: string; version: number; numero: number; vence: Iso; monto: Clp; pagada_el: Iso | null; pagado: Clp | null; estado: "pagada" | "atrasada" | "por_pagar" }

/** A Tesorería agreement typed by a person, with its instalments. */
export interface Convenio {
  id: string;
  resolucion: string;
  acordado_el: Iso;
  giros: number[];
  total_clp: Clp;
  con_condonacion: boolean;
  nota: string | null;
  cuotas: Cuota[];
  pagadas: number;
  atrasadas: number;
  por_pagar: number;
  monto_pagado: Clp;
  monto_atrasado: Clp;
  monto_que_falta: Clp;
  /** The next unpaid instalment's amount / number / day (a late one comes first); `null` when all are paid. */
  cuota: Clp | null;
  impagas: number;
  impaga_detalle: string | null;
  proxima: Iso | null;
  proxima_n: number | null;
  ultima: Iso | null;
  fuente: string;
  /** A late instalment puts the agreement at risk of lapsing (3 unpaid). `null` when none is late. Absent on an older API. */
  caducidad?: { nivel: "riesgo" | "caducado"; atrasadas: number; limite: number; tercera_impaga: Iso | null; texto: string; nota: string } | null;
}

export interface AlertaFiscal {
  id: string;
  tipo: "convenio" | "renta" | "cierre_de_ano";
  nivel: "warn" | "bad";
  titulo: string;
  texto: string;
  monto: Clp | null;
  base: string;
  estimado: boolean;
  fecha: Iso | null;
  /** The rule behind it is read on an official page (reglas-chile.md [V]); what is not is said in `detalle`. */
  verificado: boolean;
  fuente: string;
  detalle: string[];
}

export interface PuenteIva {
  iva_de_lo_cobrado: Clp;
  debito_f29: Clp;
  diferencia: Clp;
  partidas: Array<{ texto: string; monto: Clp }>;
  otras_diferencias: Clp;
  texto: string;
}

export interface Impuestos {
  periodos_f29: Array<{
    periodo: string;
    version: number | null;
    /** `true` = an F29 was noted for this month; `false` = only an estimate row is left (a removed F29): the month is «falta anotar». */
    anotado?: boolean;
    debito: Clp | null;
    credito: Clp | null;
    remanente_anterior: Clp | null;
    ppm_tasa: number;
    ppm: Clp | null;
    total_f29: Clp;
    pagado_el: Iso | null;
    pagado: Clp;
    nota?: string;
    fuente: string;
  }>;
  giros: Array<{
    id: string;
    documents: Doc[];
    /** A live Tesorería agreement (typed here) covers it. */
    en_convenio_anotado: boolean;
    folio: number;
    periodo: string;
    emitido: Iso;
    vence: Iso;
    saldo_sii: Clp;
    estado: string;
    convenio: string | null;
    vencido: boolean;
    total_con_recargos_tgr: Clp | null;
    total_nota?: string;
    fuente: string;
    /** `con_convenio`: a live agreement covers it · `sin_convenio`: Tesorería was read and none does · `sin_lectura`: nobody read Tesorería for it (unknown). Absent on an older API. */
    estado_convenio?: "con_convenio" | "sin_convenio" | "sin_lectura";
    tgr_leido_el?: Iso | null;
    total_fuente?: string | null;
    sii_leido_el?: Iso | null;
  }>;
  /** Why `convenios` is empty, when nothing stores the agreements yet. */
  convenios_falta?: string;
  convenios: Convenio[];
  deuda_tgr: { total_con_recargos: Clp; saldo_sii?: Clp; leido_el?: Iso; giros_leidos?: number; giros_total?: number; nota?: string; fuente: string } | null;
  giro_sin_convenio: { folio: number; saldo_sii: Clp; total_tgr: Clp | null; vencido_desde: Iso; tgr_leido_el?: Iso; fuente: string } | null;
  /** Overdue giros nobody has read Tesorería for: whether they have an agreement is unknown. */
  giros_sin_lectura?: Array<{ folio: number; periodo: string; vencido_desde: Iso; saldo_sii: Clp; sii_leido_el: Iso | null; convenio_sii: string | null; texto: string }>;
  alertas_fiscales?: AlertaFiscal[];
  proximo_f29: {
    periodo: string;
    vence: Iso;
    debito: Clp;
    credito: Clp;
    remanente_anterior: Clp;
    ppm: Clp;
    a_pagar: Clp;
    estimado: boolean;
    fuente: string;
    ppm_nota?: string;
    guia_sin_factura_debito?: Clp;
    a_pagar_sin_compra_personal?: Clp;
    a_pagar_nota?: string;
    /** The calendar counts the IVA of won sales not yet invoiced; this figure does not: the two, with the gap explained. */
    puente?: { iva_registrado: Clp; iva_con_ventas_sin_facturar: Clp; diferencia: Clp; texto: string };
  } | null;
  siguiente_f29: { periodo: string; vence: Iso; a_pagar: Clp | null; solo_iva?: boolean; falta: string | null; rango: { min: Clp; max: Clp; fuente: string } | null } | null;
  renta_at2027: { estimado: true; base_si_pagos_dic_se_deducen: Clp; impuesto_aprox: Clp; base_si_no: Clp; impuesto_aprox_si_no: Clp; fuente: string } | null;
  regimen: string | null;
}

export type EventoTipo =
  | "cuota_convenio_tgr"
  | "envio_proveedor"
  | "importacion_ohaus"
  | "iva_importacion"
  | "factura"
  | "factoring_vence"
  | "f29"
  | "importacion_steinlite"
  | "saldo_cliente"
  | "retencion_por_liberar";

export interface CalendarioEvento {
  id: string;
  /** `null` for the undated ones (`sin_fecha`). */
  fecha: Iso | null;
  direccion: "entra" | "sale" | "informativo";
  tipo: EventoTipo | string;
  /** `null` when the amount is not known; `monto_nota` says why. */
  monto: Clp | null;
  monto_nota?: string | null;
  texto: string;
  estimado: boolean;
  /** The date was assumed, not read from a document. */
  fecha_supuesta?: boolean;
  /** The sale's short id (`Venta.id`), the one screens join on; `null` when the event belongs to no sale shown. */
  caso: string | null;
  fuente: string;
  /** What is missing to make the event firm; `null` when nothing. */
  falta: string | null;
  /** Whose money an expected client payment is (the API splits it; `null` when there is nothing to split). Absent on an older API. */
  reparto?: PartesDePago | null;
  detalle?: string;
  /** Who pays an outflow; absent on inflows. */
  paga?: "sebastian" | "empresa";
  atrasado?: boolean;
  /** An unpaid supplier order's event: where its assumed pay day is set. */
  pedido?: { id: string; version: number | null };
  /** An instalment of a Tesorería agreement. */
  cuota?: { id: string; version: number; convenio: string };
  /** The day a client must pay the factoring company (informative). */
  cesion?: { id: string; version: number };
  /** The freight / customs / import-IVA event of a shipment: its supplier orders (where the estimate and the day are set). */
  pedidos?: Array<{ id: string; version: number; fecha_supuesta: Iso | null; import_estimate_clp: Clp | null; import_estimate_at?: string | null; import_estimate_by_id?: string | null }>;
  /** Only on the freight event: the hand-set estimate (`null` when it is the quotes') and who typed it. */
  import_estimate_clp?: Clp | null;
  estimacion?: { por: string | null; el: Iso } | null;
  /** The import IVA is a floor (19 % of the goods only). */
  minimo?: boolean;
}

export interface Calendario {
  hoy: Iso;
  hasta: Iso;
  eventos: CalendarioEvento[];
  atrasados: CalendarioEvento[];
  sin_fecha: CalendarioEvento[];
  caja_empresa: {
    inicial: Clp;
    al: Iso;
    /** Where the line starts: the bank reading a person typed, or what the registered movements add up to. */
    origen: "banco" | "movimientos";
    banco: { id: string; clp: Clp; fecha: Iso; cuenta: string; leido_por: string; detalle: string; fuente: string } | null;
    nota?: string;
  };
  /** Company cash only. `null` = the company account stays above zero. */
  primer_deficit: { fecha: Iso; monto: Clp } | null;
  punto_mas_bajo: { fecha: Iso; monto: Clp } | null;
  /** What the line above leaves out: overdue company bills and how much of what comes in rests on an assumed day. Absent on an older API. */
  pronostico?: {
    vencido_a_pagar: Clp;
    vencido_n: number;
    vencido_texto: string;
    punto_mas_bajo_pagando_lo_vencido: Clp;
    entradas_total: Clp;
    entradas_n: number;
    entradas_con_dia_supuesto_total: Clp;
    entradas_con_dia_supuesto_n: number;
    entradas_que_llegan_hoy_o_antes: Array<{ texto: string; monto: Clp; fecha: Iso }>;
    sin_supuestos: boolean;
    nota: string;
  };
  aporte_sebastian: { total: Clp; total_con_fecha: Clp; items: Array<{ evento?: string; fecha: Iso | null; monto: Clp; texto: string; estimado: boolean }>; nota?: string };
  totales: { entra_con_fecha: Clp; sale_con_fecha: Clp; sale_empresa_con_fecha: Clp; sale_sebastian_con_fecha: Clp };
  nota?: string;
}

export interface Pendiente {
  id: string;
  tipo: "plata" | "papel" | "costo" | "dato" | "impuesto" | "regla";
  texto: string;
  caso: string | null;
  fuente: string;
  bloquea_cifras: boolean;
}

export interface PanelSnapshot {
  meta: Meta;
  socios: SociosBloque;
  /** Where the money collected since the accounts' start went, by month and by sale (the same rule as `socios`). Absent from an older API. */
  reparto?: Reparto;
  ventas: Venta[];
  financiamientos: {
    items: Financiamiento[];
    totales: { cedido: Clp; depositado: Clp; descuento_perdido: Clp; sin_liquidar: { n: number; total_con_iva: Clp }; retenido: Clp };
  };
  movimientos: Movimientos;
  facturas: Facturas;
  impuestos: Impuestos;
  pedidos: Pedidos;
  /** Everything that goes out as the current Gastos lists it (orders, purchase invoices, expenses, giros, estimates), with `Pagó con` and `Pagado el`. */
  salidas: GastosData;
  calendario: Calendario;
  pendientes: Pendiente[];
  /** Absent from an older API. */
  pagables?: Pagables;
  anteriores?: Anteriores;
}

export type PanelTab = "resumen" | "ventas" | "movimientos" | "papeles" | "impuestos";

/** What «Registrar» can start with. Words: cobro = a client paid us · pago_proveedor · gasto = company expense · entrega = Sebastián puts money in · devolucion = money sent back to Sebastián · adelanto = Tatiana takes money on her half. */
export type RegistrarTipo = "cobro" | "pago_proveedor" | "gasto" | "entrega" | "devolucion" | "adelanto" | "factoring" | "impuesto";

export interface RegistrarPreset {
  tipo?: RegistrarTipo;
  /** The case UUID of the sale, when the registration belongs to one. */
  ventaId?: string;
  monto?: Clp;
  fecha?: Iso;
  /** The folio of the invoice a cobro or a financing is about. */
  factura?: number | string;
  /** Who pays (a «pago a proveedor» from the calendar is Sebastián's). */
  socio?: Socio;
  /** The calendar event of the tax being paid. */
  eventoId?: string;
  /** A supplier order (its id) a «pago a proveedor» starts with ticked. */
  pedidoId?: string;
  /** The tax period «2026-11» (F29) being paid. */
  periodo?: string;
  /** A giro, by its folio. */
  giro?: number | string;
  /** Where the registration comes from, shown above the form. */
  nota?: string;
}
