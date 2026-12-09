import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { Toaster } from "../ui";
import type { OpportunityCardData } from "../crmTypes";
import { PaymentTermsSelect } from "./PaymentTermsSelect";

// Every value below is invented; the repository is public.
const CASE = "11111111-1111-4111-8111-111111111111";
const session = {
  kind: "signed_in", method: "google_profile", caseCommandsEnabled: true, crmAuthoringEnabled: true,
  operator: { operatorId: "op-1", email: "ventas@example.cl", displayName: "Vendedora Ficticia", role: "sales" },
} as const;
const card = (over: Partial<OpportunityCardData> = {}) =>
  ({ opportunity_id: CASE, version: 5, stage: "won", closed_at: "2026-12-01T12:00:00Z", payment_terms: null, expected_delivery_on: null, ...over }) as OpportunityCardData;

function stubPost() {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    posts.push({ path: new URL(url, "http://localhost").pathname, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return Promise.resolve(new Response(JSON.stringify({
      command: "set_case_payment_terms", opportunity_id: CASE, opportunity_version: 6, payment_terms: "anticipo_50_entrega",
      expected_delivery_on: "2026-12-20", created: [], event_ids: ["e1"], replayed: false,
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
  }));
  return posts;
}

afterEach(() => vi.unstubAllGlobals());

describe("PaymentTermsSelect", () => {
  it("offers the three terms in Spanish with the default selected when the case has none", () => {
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><PaymentTermsSelect card={card()} onChanged={vi.fn()} /></AuthSessionContext.Provider>);
    const select = screen.getByRole("combobox", { name: "Condición de pago" });
    expect(select).toHaveValue("anticipo_50_factura_30");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "100 % a 30 días de la factura",
      "50 % anticipo + 50 % a 30 días de la factura",
      "50 % anticipo + 50 % contra entrega",
    ]);
    expect(screen.queryByRole("button", { name: "Guardar condición de pago" })).toBeNull();
  });

  it("posts the term and the delivery day with the case version when saved", async () => {
    const posts = stubPost();
    const onChanged = vi.fn();
    render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><PaymentTermsSelect card={card()} onChanged={onChanged} /><Toaster /></AuthSessionContext.Provider>);
    fireEvent.change(screen.getByRole("combobox", { name: "Condición de pago" }), { target: { value: "anticipo_50_entrega" } });
    fireEvent.change(screen.getByLabelText("Entrega estimada"), { target: { value: "2026-12-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar condición de pago" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(posts).toHaveLength(1);
    expect(posts[0].path).toBe("/v2/commands/set-case-payment-terms");
    expect(posts[0].body).toMatchObject({
      opportunity_id: CASE, opportunity_version: 5, payment_terms: "anticipo_50_entrega", expected_delivery_on: "2026-12-20",
    });
  });
});
