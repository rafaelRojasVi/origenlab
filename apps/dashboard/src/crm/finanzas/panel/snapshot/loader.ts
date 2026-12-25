/**
 * Where the panel snapshot comes from, behind one function. `loadPanelSnapshot()` resolves to the
 * typed snapshot or `null` (no source answered): the section then shows its own empty state and
 * never crashes.
 *   1. development only: the script `/__fin-local/data.js` (a git-ignored symlink in `public/` to the
 *      local prototype data) defines `window.FIN`;
 *   2. later: `GET /v2/workspace/finance/panel` (`fetchPanelSnapshot`).
 */
import { fetchJsonGet, operatorApiUrl } from "../../../../api/operatorClient";
import type { PanelSnapshot } from "./types";

export const LOCAL_SCRIPT = "/__fin-local/data.js";
const SCRIPT_TIMEOUT_MS = 4000;

const REQUIRED_KEYS = ["meta", "socios", "ventas", "financiamientos", "movimientos", "facturas", "impuestos", "calendario", "pendientes"] as const;

/**
 * A `window.FIN`-shaped object → an independent typed snapshot, or `null` when a top-level block is missing.
 * shortcut: only the nine top-level blocks are checked, not every field; upgrade to a schema check when the
 * API endpoint serves the snapshot (it will own the shape).
 */
export function snapshotFromFin(raw: unknown): PanelSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!REQUIRED_KEYS.every((k) => o[k] !== undefined && o[k] !== null)) return null;
  if (!Array.isArray(o.ventas) || !Array.isArray(o.pendientes)) return null;
  return JSON.parse(JSON.stringify(raw)) as PanelSnapshot;
}

/**
 * shortcut: the endpoint does not exist yet, so this call answers 404 → `null`, and the dashboard proxy's
 * allowlist has no entry for it either. Upgrade when the API serves `GET /v2/workspace/finance/panel`:
 * add the path to `apps/dashboard-proxy/src/allowlist.ts` and make this the first source.
 */
export async function fetchPanelSnapshot(): Promise<PanelSnapshot | null> {
  try {
    return snapshotFromFin(await fetchJsonGet<unknown>(operatorApiUrl("/v2/workspace/finance/panel")));
  } catch {
    return null;
  }
}

function runScript(src: string): Promise<void> {
  return new Promise((resolve) => {
    const el = document.createElement("script");
    const done = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, SCRIPT_TIMEOUT_MS);
    el.src = src;
    el.async = true;
    el.onload = done;
    el.onerror = done;
    document.head.appendChild(el);
  });
}

declare global {
  interface Window {
    FIN?: unknown;
  }
}

/** `localScript: null` skips source 1 (tests; any build that is not development). */
export async function loadPanelSnapshot(options: { localScript?: string | null } = {}): Promise<PanelSnapshot | null> {
  const localScript = options.localScript === undefined ? (import.meta.env.DEV ? LOCAL_SCRIPT : null) : options.localScript;
  if (localScript) {
    if (window.FIN === undefined) await runScript(localScript);
    const local = snapshotFromFin(window.FIN);
    if (local) return local;
  }
  return fetchPanelSnapshot();
}
