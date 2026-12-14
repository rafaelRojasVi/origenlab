import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TransferSheet, amountEcho } from "./TransferSheet";

describe("TransferSheet", () => {
  it("echoes the pesos it understood and refuses decimals", () => {
    expect(amountEcho("1.250.000").echo).toBe("Son $ 1.250.000");
    expect(amountEcho("1250000,50").error).toMatch(/enteros/);
    expect(amountEcho("").value).toBeNull();
    expect(amountEcho("250,000")).toMatchObject({ value: null, error: expect.stringMatching(/250\.000/) });
    expect(amountEcho("250000000").error).toMatch(/revisa los ceros/);
    expect(amountEcho("250,5").error).toMatch(/enteros/);
  });
  it("blocks Guardar on an ambiguous amount", () => {
    const onSave = vi.fn();
    render(<TransferSheet mode="entrega" today="2026-12-14" busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/Monto en pesos/), { target: { value: "250,000" } });
    expect((screen.getByRole("button", { name: "Guardar" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Usa punto para los miles/)).toBeTruthy();
  });
  it("saves an entrega with the typed whole pesos, and not before they are valid", () => {
    const onSave = vi.fn();
    render(<TransferSheet mode="entrega" today="2026-12-14" busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    const save = screen.getByRole("button", { name: "Guardar" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Monto en pesos/), { target: { value: "250.000" } });
    expect(screen.getByText(/Son \$\s250\.000/)).toBeTruthy();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount_clp: 250000, direction: "in", partner: "sebastian", transferred_on: "2026-12-14" }));
  });
  it("a payment goes out", () => {
    const onSave = vi.fn();
    render(<TransferSheet mode="pago" today="2026-12-14" busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/Monto en pesos/), { target: { value: "25000" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ direction: "out", amount_clp: 25000 }));
  });
  it("types the day first; a false or future day blocks Guardar and says so", () => {
    render(<TransferSheet mode="entrega" today="2026-12-14" busy={false} error={null} onClose={() => {}} onSave={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Monto en pesos/), { target: { value: "1000" } });
    const save = screen.getByRole("button", { name: "Guardar" }) as HTMLButtonElement;
    const date = screen.getByLabelText(/Fecha/) as HTMLInputElement;
    expect(date.value).toBe("14-12-2026");
    fireEvent.change(date, { target: { value: "31-02-2026" } });
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/Escribe un día real/)).toBeTruthy();
    expect(date.value).toBe("31-02-2026");
    fireEvent.change(date, { target: { value: "20-12-2026" } });
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/no puede ser futura/)).toBeTruthy();
    fireEvent.change(date, { target: { value: "10-12-26" } });
    expect(save.disabled).toBe(false);
  });
  it("after a stale save the new version is used and what was typed stays", () => {
    const onSave = vi.fn();
    const t = (version: number) => ({ id: "t1", kind: "entrega", partner: "sebastian", direction: "in", date: "2026-12-01", amount_clp: 100000, paid_to: "empresa", notes: null, version, registered_by: { id: "u", name: "A" }, confirmed: null, status: "por_confirmar", removed: null, allocated_clp: 0, por_separar_clp: 100000, allocations: [], documents: [] }) as never;
    const { rerender } = render(<TransferSheet mode="entrega" today="2026-12-14" existing={t(1)} busy={false} error={null} onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/Monto en pesos/), { target: { value: "120.000" } });
    rerender(<TransferSheet mode="entrega" today="2026-12-14" existing={t(2)} busy={false} error="Otra persona cambió esta fila" onClose={() => {}} onSave={onSave} />);
    expect((screen.getByLabelText(/Monto en pesos/) as HTMLInputElement).value).toBe("120.000");
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount_clp: 120000, expected_version: 2 }));
  });
});
