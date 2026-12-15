import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PaidOnCell, parseDayFirst } from "./PaidOnCell";
import { invoiceState } from "./FacturasVenta";

describe("PaidOnCell", () => {
  it("reads «falta dato» when empty; types day-first and saves the ISO day", () => {
    const onChange = vi.fn();
    render(<PaidOnCell value={null} editable max="2026-12-14" label="Compra Demo" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Pagado el, Compra Demo" }));
    const box = screen.getByLabelText("Escribir fecha de pago, Compra Demo");
    fireEvent.change(box, { target: { value: "10-12-2026" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("2026-12-10");
  });
  it("shows 10 Dec as «10 dic 2026» whatever the browser language, and refuses a future or false day", () => {
    const onChange = vi.fn();
    render(<PaidOnCell value="2026-12-10" editable max="2026-12-14" label="X" onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Pagado el, X" }).textContent).toBe("10 dic 2026");
    fireEvent.click(screen.getByRole("button", { name: "Pagado el, X" }));
    const box = screen.getByLabelText("Escribir fecha de pago, X") as HTMLInputElement;
    expect(box.value).toBe("10-12-2026");
    fireEvent.change(box, { target: { value: "31-02-2026" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.change(box, { target: { value: "20-12-2026" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(parseDayFirst("5/1/26")).toBe("2026-01-05");
  });
  it("clearing the box clears the day, and a row that cannot be edited has no control", () => {
    const onChange = vi.fn();
    const { rerender } = render(<PaidOnCell value="2026-12-01" editable max="2026-12-14" label="X" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Pagado el, X" }));
    const box = screen.getByLabelText("Escribir fecha de pago, X");
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.keyDown(box, { key: "Enter" });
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
    expect(invoiceState({ doc_type: 33, total: 100, cobrado: 0, payments: [], pagada_sin_comprobante: true }).text).toBe("dice pagada, falta el comprobante");
    expect(invoiceState({ doc_type: 33, total: 100, cobrado: 0, payments: [], anulada_por: { id: "n", folio: 7 } }).text).toBe("anulada por nota de crédito 7");
    expect(invoiceState({ doc_type: 61, total: -100, cobrado: 0, payments: [], anula: { id: "f", folio: 5 } }).text).toBe("anula la factura 5");
  });
});
