import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GastoRow } from "./gastosApi";
import { PaymentSheet } from "./PaymentSheet";

const row = (id: string, order: string, total: number, over: Partial<GastoRow> = {}): GastoRow => ({
  id, kind: "caso", date: "2026-12-01", supplier: "Proveedor Demo", description: `Pedido ${id}`, currency: "CLP", neto: null, exento: null, iva: null, total, amount_kind: "documento",
  case: null, paid_by: null, paid_on: null, paid: null, estado: "sin_fecha_de_pago", group: "caso", estimado: false, version: 1, source: "pedido",
  refs: { supplier_order_id: order, purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null }, allocated_clp: 0, pending_clp: total, documents: [], ...over,
});
const a = row("a", "oa", 400000);
const b = row("b", "ob", 300000);

describe("PaymentSheet", () => {
  it("one row: the whole remaining amount is offered and saves one line with the day typed day-first", () => {
    const onSave = vi.fn();
    render(<PaymentSheet today="2026-12-14" first={a} rows={[a, b]} busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/Fecha del pago/), { target: { value: "10-12-2026" } });
    fireEvent.change(screen.getByLabelText("Quién pagó"), { target: { value: "tatiana" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar pago" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ paid_on: "2026-12-10", paid_by: "tatiana", lines: [{ subject_kind: "supplier_order", subject_id: "oa", amount_clp: 400000 }] }));
  });
  it("one transfer over two rows: Guardar waits until the lines add up to the transfer", () => {
    const onSave = vi.fn();
    render(<PaymentSheet today="2026-12-14" first={a} rows={[a, b]} busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/Monto del pago/), { target: { value: "616.420" } });
    fireEvent.change(document.getElementById("pay-more") as HTMLSelectElement, { target: { value: "b" } });
    const save = screen.getByRole("button", { name: "Guardar pago" }) as HTMLButtonElement;
    const boxes = screen.getAllByPlaceholderText("Monto");
    fireEvent.change(boxes[0], { target: { value: "400.000" } });
    fireEvent.change(boxes[1], { target: { value: "200.000" } });
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/faltan.*16\.420/)).toBeTruthy();
    fireEvent.change(boxes[1], { target: { value: "216.420" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(onSave.mock.calls[0][0].lines.map((l: { amount_clp: number }) => l.amount_clp)).toEqual([400000, 216420]);
  });
  it("refuses a payment bigger than what the row still needs, and an ambiguous amount", () => {
    render(<PaymentSheet today="2026-12-14" first={row("c", "oc", 100000, { pagado_clp: 40000 })} rows={[]} busy={false} error={null} onClose={() => {}} onSave={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Monto del pago/), { target: { value: "80.000" } });
    expect(screen.getByRole("alert").textContent).toMatch(/pasa de lo que falta/);
    expect((screen.getByRole("button", { name: "Guardar pago" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Monto del pago/), { target: { value: "60,000" } });
    expect(screen.getByText(/Usa punto para los miles/)).toBeTruthy();
  });
});
