import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TransferSheet, amountEcho } from "./TransferSheet";

describe("TransferSheet", () => {
  it("echoes the pesos it understood and refuses decimals", () => {
    expect(amountEcho("1.250.000").echo).toBe("Son $ 1.250.000");
    expect(amountEcho("1250000,50").error).toMatch(/enteros/);
    expect(amountEcho("").value).toBeNull();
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
});
