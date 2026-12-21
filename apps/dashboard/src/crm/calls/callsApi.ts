/**
 * «Llamadas», «Buscar teléfono» and «Embudo»: the reads (`/v2/prospect-calls/*`, the API's
 * `prospect_findings/calls.py`) and the words the screens use for their values. The one write,
 * `logCall`, lives in `prospectApi.ts` with the other prospect commands.
 */
import { fetchJsonGet, operatorApiUrl } from "../../api/operatorClient";

export const QUEUE_PAGE = 50;

export interface QueueItem {
  finding_id: string;
  organization_id: string | null;
  name: string;
  segment: string | null;
  place: string | null;
  fit: "alta" | "media" | "baja" | null;
  reason: string;
  phone: string;
  /** The page it was read on (a URL), a registry's name, or `sin_fuente` («verificar»). */
  phone_source: string;
  phone_verified: boolean;
  is_lab: boolean;
  last_call: { outcome: string; at: string } | null;
  next_at: string | null;
}

export interface QueueCounts {
  vencidas: number;
  hoy: number;
  llamables: number;
  llamables_alta: number;
  sin_telefono: number;
  sin_telefono_alta: number;
}

export interface CallQueue {
  items: QueueItem[];
  counts: QueueCounts;
  /** The page was full before Bajas: there may be more, even when `items` came back empty. */
  has_more: boolean;
}

export interface NoPhoneItem {
  finding_id: string;
  name: string;
  segment: string | null;
  place: string | null;
  why: string;
  website: string | null;
  proposed_phone: string | null;
  proposed_source: string | null;
}

export interface Funnel {
  calls: number;
  reached: number;
  conversations: number;
  interested: number;
  quotes: number;
  won: number;
  per_day: { day: string; calls: number }[];
  per_operator: { operator: string; operator_id: string | null; calls: number }[];
  no_interesa_reasons: Record<string, number>;
}

// Blocked rows are dropped after the LIMIT, so a page may come back short: the next page starts at
// offset + QUEUE_PAGE, never offset + items.length.
export const fetchCallQueue = (segment: string | null, offset = 0, limit = QUEUE_PAGE) =>
  fetchJsonGet<CallQueue>(operatorApiUrl("/v2/prospect-calls/queue", {
    limit: String(limit), offset: String(offset), ...(segment ? { segment } : {}) }));

export const fetchNoPhone = (offset = 0) =>
  fetchJsonGet<{ total: number; items: NoPhoneItem[] }>(operatorApiUrl("/v2/prospect-calls/no-phone", {
    limit: String(QUEUE_PAGE), offset: String(offset) }));

/** `days = 0` is today only (Santiago). */
export const fetchFunnel = (days = 30) => fetchJsonGet<Funnel>(operatorApiUrl("/v2/prospect-calls/funnel", { days: String(days) }));

/** The segments in the owner's order (2026-12-20): water and chemistry first, labs above all. */
export const SEGMENTS: [string, string][] = [
  ["agua_ambiente", "Agua / ambiente"],
  ["industria_quimica_farma", "Química / farma"],
  ["alimentos_agro", "Alimentos / agro"],
  ["pesca_acuicultura", "Pesca / acuicultura"],
  ["clinico", "Clínico"],
  ["mineria", "Minería"],
  ["investigacion_universidad", "Universidad"],
  ["apr_cooperativa", "APR / cooperativa"],
  ["otro", "Otro"],
];
export const segmentLabel = (s: string | null) => SEGMENTS.find(([k]) => k === s)?.[1] ?? "Otro";

export const FIT_LABEL: Record<string, string> = { alta: "Encaje alta", media: "Encaje media", baja: "Encaje baja" };

/** UI label → `buyer_role` (owner: the five roles of a lab purchase). */
export const BUYER_ROLES: [string, string][] = [
  ["end_user", "Usuario del equipo"],
  ["technical", "Jefe/a de laboratorio"],
  ["purchasing", "Compras"],
  ["finance", "Finanzas"],
  ["approver", "Quién decide"],
];

export const CALL_REASONS: [string, string][] = [
  ["no_compra_equipos", "No compra equipos"],
  ["ya_tiene_proveedor", "Ya tiene proveedor"],
  ["sin_presupuesto", "Sin presupuesto"],
  ["otro", "Otro"],
];

export const QUALIFICATION_KEYS: [string, string][] = [
  ["necesidad", "Necesidad"],
  ["quien_decide", "Quién decide"],
  ["presupuesto_ciclo", "Presupuesto y su ciclo"],
  ["plazo", "Plazo"],
];
export const QUALIFICATION_VALUES: [string, string][] = [["si", "Sí"], ["parcial", "Parcial"], ["no", "No"], ["nose", "No sé"]];
export const qualificationValueLabel = (v: string) => QUALIFICATION_VALUES.find(([k]) => k === v)?.[1] ?? v;

export type Qualification = Record<string, { valor: string; nota: string }>;

/** A phone's source as the caller reads it: a link's host, a registry's name, or «verificar». */
export function phoneSourceLabel(source: string): { text: string; href: string | null; verify: boolean } {
  if (!source || source === "sin_fuente") return { text: "sin fuente · verificar al llamar", href: null, verify: true };
  if (/^https:\/\//i.test(source)) {
    try {
      return { text: new URL(source).hostname.replace(/^www\./, ""), href: source, verify: false };
    } catch {
      return { text: source, href: null, verify: false };
    }
  }
  return { text: source, href: null, verify: false };
}
