import "@testing-library/jest-dom";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../useResource";
import { FinanceSettingsPanel } from "./DatosPage";

// Every value below is invented; the repository is public.
afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("Regla de socios percentages", () => {
  it("shows a stored 0.57 as 57, not 56.99999999999999", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      monthly_target: { net: 6_000_000, notes: null, month: null, is_default: true },
      partner_rule: { rule_name: "actual_50_50", arriendo_clp: 0, tasa_sebastian: 0.07, sueldo_tatiana: 0, arriendo_pct_empresa: 0.57, split_pct: 0.29, valid_from: "2026-01-01", notes: null },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))));
    render(<FinanceSettingsPanel />);
    await waitFor(() => expect(screen.getByLabelText(/Empresa cubre arriendo/)).toHaveValue(57));
    expect(screen.getByLabelText(/Split %/)).toHaveValue(29);
    expect(screen.getByLabelText(/Tasa Sebastián/)).toHaveValue(7);
  });
});
