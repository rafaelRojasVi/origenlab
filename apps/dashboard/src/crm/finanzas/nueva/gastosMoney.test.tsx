import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PaidOnCell } from "./PaidOnCell";
import { invoiceState } from "./FacturasVenta";

describe("PaidOnCell", () => {
  it("reads «falta dato» when empty and saves the picked day", () => {
    const onChange = vi.fn();
    render(<PaidOnCell value={null} editable max="2026-12-14" label="Compra Demo" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Poner fecha de pago, Compra Demo" }));
    fireEvent.change(screen.getByLabelText("Pagado el, Compra Demo"), { target: { value: "2026-12-10" } });
    expect(onChange).toHaveBeenCalledWith("2026-12-10");
  });
  it("clears the day, and a row that cannot be edited has no control", () => {
    const onChange = vi.fn();
    const { rerender } = render(<PaidOnCell value="2026-12-01" editable max="2026-12-14" label="X" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Pagado el, X"), { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith(null);
    rerender(<PaidOnCell value={null} editable={false} max="2026-12-14" label="X" onChange={onChange} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("invoiceState", () => {
  it("separates por cobrar, parcial, pagada and nota de crédito", () => {
    const p = [{ id: "p", paid_on: "2026-12-02", amount_clp: 100 }];
    expect(invoiceState({ doc_type: 33, total: 100, cobrado: 0, payments: [] }).text).toBe("por cobrar");
    expect(invoiceState({ doc_type: 33, total: 100, cobrado: 40, payments: p }).text).toMatch(/^cobrado/);
    expect(invoiceState({ doc_type: 33, total: 100, cobrado: 100, payments: p }).tone).toBe("good");
    expect(invoiceState({ doc_type: 61, total: -100, cobrado: 0, payments: [] }).text).toBe("devuelve plata");
  });
});
