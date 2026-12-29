/**
 * Client for the «Finanzas» module: the Mes KPI cards, expenses, supplier orders, settings,
 * and four commands (`upsert-expense`, `upsert-supplier-order`, `set-monthly-target`,
 * `set-partner-rule`).
 *
 * Everything is served by `GET /v2/workspace/finance/*` (read) and `POST /v2/commands/*`
 * (commands). Both are listed in the proxy allowlist; the commands require Deciding + Idempotency-Key.
 */

import { OperatorApiError, fetchJsonGet, notifyIfSessionRefused, operatorApiUrl } from "../../api/operatorClient";
import { refusalOfError } from "../../api/refusalEnvelope";
import { intentKey, newCaseCommandKey, settleIntent } from "../caseCommands";
import type { FinDocument } from "./nueva/plataApi";

export const FINANCE_NOTE = "Desde «Finanzas».";

export const financeRefusal = refusalOfError;

/** What an edit refused as `stale_version` says: the row changed since it was read, and the page reloads. */
export const STALE_FINANCE_TEXT = "Alguien cambió este registro; se recargó";

/** The API refused an edit because the row changed since it was read (409 `stale_version`). */
export function isStaleFinanceEdit(err: unknown): boolean {
  return refusalOfError(err)?.code === "stale_version";
}

// ── types ─────────────────────────────────────────────────────────────────────

export interface PipelineStage {
  weight: number;
  count: number;
  total_clp: number;
  weighted_clp: number;
}

export type AgeBucket = "0-30" | "31-60" | "61-90" | "90+";

export interface MesData {
  mes: string;        // "2026-11-01"
  today: string;      // "2026-11-09"
  vendido: { net: number; meta_net: number; pct_meta: number };
  por_cobrar: { total: number; count: number; by_age: Record<AgeBucket, number> };
  pipeline: { ponderado_net: number; by_stage: Record<string, PipelineStage> };
  capital_atado: { total: number; count: number };
  gastos: { total: number; count: number };
  monthly_history: Array<{ month: string; neto: number }>;
}

export interface Expense {
  expense_id: string;
  /** The row's version: an edit sends it back as `expected_version`. */
  version: number;
  month: string;
  category: string;
  amount_clp: number;
  paid_by: string;
  notes: string | null;
  source: string;
  external_ref: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface ExpenseList {
  month: string;
  items: Expense[];
  total_clp: number;
}

export interface SupplierOrder {
  order_id: string;
  /** The row's version: an edit sends it back as `expected_version`. */
  version: number;
  supplier_name: string;
  ordered_on: string;
  paid_on: string | null;
  amount_original: number;
  currency: string;
  amount_clp: number | null;
  /** What is still owed: the total minus the live part payments. */
  owed_clp?: number | null;
  expected_arrival_on: string | null;
  received_on: string | null;
  notes: string | null;
  created_at: string;
  opportunity_id: string | null;
  quote_id: string | null;
  opportunity_title: string | null;
}

export interface SupplierOrderList {
  items: SupplierOrder[];
  in_flight_total: number;
  in_flight_count: number;
}

export interface FinanceSettings {
  monthly_target: { net: number; notes: string | null; month: string | null; is_default: boolean };
  partner_rule: {
    rule_name: string;
    arriendo_clp: number;
    tasa_sebastian: number | null;
    sueldo_tatiana: number;
    arriendo_pct_empresa: number;
    split_pct: number;
    /** Net CLP from which a sale is expected to carry an advance (the contador's control). */
    anticipo_min_net?: number;
    valid_from: string;
    notes: string | null;
  } | null;
}

// ── reads ─────────────────────────────────────────────────────────────────────

// ── Resumen v3 types ──────────────────────────────────────────────────────────

export interface CajaHorizon {
  horizon: 30 | 60 | 90;
  until: string;      // ISO date
  entra: number;
  sale: number;
  /** Confirmed unreceived supplier orders (amount_clp). */
  sale_confirmado: number;
  /** Estimated cost: Σ pedidos_estimados + current-month expenses. */
  sale_estimado: number;
  neto: number;
}

export interface ResumenMeta {
  facturado_net: number;
  /** Net won this month (Santiago time): the progress toward `meta_net`. */
  ganado_mes_neto: number;
  ganado_mes_count: number;
  ganado_sin_facturar_net: number;
  ganado_sin_facturar_count: number;
  en_negociacion_net: number;
  en_negociacion_count: number;
  meta_net: number;
  dias_habiles_restantes: number;
  ritmo_necesario: number;
  mes: string;        // "2026-11-01"
}

export interface GanadoMesCaso {
  opportunity_id: string;
  title: string;
  org_name: string | null;
  net: number;
  closed_on: string;  // ISO date
}

export interface ClienteLento {
  org: string;
  days: number;
  hint: string | null;
}

export interface ResumenIndicadores {
  dias_promedio_cobro: number;
  dias_promedio_cobro_count: number;
  margen_mes_pct: number;
  margen_mes_costo: number;
  margen_mes_subtotal: number;
  clientes_lentos: ClienteLento[];
}

export interface CobrarHoyItem {
  invoice_id: string;
  folio: number;
  issued_on: string;
  client_name: string;
  balance_iva: number;
  avg_days_client: number;
  expected_pay_date: string;
  age_days: number;
  opportunity_id: string | null;
  opportunity_title: string | null;
}

export interface PedidoEstimado {
  opportunity_id: string;
  title: string;
  supplier_name: string;
  supplier_org_id: string | null;
  estimated_cost_clp: number;
}

export interface ResumenData {
  caja: CajaHorizon[];
  meta: ResumenMeta;
  ganado_mes: GanadoMesCaso[];
  indicadores: ResumenIndicadores;
  cobrar_hoy: CobrarHoyItem[];
  pedidos_estimados: PedidoEstimado[];
}

/** One dated expected movement of `GET /v2/workspace/finance/calendario` (CLP with IVA). */
export interface CalendarMovement {
  date: string;
  amount_clp: number;
  direction: "entra" | "sale";
  kind: "factura" | "anticipo" | "saldo" | "en_cuenta" | "pedido_proveedor" | "costo_estimado" | "iva";
  label: string;
  case_id: string | null;
  estimated: boolean;
  overdue: boolean;
  /** A foreign-currency order with no document: the CLP amount is an estimate of this original amount. */
  estimado?: boolean;
  original?: { amount: number; currency: string };
}

export interface CalendarioData {
  today: string;
  horizon_days: number;
  movements: CalendarMovement[];
  totals: { entra: number; sale: number; entra_atrasado: number; sale_atrasado: number; iva: number };
  /** The «Pronóstico» month rows (overdue counted in the current month): the month header reads them, so both agree. */
  months?: PronosticoMonth[];
  /** Won cases left out of the estimated costs because a quote line has no cost. */
  costs_without_coverage: number;
}

/** One month of `GET /v2/workspace/finance/pronostico` (CLP with IVA). */
export interface PronosticoMonth {
  month: string;
  entra: number;
  sale_proveedores: number;
  iva: number;
  saldo: number;
  acumulado: number;
  capital: number;
}

export interface PronosticoData {
  today: string;
  months: PronosticoMonth[];
  capital: { amount: number; needed_by: string | null; low_on: string | null; recovers_on: string | null };
  costs_without_coverage: number;
}

export const fetchFinancePronostico = () =>
  fetchJsonGet<PronosticoData>(operatorApiUrl("/v2/workspace/finance/pronostico"));

export const fetchFinanceCalendario = () =>
  fetchJsonGet<CalendarioData>(operatorApiUrl("/v2/workspace/finance/calendario"));

/** `GET /v2/workspace/finance/hoy`: the Finanzas front page (see `api/.../finance/hoy.py` for every rule). */
export interface HoyPart {
  order_id: string;
  version: number;
  label: string;
  case_id: string | null;
  quote_id: string | null;
  /** What is still owed on this order (the total minus the live part payments). */
  amount_clp: number;
  total_clp?: number;
  paid_clp?: number;
  currency: string;
  amount_original: number;
  ordered_on: string;
  supplier_name: string;
  expected_arrival_on: string | null;
  received_on: string | null;
  notes: string | null;
  /** The order's papers (proforma, OC, factura); absent from an older API. */
  documents?: FinDocument[];
}
/** Where to pay one supplier (or «nosotros»: the company's own account), as typed once in «Hay que pagar». */
export interface Payee { id: string; details: string; version: number }
export interface HoyTransfer {
  id: string;
  supplier: string;
  /** The supplier without the order note, folded: the key its bank data is saved under. */
  supplier_key: string;
  payee: Payee | null;
  held_clp?: number;  // Sebastián's money already split to these orders: he is not asked for it again
  ordered_on: string;
  amount_clp: number;
  overdue_days: number;
  source: "pedido_pdf" | "anotado_a_mano";
  sin_venta: boolean;
  parts: HoyPart[];
}
export interface HoyGiro {
  folio: number | null;
  label: string;
  period: string | null;
  amount_clp: number;
  due_on: string;
  overdue_days: number;
  estimated: boolean;
  convenio: string | null;
}
export interface HoyDeben {
  kind: "factura" | "anticipo";
  invoice_id: string | null;
  invoice_version: number | null;
  label: string;
  amount_clp: number;
  due_on: string;
  overdue_days: number;
  case_id: string | null;
  source: "sii" | "oc";
  falta_factura: boolean;
  /** How much of this cobro to set aside for the IVA (its share of the sale's IVA a pagar); null when unknown. */
  apartar_iva?: number | null;
}
/** An advance already in the bank whose factura does not exist yet: a to-do, not a debt (not in `le_deben_total`). */
export interface HoyAnticipoRecibido {
  case_id: string;
  label: string;
  amount_clp: number;
  received_on: string;
}
export interface HoyFinding {
  rule: string;
  severity: "grave" | "alto" | "medio";
  title: string;
  why: string;
  count: number;
  amount_clp: number | null;
  route: "ventas" | "impuestos" | "movimientos";
  labels: string[];
}
export interface HoyData {
  today: string;
  sources: { key: "sii" | "banco" | "dhl"; connected: boolean; read_at: string | null }[];
  money: {
    series: { day: number; date: string; balance: number; confirmed: number }[];
    cells: { days: number; until: string; entra: number; sale: number; saldo: number }[];
    low: { amount_clp: number; on: string; day: number; recovers_on: string | null };
    events: { date: string; label: string; amount_clp: number; estimated: boolean; kind: string }[];
    meta: {
      month: string;
      meta_net: number;
      ganado_net: number;
      facturado_net: number;
      sin_facturar_net: number;
      pct: number;
      sales: { case_id: string; label: string; net: number; facturado_net: number }[];
      ganado_sin_facturar_total_net: number;
      en_negociacion_net: number;
      en_negociacion_count: number;
    };
    /** «Ganancia del mes»: the fichas of the sales won this month, summed (`ganancia_mes` in hoy.py). */
    ganancia: {
      ganancia_net: number;
      venta_net: number;
      pct: number;
      real_net: number;
      estimado_net: number;
      rows: { case_id: string; label: string; venta_net: number; costo_net: number; ganancia_net: number; kind: "real" | "estimado" }[];
      sin_costo: { case_id: string; label: string; venta_net: number }[];
    };
  };
  sebastian: {
    transferir: HoyTransfer[];
    transferir_total: number;
    capital: PronosticoData["capital"] & { estimated: true };
    /** The company's own account, for «Sebastián nos transfiere». */
    nosotros?: Payee | null;
  };
  tatiana: {
    giros: HoyGiro[];
    giros_total: number;
    giros_convenio_total: number;
    le_deben: HoyDeben[];
    le_deben_total: number;
    anticipos_recibidos?: HoyAnticipoRecibido[];
    por_emitir_count: number;
    next_f29: { date: string; amount_clp: number; estimated: boolean } | null;
  };
  contador: { controls: number; findings: HoyFinding[]; passed: string[]; checked_at: string | null };
  pending_count: number;
}

export const fetchFinanceHoy = () => fetchJsonGet<HoyData>(operatorApiUrl("/v2/workspace/finance/hoy"));

/** One month of `GET /v2/workspace/finance/iva` (CLP). `recorded` is what the owner typed of the F29. */
export interface TaxPeriodRecord {
  vat_debit: number | null;
  vat_credit: number | null;
  carried_credit: number | null;
  ppm_rate: number | null;
  ppm_amount: number | null;
  f29_total: number | null;
  paid_on: string | null;
  paid_amount: number | null;
  source: "estimado" | "f29";
  notes: string | null;
  version: number;
}

export interface IvaMonth {
  period: string; // "2026-11"
  vat_debit: number;
  vat_credit: number;
  difference: number;
  carried_credit: number;
  to_pay: number;
  leftover_credit: number;
  due_on: string;
  status: "pagado" | "por_pagar" | "vencido" | "a_favor";
  recorded: TaxPeriodRecord | null;
  official: TaxPeriodRecord | null;
}

/** A giro vigente: what the SII itself says is owed (read daily by the local robot; CLP). */
export interface IvaGiro {
  id: string;
  folio: number;
  period: string; // "2026-10"
  form: number;
  issued_on: string;
  due_on: string;
  balance: number;
  overdue: boolean;
}

export interface IvaData {
  today: string;
  months: IvaMonth[];
  giros: IvaGiro[];
}

export const fetchFinanceIva = () =>
  fetchJsonGet<IvaData>(operatorApiUrl("/v2/workspace/finance/iva"));

/** `GET /v2/workspace/finance/venta/{id}` and the rows of `/ventas` (whole CLP; null = not computable). */
export interface VentaTimelineStep { date: string; kind: string; label: string; estimated: boolean; amount: number | null }
export interface VentaCostLine {
  supplier: string; currency: string; total: number; neto: number; iva: number; paid_on: string | null; received_on: string | null;
  /** What the line is: pedido, compra, flete, din (customs), est_producto / est_import (the quote's estimate); absent from an older API. */
  kind?: "pedido" | "compra" | "flete" | "din" | "est_producto" | "est_import" | "factoring";
  /** What the line is, in words («pedido Proveedor Ficticio 9 · US$ 1.000,00 × $950,00»); absent from an older API. */
  source?: string;
  /** The dólar used for a foreign order the operator typed no pesos for. */
  fx?: { currency: string; rate: number; as_of: string; kind: "dolar_del_dia" | "estimado" } | null;
}
export interface VentaFicha {
  case_id: string;
  title: string;
  org_name: string | null;
  closed_on: string | null;
  /** «Marcar repartida»: the day the profit was shared out, else null. */
  distributed_on?: string | null;
  /** What each partner took that day, stored by the command; a later cost changes the ficha, not this. */
  distributed?: { sebastian: number | null; tatiana: number | null } | null;
  sale: { neto: number; iva: number; total: number } | null;
  cost: { kind: "real" | "estimado" | "mixto" | "sin_costo"; neto: number | null; iva: number | null; total: number | null; lines: VentaCostLine[] };
  iva_a_pagar_venta: number | null;
  renta: { rate: number | null; reserva: number };
  ganancia_real: number | null;
  split_pct: number;
  sebastian: { capital: number; capital_puesto: number; mitad: number; total: number } | null;
  tatiana: { mitad: number } | null;
  cobrado: number;
  por_cobrar: number | null;
  /** What its facturas add up to, with IVA (absent from an older API). */
  facturado?: number;
  /** «Anticipo recibido»: the advance paid with the OC before any factura (`set-case-advance-received`); null = none. */
  advance_received?: { on: string; clp: number } | null;
  timeline: VentaTimelineStep[];
  warnings: string[];
  /** «Monto según la OC»: the quote's net, the OC's net when it differs (null = the quote's), and the case version to edit at. */
  won_amount: { quoted_net: number | null; oc_net: number | null; case_version: number | null };
}

export interface VentasData { today: string; days: number; items: VentaFicha[] }

export const fetchFinanceVenta = (caseId: string) =>
  fetchJsonGet<VentaFicha>(operatorApiUrl(`/v2/workspace/finance/venta/${caseId}`));

/** `GET /v2/workspace/finance/reparto?month=YYYY-MM` (whole CLP). */
export interface RepartoData {
  month: string; // "2026-11"
  entro: number;
  iva: number;
  capital: number;
  reserva: number;
  ganancia: number;
  gastos: number;
  gastos_registrados: number;
  a_repartir: number;
  split_pct: number;
  sebastian: { capital: number; mitad: number; reembolso: number; total: number };
  /** The proven reading: only capital with proof counts as Sebastián's. `sebastian` above counts all the cost («si todo lo sin dato fuera suyo»). */
  probado?: { capital: number; capital_de_tatiana?: number; capital_sin_respaldo?: number; capital_estimado?: number; sebastian_antes?: number; sebastian_total: number; nota?: string };
  tatiana: { mitad: number; reembolso: number; total: number };
  ventas: Array<{ case_id: string; title: string; org_name: string | null; cost_kind: "real" | "estimado" | "mixto"; entro: number; ganancia: number }>;
  sin_ficha: Array<{ folio: number; case_id: string | null; paid_on: string; amount: number; reason: string }>;
  warnings: string[];
}

export const fetchFinanceReparto = (month?: string) =>
  fetchJsonGet<RepartoData>(operatorApiUrl("/v2/workspace/finance/reparto", month ? { month } : undefined));

export const fetchFinanceVentas = () =>
  fetchJsonGet<VentasData>(operatorApiUrl("/v2/workspace/finance/ventas"));

export const fetchFinanceResumen = () =>
  fetchJsonGet<ResumenData>(operatorApiUrl("/v2/workspace/finance/resumen"));

export const fetchFinanceMes = () =>
  fetchJsonGet<MesData>(operatorApiUrl("/v2/workspace/finance/mes"));

export const fetchFinanceExpenses = (month?: string) =>
  fetchJsonGet<ExpenseList>(operatorApiUrl("/v2/workspace/finance/expenses", month ? { month } : undefined));

export const fetchFinanceSupplierOrders = (opportunityId?: string) =>
  fetchJsonGet<SupplierOrderList>(
    operatorApiUrl("/v2/workspace/finance/supplier-orders", opportunityId ? { opportunity_id: opportunityId } : undefined)
  );

export const fetchFinanceSettings = () =>
  fetchJsonGet<FinanceSettings>(operatorApiUrl("/v2/workspace/finance/settings"));

// ── commands ──────────────────────────────────────────────────────────────────

export async function post(path: string, body: Record<string, unknown> | FormData, idempotencyKey: string): Promise<Record<string, unknown>> {
  const isForm = body instanceof FormData;
  const res = await fetch(operatorApiUrl(path), {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(isForm ? {} : { "Content-Type": "application/json" }),
      "Idempotency-Key": idempotencyKey,
    },
    body: isForm ? body : JSON.stringify({ note: FINANCE_NOTE, ...body }),
  });
  if (!res.ok) {
    notifyIfSessionRefused(res.status);
    const text = await res.text().catch(() => "");
    throw new OperatorApiError(text || res.statusText || `HTTP ${res.status}`, res.status);
  }
  return (await res.json()) as Record<string, unknown>;
}

export interface UpsertExpenseArgs {
  /** With `expense_id` (an edit) the API requires `expected_version`: the version the form was read at. */
  expense_id?: string;
  expected_version?: number;
  month: string;    // "2026-11-01"
  /** The real day (the API takes `month` from it); not in the future. */
  spent_on?: string;
  category: string;
  amount_clp: number;
  paid_by?: string | null;
  expense_notes?: string;
}

export interface ExpenseReceipt {
  expense_id: string;
  /** The row's version after the save. */
  version: number;
  /** Foreign-currency order saved without pesos: what the API converted to, and the dollar it used. */
  amount_clp?: number;
  fx?: { currency: string; rate: number; as_of: string; estimado: boolean } | null;
  [key: string]: unknown;
}

/**
 * One command whose key follows its content: the same path and body is the same save, so a second «Guardar»
 * after a lost answer replays instead of recording twice; a changed body (or a new save after the first
 * worked or was refused) gets a new key.
 */
export async function postOnce(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const intent = `${path}\n${JSON.stringify(body)}`;
  try {
    const done = await post(path, body, intentKey(intent));
    settleIntent([intent]);
    return done;
  } catch (err) {
    settleIntent([intent], err);
    throw err;
  }
}

export async function upsertExpense(args: UpsertExpenseArgs, idempotencyKey?: string): Promise<ExpenseReceipt> {
  const path = "/v2/commands/upsert-expense";
  const body = args as unknown as Record<string, unknown>;
  return (await (idempotencyKey ? post(path, body, idempotencyKey) : postOnce(path, body))) as ExpenseReceipt;
}

export interface ImportPurchasesResult {
  added: number;
  already_on_record: number;
  skipped: Array<{ line: number; external_ref: string; reason: string }>;
}

/** «Subir CSV de compras del SII»: one month's «Registro de Compras» detail (RCV_COMPRA_…), multipart. */
export async function importSiiPurchases(file: File, idempotencyKey = newCaseCommandKey()): Promise<ImportPurchasesResult> {
  if (file.size > 2 * 1024 * 1024) {
    throw new OperatorApiError(JSON.stringify({ detail: { code: "sii_file_too_large", message: "el archivo pesa más de 2 MiB" } }), 413);
  }
  const form = new FormData();
  form.append("file", file, file.name);
  return (await post("/v2/commands/import-sii-purchases", form, idempotencyKey)) as unknown as ImportPurchasesResult;
}

export interface UpsertSupplierOrderArgs {
  /** With `order_id` (an edit) the API requires `expected_version`: the version the form was read at. */
  order_id?: string;
  expected_version?: number;
  opportunity_id?: string;
  quote_id?: string;
  supplier_name: string;
  ordered_on: string;
  paid_on?: string;
  amount_original: number;
  currency?: string;
  amount_clp?: number;
  expected_arrival_on?: string;
  received_on?: string;
  order_notes?: string;
}

export interface SupplierOrderReceipt {
  order_id: string;
  /** The row's version after the save. */
  version: number;
  /** Foreign-currency order saved without pesos: what the API converted to, and the dollar it used. */
  amount_clp?: number;
  fx?: { currency: string; rate: number; as_of: string; estimado: boolean } | null;
  [key: string]: unknown;
}

export async function upsertSupplierOrder(args: UpsertSupplierOrderArgs, idempotencyKey?: string): Promise<SupplierOrderReceipt> {
  const path = "/v2/commands/upsert-supplier-order";
  const body = args as unknown as Record<string, unknown>;
  return (await (idempotencyKey ? post(path, body, idempotencyKey) : postOnce(path, body))) as SupplierOrderReceipt;
}

export interface SetMonthlyTargetArgs {
  month: string;              // "2026-11-01"
  sales_target_net: number;
  target_notes?: string;
}

export async function setMonthlyTarget(args: SetMonthlyTargetArgs, idempotencyKey = newCaseCommandKey()) {
  return post("/v2/commands/set-monthly-target", args as unknown as Record<string, unknown>, idempotencyKey);
}

export interface SetPartnerRuleArgs {
  valid_from: string;
  rule_name: string;
  arriendo_clp?: number;
  tasa_sebastian?: number;
  sueldo_tatiana?: number;
  arriendo_pct_empresa?: number;
  split_pct?: number;
  anticipo_min_net?: number;
  rule_notes?: string;
}

export async function setPartnerRule(args: SetPartnerRuleArgs, idempotencyKey = newCaseCommandKey()) {
  return post("/v2/commands/set-partner-rule", args as unknown as Record<string, unknown>, idempotencyKey);
}

/** Takes an expense out of the books (the row stays, with who, when and why). */
export async function removeExpense(args: { expense_id: string; expected_version: number; reason: string }, idempotencyKey = newCaseCommandKey()): Promise<ExpenseReceipt> {
  return (await post("/v2/commands/remove-expense", args, idempotencyKey)) as ExpenseReceipt;
}

export interface RecordTaxPeriodArgs {
  period: string; // "2026-11"
  /** With a month that already has a record the API requires the version the form was read at. */
  expected_version?: number;
  ppm_rate?: number;
  ppm_amount?: number;
  f29_total?: number;
  paid_on?: string;
  paid_amount?: number;
  tax_notes?: string;
}

/** «Registrar F29»: a month's PPM, F29 total and payment. */
export async function recordTaxPeriod(args: RecordTaxPeriodArgs, idempotencyKey = newCaseCommandKey()): Promise<{ version: number }> {
  return (await post("/v2/commands/record-tax-period", args as unknown as Record<string, unknown>, idempotencyKey)) as unknown as { version: number };
}

/** `GET /v2/workspace/finance/ocs`: each won case with its live client OC and supplier-order documents. */
export interface OcDocument { document_id: string; kind: "purchase_order" | "supplier_order"; document_number: string | null; original_filename: string; attached_at: string }
export type StepState = "hecho" | "parcial" | "siguiente" | "pendiente";
export interface VentaStep { key: string; label: string; state: StepState; note: string; date: string | null;
  /** The data to read this step from is missing: it is never the next step nor the «Falta». Absent from an older API. */
  sin_dato?: boolean }
export interface VentaFalta { step: string; text: string; action: "attach_oc" | "attach_supplier_order" | "go_hoy" | "mark_distributed" | null }
/** One won sale: its documents, the 7-step pipeline (`finance/ocs.py: pipeline`), the amount and what is left to do. */
export interface OcCase {
  opportunity_id: string; title: string; org_name: string | null; closed_on: string | null;
  purchase_orders: OcDocument[]; supplier_orders: OcDocument[];
  steps: VentaStep[]; falta: VentaFalta | null; terminada: boolean;
  /** «Marcar repartida»: the day the profit was shared out, else null. */
  distributed_on?: string | null;
  total_con_iva: number | null; ganancia_real: number | null; cost_kind: "real" | "estimado" | "mixto" | "sin_costo" | null;
  /** The ficha's «Monto según la OC»: quote net vs the OC's. */
  won_amount?: VentaFicha["won_amount"] | null;
  /** A won case with no amount at all (a historical-import quote with no «Monto según la OC» yet). */
  sin_monto?: boolean;
}
export const fetchFinanceOcs = () => fetchJsonGet<{ items: OcCase[]; totals?: { cedido_sin_liquidar?: { count: number; total: number } } }>(operatorApiUrl("/v2/workspace/finance/ocs"));

/** `GET /v2/workspace/finance/importaciones`: envíos (a DIN and its freight), their allocations and the estimate gap. */
export interface ImportAllocation { allocation_id: string; opportunity_id: string; title: string | null; share: number }
export interface ImportDocument {
  document_id: string; doc_type: number; supplier_name: string; folio: number; classification: string; issued_on: string;
  net_amount: number; vat_recoverable: number; total_amount: number;
  allocations: ImportAllocation[]; assigned_share: number;
}
export interface Envio {
  id: string;
  kind: "envio" | "flete_suelto" | "mercaderia";
  date: string;
  goods: number | null;
  landing: number;
  landing_pct: number | null;
  documents: ImportDocument[];
  cases: Array<{ opportunity_id: string; title: string; stage: string; sale_net: number | null }>;
  unassigned: number;
  estimate_missing: number;
  comparison: { estimated: number | null; real: number; difference: number | null; difference_pct: number | null } | null;
}
/** A purchase document the importer called «gasto»: it can be reclassified as goods. */
export interface GastoDocument { document_id: string; supplier_name: string; folio: number; issued_on: string; net_amount: number; total_amount: number }
export interface ImportacionesData { today: string; since: string; envios: Envio[]; unassigned_documents: number; gasto_documents: GastoDocument[] }

export const fetchFinanceImportaciones = () =>
  fetchJsonGet<ImportacionesData>(operatorApiUrl("/v2/workspace/finance/importaciones"));

/** «Asignar a ventas»: the cases (and the share of each) a purchase document paid for; replaces its live allocations. */
export async function allocatePurchase(
  args: { purchase_document_id: string; allocations: Array<{ opportunity_id: string; share: number }> },
  idempotencyKey = newCaseCommandKey(),
): Promise<Record<string, unknown>> {
  return post("/v2/commands/allocate-purchase", args as unknown as Record<string, unknown>, idempotencyKey);
}

export async function removePurchaseAllocation(
  args: { allocation_id: string; reason: string },
  idempotencyKey = newCaseCommandKey(),
): Promise<Record<string, unknown>> {
  return post("/v2/commands/remove-purchase-allocation", args as unknown as Record<string, unknown>, idempotencyKey);
}

/** «Monto según la OC»: the net a won case sold for (`null` clears it). `note` is the operator's reason. */
export async function setWonAmount(
  args: { opportunity_id: string; opportunity_version: number; won_net: number | null; note: string },
  idempotencyKey = newCaseCommandKey(),
): Promise<Record<string, unknown>> {
  return post("/v2/commands/set-won-amount", args as unknown as Record<string, unknown>, idempotencyKey);
}

/** «Marcar repartida»: the day a won sale's profit was shared out; null takes it back. */
export async function setCaseDistributed(
  args: { opportunity_id: string; opportunity_version: number; distributed_on: string | null },
  idempotencyKey = newCaseCommandKey(),
): Promise<Record<string, unknown>> {
  return post("/v2/commands/set-case-distributed", args as unknown as Record<string, unknown>, idempotencyKey);
}

/** «Anticipo recibido»: the day and amount (CLP with IVA) of the advance a client paid with the OC; both null takes it back. */
export async function setCaseAdvanceReceived(
  args: { opportunity_id: string; opportunity_version: number; advance_received_on: string | null; advance_received_clp: number | null },
  idempotencyKey = newCaseCommandKey(),
): Promise<Record<string, unknown>> {
  return post("/v2/commands/set-case-advance-received", args as unknown as Record<string, unknown>, idempotencyKey);
}

/** «No es gasto: es mercadería» and the reverse: a purchase document's class. */
export async function reclassifyPurchase(
  args: { purchase_document_id: string; classification: "gasto" | "mercaderia" | "flete" | "personal" | "nota_credito"; note?: string },
  idempotencyKey = newCaseCommandKey(),
): Promise<Record<string, unknown>> {
  return post("/v2/commands/reclassify-purchase", args as unknown as Record<string, unknown>, idempotencyKey);
}
