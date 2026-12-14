import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../../useResource";
import { RegistroPanel } from "./RegistroPanel";
import { F29Sheet } from "./F29Sheet";
import type { IvaMonth } from "../financeApi";

const ev = (n: number) => ({ at: `2026-12-${String(10 + (n % 10)).padStart(2, "0")}T10:00:00Z`, who: "Operador", what: "Editó un gasto", event_type: "expense.updated", subject: { kind: "expense", id: `e${n}` }, changes: [], reason: null });
afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("Registro pages through every event", () => {
  it("asks for the next page with an offset and counts from the API's total", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url); urls.push(u);
      const off = Number(new URL(u, "http://x").searchParams.get("offset") ?? 0);
      const items = off === 0 ? Array.from({ length: 3 }, (_, i) => ev(i)) : Array.from({ length: 2 }, (_, i) => ev(10 + i));
      return Promise.resolve(new Response(JSON.stringify({ items, total: 5, offset: off, has_more: off === 0 }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    render(<RegistroPanel onClose={() => {}} />);
    expect(await screen.findByText(/3 de 5 movimientos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ver más \(2 más antiguos\)/ }));
    await waitFor(() => expect(screen.getByText(/5 de 5 movimientos/)).toBeInTheDocument());
    expect(urls.some((u) => u.includes("offset=3"))).toBe(true);
  });
});

describe("F29 sheet", () => {
  it("refuses an empty save", () => {
    render(<F29Sheet month={{ period: "2026-11", to_pay: 0, recorded: null } as unknown as IvaMonth} today="2026-12-15" onClose={() => {}} onSaved={() => {}} />);
    expect((screen.getByRole("button", { name: "Guardar F29" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Escribe al menos el total del F29/)).toBeInTheDocument();
  });
});
