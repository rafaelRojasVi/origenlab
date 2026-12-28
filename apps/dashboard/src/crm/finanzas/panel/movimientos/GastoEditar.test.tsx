import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GastoRow } from "../../nueva/gastosApi";
import type { Ctx } from "../shell/acciones";
import { PanelProvider } from "../shell/store";
import { loadPanelSnapshot } from "../snapshot/loader";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ComoPersona } from "../shell/personaPrueba";
import { GastoEditar } from "./GastoEditar";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
afterEach(cleanup);

/** A fictional honorarios expense as the read gives it now: category, withholding and «sin IVA» travel on the row. */
const fila = { id: "expense_id:ex-1", kind: "empresa", date: "2026-12-05", description: "Diseño del logo", total: 100_000, paid_by: "tatiana", version: 4, refs: { expense_id: "ex-1", purchase_document_ids: [] },
  categoria: "honorarios", retencion_clp: 13_750, sin_iva: true } as unknown as GastoRow;

describe("Editar un gasto de la empresa", () => {
  it("loads the category, the withholding and «sin IVA» of the row and sends them back when only the amount changes", async () => {
    vi.mocked(loadPanelSnapshot).mockReset().mockResolvedValue(structuredClone(fixtureSnapshot));
    const send = vi.fn(async () => ({ version: 5 }));
    const ctx: Ctx = { send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined };
    render(<ComoPersona><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}><GastoEditar r={fila} onClose={() => undefined} /></PanelProvider></ComoPersona>);
    expect(screen.getByLabelText("Retención de la boleta")).toHaveValue("13.750");
    expect(screen.queryByText(/no se lee aquí/)).toBeNull(); // the category is known: no warning that it would become «Otros»
    fireEvent.change(screen.getByLabelText("Monto bruto de la boleta"), { target: { value: "120000" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith("/v2/commands/upsert-expense", expect.objectContaining({ expense_id: "ex-1", expected_version: 4, category: "honorarios", amount_clp: 120_000, retencion_clp: 13_750, sin_iva: true }));
  });
});
