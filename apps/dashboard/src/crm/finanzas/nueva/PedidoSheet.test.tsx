import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fxReceiptText, PedidoSheet } from "./PedidoSheet";
import { purchasesSummary, salesSummary } from "./SiiUpload";

describe("PedidoSheet", () => {
  it("sends a real order for the picked sale, day-first date read, amount in pesos", () => {
    const onSave = vi.fn();
    render(<PedidoSheet today="2026-12-15" init={{ caseId: "case-1", amountClp: 800000 }} cases={[{ id: "case-1", label: "Venta de prueba" }]} busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/Proveedor/), { target: { value: "Proveedor Ficticio" } });
    fireEvent.change(screen.getByLabelText(/Fecha del pedido/), { target: { value: "10-12-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar pedido" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ supplier_name: "Proveedor Ficticio", ordered_on: "2026-12-10", amount_original: 800000, currency: "CLP", opportunity_id: "case-1" }));
  });
  it("refuses a future order date", () => {
    render(<PedidoSheet today="2026-12-15" cases={[]} busy={false} error={null} onClose={() => {}} onSave={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Fecha del pedido/), { target: { value: "20-12-2026" } });
    expect(screen.getAllByText("La fecha no puede ser futura.").length).toBeGreaterThan(0);
  });
});

describe("PedidoSheet in dollars", () => {
  it("takes cents and sends no pesos: the API converts and says which dollar it used", () => {
    const onSave = vi.fn();
    render(<PedidoSheet today="2026-12-15" cases={[]} busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Moneda"), { target: { value: "USD" } });
    fireEvent.change(screen.getByLabelText(/Proveedor/), { target: { value: "Proveedor Ficticio" } });
    fireEvent.change(screen.getByLabelText(/Monto en USD/), { target: { value: "250,50" } });
    expect(screen.getByText(/último dólar guardado/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar pedido" }));
    expect(onSave.mock.calls[0][0]).toMatchObject({ currency: "USD", amount_original: 250.5 });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty("amount_clp");
  });
  it("says what the API converted to, and with which dollar", () => {
    expect(fxReceiptText({ amount_clp: 237975, fx: { currency: "USD", rate: 950, as_of: "2026-12-14", estimado: true } })).toBe("Pedido en USD: $237.975 con el valor USD de $950,00 del 14-12-2026 (estimado hasta que se pague).");
    expect(fxReceiptText({ amount_clp: 5 })).toBeNull();
  });
});

describe("SII upload summaries", () => {
  it("counts files together and names why rows were left out", () => {
    expect(salesSummary([{ imported: 2, already_on_record: 1, attached_to_case: 1, without_organization: 0, skipped_types: {} }, { imported: 3, already_on_record: 0, attached_to_case: 0, without_organization: 0, skipped_types: {} }])).toBe("5 facturas nuevas · 1 ya estaban · 1 asignadas a su venta");
    expect(purchasesSummary([{ added: 4, already_on_record: 2, skipped: [{ line: 3, external_ref: "x", reason: "nota_de_credito" }] }])).toBe("4 agregadas · 2 ya estaban · 1 omitidas (notas de crédito)");
  });
});
