/**
 * The panel snapshot comes from ONE place: `GET /v2/workspace/finance/panel`. `loadPanelSnapshot()` resolves to the typed
 * snapshot or throws (the store shows the dashboard's own error state with «Reintentar»). Fields the API cannot know come
 * as `null` with a `falta` text and are shown as «sin dato»: nothing here turns a null into 0.
 */
import { fetchJsonGet, operatorApiUrl } from "../../../../api/operatorClient";
import type { PanelSnapshot } from "./types";

const REQUIRED_KEYS = ["meta", "socios", "ventas", "financiamientos", "movimientos", "facturas", "impuestos", "pedidos", "salidas", "calendario", "pendientes", "reparto"] as const;

/** The eleven blocks must be there; a block the API leaves out would crash a tab, so it is an error instead. */
export function snapshotFromApi(raw: unknown): PanelSnapshot {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const missing = REQUIRED_KEYS.filter((k) => !o || o[k] === undefined || o[k] === null);
  if (!o || missing.length || !Array.isArray(o.ventas) || !Array.isArray(o.pendientes)) {
    throw new Error(`La respuesta del panel está incompleta${missing.length ? ` (falta ${missing.join(", ")})` : ""}.`);
  }
  return raw as PanelSnapshot;
}

export async function loadPanelSnapshot(): Promise<PanelSnapshot> {
  return snapshotFromApi(await fetchJsonGet<unknown>(operatorApiUrl("/v2/workspace/finance/panel")));
}
