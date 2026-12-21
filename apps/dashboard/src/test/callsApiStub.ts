/** Shared fetch stub for the «Llamadas» tests: invented organisations only (public repository). */
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { createElement } from "react";
import type { AuthSessionState } from "../api/authClient";
import { AuthSessionContext } from "../context/AuthSessionContext";
import { vi } from "vitest";
import type { QueueItem } from "../crm/calls/callsApi";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const F1 = "11111111-1111-4111-8111-111111111111";
export const F2 = "22222222-2222-4222-8222-222222222222";
export const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

export const queueItem = (over: Partial<QueueItem> = {}): QueueItem => ({
  finding_id: F1, organization_id: null, name: "Instituto Ficticio de Aguas", segment: "agua_ambiente",
  place: "Comuna Ficticia, Región Ficticia", fit: "alta", reason: "Laboratorio · ISO 17025", phone: "+56900000001",
  phone_source: "Registro Ficticio", phone_verified: true, is_lab: true, last_call: null, next_at: null, ...over,
});

export const COUNTS = { vencidas: 2, hoy: 1, llamables: 734, llamables_alta: 248, sin_telefono: 2111, sin_telefono_alta: 877 };

export const FUNNEL = {
  calls: 4, reached: 2, conversations: 1, interested: 1, quotes: 0, won: 0,
  per_day: [{ day: "2026-12-20", calls: 7 }],
  per_operator: [{ operator: "Operador Ficticio", operator_id: "op-otro", calls: 4 }, { operator: "Ventas", operator_id: "op-sales", calls: 3 }],
  no_interesa_reasons: { ya_tiene_proveedor: 1 },
};

export interface Call { method: string; path: string; body: Record<string, unknown> | null; key: string | null }

export function stubApi(
  routes: Record<string, unknown>,
  onPost: (path: string, body: Record<string, unknown>) => Response = () => json({ ok: true }),
): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, path: u.pathname + u.search, body, key: headers["Idempotency-Key"] ?? null });
    if (method === "POST") return Promise.resolve(onPost(u.pathname, body ?? {}));
    const hit = routes[u.pathname];
    return Promise.resolve(hit === undefined ? json({}, 404) : json(typeof hit === "function" ? hit(u) : hit));
  }));
  return calls;
}


export const SALES: AuthSessionState = {
  kind: "signed_in", method: "google_profile",
  operator: { operatorId: "op-sales", email: "ventas@example.invalid", displayName: "Ventas", role: "sales" },
  caseCommandsEnabled: true, crmAuthoringEnabled: true,
};

export const VIEWER: AuthSessionState = { ...SALES, operator: { ...SALES.operator, operatorId: "op-viewer", role: "viewer" } } as AuthSessionState;

export function renderAs(node: ReactNode, session: AuthSessionState = SALES) {
  return render(createElement(AuthSessionContext.Provider, { value: { session, signOut: async () => true } }, node));
}
