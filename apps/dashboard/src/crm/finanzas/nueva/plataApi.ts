/**
 * Client for «Finanzas desde cero» · Mi plata: one read (`/finance/mi-plata`) and the partner-transfer
 * commands. The shapes are the API contract (plans/finanzas-20261214/07-contrato-api.md); money is whole pesos.
 */
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import { newCaseCommandKey } from "../../caseCommands";
import { post, postOnce } from "../financeApi";

export type Partner = "sebastian" | "tatiana" | "empresa";
export type TransferKind = "entrega" | "te_volvio" | "retiro" | "aporte";
export type TransferStatus = "por_confirmar" | "confirmada" | "quitada";
export interface Person { id: string; name: string }

export interface FinDocument {
  id: string; kind: string; filename: string; content_type: string; byte_size: number; attached_at: string; attached_by: string;
  /** The row this file hangs on: the link is asked for with THIS pair, never with the row the file is shown under. Absent on a file not read back yet or a case document (own link). */
  subject_kind?: string; subject_id?: string;
}
export interface AllocationTarget { kind: string; id: string | null; label: string }
export interface Allocation { id: string; amount_clp: number; note: string | null; target: AllocationTarget }

export interface Transfer {
  id: string; kind: TransferKind; partner: Partner; direction: "in" | "out"; date: string; amount_clp: number;
  paid_to: "empresa" | "proveedor"; notes: string | null; version: number;
  registered_by: Person; confirmed: { at: string; by: Person } | null; status: TransferStatus;
  removed: { at: string; by: Person | string; reason: string } | null;
  allocated_clp: number; por_separar_clp: number; allocations: Allocation[]; documents: FinDocument[];
  /** false: listed but in no figure, either dated before the start day or marked as settling older accounts (`antes_del_inicio`). Absent on a row not yet read back. */
  cuenta?: boolean; antes_del_inicio?: boolean;
}

export interface MiPlata {
  today: string;
  /** The day the partners' accounts start (the first rule's day): earlier transfers are listed but not counted. Null with no rule, or on a month read. */
  desde?: string | null;
  figures: { entregado: number; separado: number; por_separar: number; te_volvio: number };
  por_confirmar: { entregas: { count: number; clp: number }; pagos: { count: number; clp: number } };
  falta_entregar: {
    estimado: boolean; cobrado_clp: number; capital: number; antes_de_gastos_y_ppm: number; despues_de_gastos: number;
    reembolso: number; te_volvio: number; falta_antes: number; falta_despues: number; gastos_clp: number; ppm_clp: number;
    warnings: string[]; sin_ficha: unknown[];
    /** The calculation, line by line, written by the API: the screen prints it and does not repeat the rule. */
    steps?: Array<{ key: string; label: string; amount_clp: number }>;
    /** Backend round 8: the capital split by how well it is backed, and the two results. A number, or an object carrying `falta_despues`. Absent from an older API. */
    capital_probado?: number; capital_de_tatiana?: number; capital_sin_respaldo?: number; capital_estimado?: number;
    probado?: number | { falta_despues?: number; total?: number }; si_todo_fuera_suyo?: number | { falta_despues?: number; total?: number };
  };
  tatiana: { corresponde: number; retiros: number; queda: number };
  alerts: Array<{ kind: string; allocation_id: string; transfer_id: string; amount_clp: number; expense_id: string | null; label: string }>;
  transfers: Transfer[];
  por_caso: Array<{ case_id: string; title: string; org_name: string | null; compra_clp: number | null; cobrado_clp: number; gastado_clp: number; devuelto_estimado_clp: number }>;
}

/** `GET finance/separar-candidatos`: the purchases that still need money, one entry per purchase. */
export const fetchSepararCandidatos = () => fetchJsonGet<{ rows: import("./separar").Candidate[] }>(operatorApiUrl("/v2/workspace/finance/separar-candidatos"));
export const fetchMiPlata = () => fetchJsonGet<MiPlata>(operatorApiUrl("/v2/workspace/finance/mi-plata"));

export interface UpsertTransferArgs {
  transfer_id?: string; expected_version?: number;
  partner: Partner; direction: "in" | "out"; transferred_on: string; amount_clp: number;
  paid_to?: "empresa" | "proveedor"; transfer_notes?: string; note: string;
  /** true: settles accounts from before the start (in Caja, not in Mi plata); omitted on an edit keeps what is stored. */
  before_start?: boolean;
}
export interface TransferReceipt { transfer_id: string; version: number; replayed?: boolean }

const run = async <T>(path: string, body: Record<string, unknown>, key: string): Promise<T> => (await post(path, body, key)) as T;

export const upsertTransfer = (a: UpsertTransferArgs, key?: string) =>
  (key ? run<TransferReceipt>("/v2/commands/upsert-partner-transfer", { ...a }, key) : postOnce("/v2/commands/upsert-partner-transfer", { ...a }) as unknown as Promise<TransferReceipt>);
export interface UpsertSupplierPayeeArgs { supplier_key: string; details: string; expected_version?: number; note: string }
/** Save where to pay a supplier (or «nosotros»), or edit it at the version read. */
export const upsertSupplierPayee = (a: UpsertSupplierPayeeArgs, key = newCaseCommandKey()) =>
  run<{ payee_id: string; version: number }>("/v2/commands/upsert-supplier-payee", { ...a }, key);
export interface PayOrdersArgs { order_ids: string[]; paid_to: "empresa" | "proveedor"; transferred_on: string; amount_clp: number; transfer_notes?: string; note: string }
/** Sebastián paid a group of orders: his entrega, split over them, and (paid to the supplier) the orders marked paid by him. */
export const payOrdersByPartner = (a: PayOrdersArgs, key = newCaseCommandKey()) =>
  run<TransferReceipt & { orders: unknown[] }>("/v2/commands/pay-orders-by-partner", { ...a }, key);
export const confirmTransfer = (id: string, version: number, note: string, key = newCaseCommandKey()) =>
  run<TransferReceipt>("/v2/commands/confirm-partner-transfer", { transfer_id: id, expected_version: version, note }, key);
export const removeTransfer = (id: string, version: number, reason: string, key = newCaseCommandKey()) =>
  run<TransferReceipt>("/v2/commands/remove-partner-transfer", { transfer_id: id, expected_version: version, reason, note: reason }, key);
export const restoreTransfer = (id: string, version: number, note: string, key = newCaseCommandKey()) =>
  run<TransferReceipt>("/v2/commands/restore-partner-transfer", { transfer_id: id, expected_version: version, note }, key);

export interface AllocationLine {
  amount_clp: number; supplier_order_id?: string; expense_id?: string; purchase_document_id?: string; opportunity_id?: string;
  is_retiro?: boolean; note?: string;
}
export const allocateTransfer = (id: string, version: number, allocations: AllocationLine[], note: string, key = newCaseCommandKey()) =>
  run<{ transfer_id: string; version: number; allocated_clp: number; unallocated_clp: number }>(
    "/v2/commands/allocate-partner-transfer", { transfer_id: id, expected_version: version, allocations, note }, key);

export interface CajaItem { date: string; kind: string; label: string; entra: number; sale: number; saldo: number; link: { kind: string; id: string } | null; fecha_estimada: boolean }
export interface Caja { desde: string; saldo_inicial: number; items: CajaItem[]; saldo: number; por_pagar: number; falta: number }
/** «Caja»: the cash ledger since `desde`, listed by the API from what is registered. */
export const fetchCaja = (desde: string, saldoInicial: number) =>
  fetchJsonGet<Caja>(operatorApiUrl("/v2/workspace/finance/caja", { desde, saldo_inicial: String(saldoInicial) }));
