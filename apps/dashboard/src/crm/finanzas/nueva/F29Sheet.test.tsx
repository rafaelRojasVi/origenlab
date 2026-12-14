import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IvaMonth } from "../financeApi";
import { F29Sheet } from "./F29Sheet";

const month = { period: "2026-11", to_pay: 500_000, recorded: null } as unknown as IvaMonth;
afterEach(() => vi.unstubAllGlobals());

describe("F29Sheet", () => {
  it("records the F29 with the paid day read day-first, and refuses a day without an amount", async () => {
    const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      posts.push({ path: new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://x").pathname, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      return Promise.resolve(new Response(JSON.stringify({ version: 1 }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    const onSaved = vi.fn();
    render(<F29Sheet month={month} today="2026-12-15" onClose={() => {}} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Total del F29/), { target: { value: "1.230.701" } });
    fireEvent.change(screen.getByLabelText("Pagado el"), { target: { value: "20-11-2026" } });
    expect(await screen.findByText(/el día y el monto pagado, o ninguno/)).toBeInTheDocument();
    expect((screen.getByRole("button", { name: "Guardar F29" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Monto pagado/), { target: { value: "1.230.701" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar F29" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(posts[0]).toMatchObject({ path: "/v2/commands/record-tax-period", body: { period: "2026-11", f29_total: 1230701, paid_on: "2026-11-20", paid_amount: 1230701 } });
  });
});
