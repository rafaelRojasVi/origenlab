/**
 * The ONE snapshot that feeds every tab of «Finanzas (nuevo)», as `GET /v2/workspace/finance/panel` answers it
 * (Spanish field names). Amounts are whole CLP, signed; `null` means
 * unknown and the nearby `falta` / `*_falta` / `nota` field says what is missing. Fields the prototype
 * only used as audit aids (`referencia_*`, `verificacion*`, `*_nota` diagnostics) are not typed.
 */
export type Clp = number;
/** A calendar day, "2026-12-25". */
export type Iso = string;
export type Socio = "tatiana" | "sebastian";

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

export interface Meta {
  fecha_datos: Iso;
  inicio_cuentas: Iso;
  moneda: string;
}

export interface SociosBloque {
  desde: Iso;
  regla: string;
  tatiana: {
    mitad_cobrada: Dinero & { neto: true; antes_de_gastos: Clp; gastos_restados: Clp };
    mitad_por_cobrar: Dinero;
    adelanto_tomado: DineroConfirmable;
    queda_hoy: Dinero;
    queda_con_el_saldo: Dinero;
    gastos_empresa_que_pago: Dinero;
    gastos_empresa_su_mitad: Dinero & { neto: true; por_confirmar_con_los_socios: boolean };
  };
  sebastian: {
    mitad_cobrada: Dinero & { neto: true; antes_de_gastos: Clp; gastos_restados: Clp };
    mitad_por_cobrar: Dinero;
    capital_puesto: DineroConfirmable;
    devuelto: DineroConfirmable;
    le_debemos_hoy: Dinero;
    le_debemos_con_el_saldo: Dinero;
    capital_por_poner: Dinero & { neto: true };
    puso_menos_le_volvio: Dinero;
    gastos_empresa_su_mitad: Dinero & { neto: true; por_confirmar_con_los_socios: boolean };
  };
  gastos_empresa: {
    total: Clp;
    cada_uno: Clp;
    por_confirmar_con_los_socios: boolean;
    items: Array<{ fecha: Iso; monto: Clp; texto: string; pagado_desde: string; estimado: boolean }>;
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
    ppm_neto: Clp;
    ppm_tasa: number;
    neto_con_importacion: Clp | null;
  };
  ganancia: { neto: Clp | null; estimado: boolean; formula: string; fuente: string; falta?: string };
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
  repartida_el?: Iso | null;
  monto_oc?: { neto: Clp; motivo: string; antes: Clp } | null;
  saldo_en_duda?: boolean;
  saldo_en_duda_nota?: string;
}

/** A deposit of a financed invoice sent on to a partner. */
export interface EnvioAlSocio {
  fecha: Iso;
  monto: Clp;
  a: Socio | string;
  vinculo?: string;
}

export interface Financiamiento {
  factura: number;
  cliente: string;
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
  cliente_pago_a_la_factora: { fecha: Iso; monto: Clp } | null;
  cliente_pago_falta?: string;
  enviado_al_socio: EnvioAlSocio[] | null;
  enviado_falta?: string;
  estado_sii: string | null;
  fuente: string;
  venta_anterior: boolean;
}

export type TransferenciaTipo = "entrega" | "te_volvio" | "retiro" | "aporte";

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
  notas: string | null;
  quitada_por: { at: string; by: string; reason: string } | null;
  fuente: string;
  monto_nota?: string;
  /** The OTHER partner, who must confirm it. */
  confirma?: Socio;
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
    saldo_banco_real: { clp: Clp; fecha: Iso; detalle: string; fuente: string } | null;
    /** Why the bank balance is `null`. */
    saldo_banco_falta?: string;
    diferencia_con_el_banco?: Clp;
  };
  /** What each registration of this session changed, so it can be taken out again. */
  efectos?: Record<string, unknown>;
  /** A log of the changes made in this session, newest first. */
  historial?: Array<{ hora: string; texto: string }>;
}

export interface FacturaVentaFila {
  /** `null` while the invoice is only marked «emitida» and the SII has not given it a folio. */
  folio: number | null;
  tipo: number;
  tipo_texto: string;
  fecha: Iso;
  cliente: string;
  caso: string | null;
  neto: Clp;
  iva: Clp;
  total_con_iva: Clp;
  pagado: Clp;
  saldo: Clp;
  cedida: boolean;
  refiere_a: number | string | null;
  fuente: string;
}

/** A purchase order attached to a sale: the client's OC to us, or our order to the supplier. `fecha` is the day it was attached. */
export interface OrdenCompra { id: string; tipo: "cliente" | "proveedor"; caso: string; cliente: string; numero: string | null; archivo: string; fecha: Iso; fuente: string }

export interface Facturas {
  ocs?: OrdenCompra[];
  ventas: FacturaVentaFila[];
  por_emitir: Array<{ caso: string; cliente: string; cotizacion: string | null; falta_facturar_con_iva: Clp; ya_facturado_con_iva: Clp; venta_con_iva: Clp; fuente: string }>;
  compras: Array<{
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
    fuente: string;
  }>;
  notas?: string[];
}

export interface Impuestos {
  periodos_f29: Array<{
    periodo: string;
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
  }>;
  /** Why `convenios` is empty, when nothing stores the agreements yet. */
  convenios_falta?: string;
  convenios: Array<{ resolucion: number; giro: number; con_condonacion: boolean; cuota: Clp; impagas: number; impaga_detalle?: string; proxima: Iso; proxima_n: number; ultima: Iso; fuente: string }>;
  deuda_tgr: { total_con_recargos: Clp; neta: Clp; reajuste: Clp; interes: Clp; multa: Clp; cuotas_a_pagar_31_dic: Clp; cuota_mensual: Clp; fuente: string } | null;
  giro_sin_convenio: { folio: number; saldo_sii: Clp; total_tgr: Clp; vencido_desde: Iso; fuente: string } | null;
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
  } | null;
  siguiente_f29: { periodo: string; vence: Iso; a_pagar: Clp | null; falta: string | null; rango: { min: Clp; max: Clp; fuente: string } | null } | null;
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
  | "saldo_cliente";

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
  /** The case, as the prototype displays it; `null` when the event belongs to none. */
  caso: string | null;
  fuente: string;
  /** What is missing to make the event firm; `null` when nothing. */
  falta: string | null;
  detalle?: string;
  /** Who pays an outflow; absent on inflows. */
  paga?: "sebastian" | "empresa";
}

export interface Calendario {
  hoy: Iso;
  hasta: Iso;
  eventos: CalendarioEvento[];
  atrasados: CalendarioEvento[];
  sin_fecha: CalendarioEvento[];
  caja_empresa: { inicial: Clp; al: Iso; nota?: string };
  /** Company cash only. `null` = the company account stays above zero. */
  primer_deficit: { fecha: Iso; monto: Clp } | null;
  punto_mas_bajo: { fecha: Iso; monto: Clp } | null;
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
  ventas: Venta[];
  financiamientos: {
    items: Financiamiento[];
    totales: { cedido: Clp; depositado: Clp; descuento_perdido: Clp };
  };
  movimientos: Movimientos;
  facturas: Facturas;
  impuestos: Impuestos;
  calendario: Calendario;
  pendientes: Pendiente[];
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
  /** The tax period «2026-11» (F29) being paid. */
  periodo?: string;
  /** A giro, by its folio. */
  giro?: number | string;
  /** Where the registration comes from, shown above the form. */
  nota?: string;
}
