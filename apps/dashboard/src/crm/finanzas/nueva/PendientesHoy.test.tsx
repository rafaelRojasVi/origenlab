import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HoyData } from "../financeApi";
import { SebastianColumn } from "../HoyColumns";
import { TatianaStrip } from "./MiPlataTiles";
import type { MiPlata } from "./plataApi";

const data = {
  transferir: [{ id: "t1", supplier: "Proveedor Ficticio", ordered_on: "2026-12-01", overdue_days: 13, amount_clp: 500000, source: "pedido_pdf", sin_venta: false,
    parts: [{ order_id: "ord-1", case_id: "c1", label: "Venta de prueba", amount_clp: 500000 }] }],
  transferir_total: 500000, capital: { amount: 8000000, needed_by: null, low_on: null, recovers_on: null },
} as unknown as HoyData["sebastian"];

describe("supplier orders to pay", () => {
  it("offers «Registrar pago» on the order, with no transfer order and no capital figure about Sebastián", () => {
    const navigate = vi.fn();
    render(<SebastianColumn data={data} today="2026-12-14" navigate={navigate} />);
    expect(screen.queryByText(/Transferir/)).toBeNull();
    expect(screen.queryByText(/Capital que sigue fuera/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Registrar pago" }));
    expect(navigate).toHaveBeenCalledWith("fin-gastos", "ord-1");
  });
});

describe("what a negative means", () => {
  it("says it in one sentence and links to the rows without a payer", () => {
    const onFalta = vi.fn();
    render(<TatianaStrip data={{ tatiana: { corresponde: -1500000, retiros: 0, queda: -1500000 } } as unknown as MiPlata} onFalta={onFalta} />);
    expect(screen.getByText(/no es plata que ella deba/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Asignar las compras sin dato" }));
    expect(onFalta).toHaveBeenCalled();
  });
});
