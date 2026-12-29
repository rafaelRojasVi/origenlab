import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import type { PanelSnapshot, Pagables } from "../snapshot/types";
import { fixtureSnapshot } from "../snapshot/fixture";
import { mensajeParaSebastian } from "./mensajeSebastian";
import { PorPagar } from "./PorPagar";

const vacio: Pagables = {
  items: [], total_con_iva: 0, n: 0, por_confirmar_fecha: [], por_confirmar_fecha_total: 0, nota: "",
  datos_de_pago: { nosotros: { id: "py0", details: "Cuenta ficticia nuestra", version: 1 }, proveedores: [{ supplier_key: "maker ficticio", proveedor: "Maker Ficticio", payee: null }] },
};
const con = (z: Partial<Pagables>): PanelSnapshot => {
  const S = structuredClone(fixtureSnapshot);
  S.pedidos.por_pagar = { ...S.pedidos.por_pagar, transferir: [], total: 0 }; // no unpaid order: the list `pagables` says is the whole truth
  return { ...S, pagables: { ...vacio, ...z } };
};
const montar = (S: PanelSnapshot) => render(<ComoPersona><PanelProvider initial={S}><PorPagar /></PanelProvider></ComoPersona>);

beforeEach(() => { window.scrollTo = vi.fn(); });

describe("«Hay que pagar ahora»", () => {
  it("with nothing unpaid it says so and keeps the door to the payment details of the suppliers", () => {
    montar(con({}));
    expect(screen.getByText("Nada por pagar hoy a proveedores.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nada por pagar hoy · ver datos de pago de los proveedores" }));
    const d = screen.getByRole("dialog", { name: "Datos de pago" });
    expect(within(d).getByText("Cuenta ficticia nuestra")).toBeInTheDocument();
    expect(within(d).getByText("Maker Ficticio")).toBeInTheDocument();
    expect(within(d).getByText("faltan los datos")).toBeInTheDocument();
    fireEvent.click(within(d).getAllByRole("button", { name: "Escribir" })[0]);
    expect(screen.getByLabelText(/Dónde se le paga a Maker Ficticio/)).toBeInTheDocument();
  });

  it("lists the unpaid purchase invoices of the SAME list the Registrar reads, and the message adds the imports with no day as «por confirmar fecha»", () => {
    const S = con({
      n: 1, total_con_iva: 30000,
      items: [{ id: "purchase_document:fl", tipo: "compra", proveedor: "Transporte Ficticio", descripcion: "flete folio 1", fecha: "2026-11-13", caso_id: null, cliente_corto: null, moneda: "CLP", monto_original: null, total_con_iva: 50000, pagado_clp: 20000, falta_clp: 30000, supplier_order_id: null, purchase_document_id: "fl", pagado_por: null, fuente: "x" }],
      por_confirmar_fecha: [{ texto: "Flete y aduana del envío «Maker Ficticio»", monto: 640000, base: "neto", estimado: true, minimo: false, evento: "sf01", nota: null },
        { texto: "IVA de importación del envío «Maker Ficticio»", monto: 190000, base: "con IVA", estimado: true, minimo: true, evento: "sf02", nota: null }],
      por_confirmar_fecha_total: 830000,
    });
    montar(S);
    expect(screen.getByText("Transporte Ficticio")).toBeInTheDocument();
    expect(screen.getByText(/no tiene fecha/)).toBeInTheDocument();
    const texto = mensajeParaSebastian(S)!;
    expect(texto).toContain("• Transporte Ficticio, flete folio 1: $30.000");
    expect(texto).toContain("Por confirmar fecha");
    expect(texto).toContain("• Flete y aduana del envío «Maker Ficticio»: ≈ $640.000 neto");
    expect(texto).toContain("• IVA de importación del envío «Maker Ficticio»: mínimo $190.000 con IVA");
    expect(screen.getByRole("button", { name: "Copiar para Sebastián" })).toBeEnabled();
  });

  it("copies nothing when there is nothing to ask and nothing coming", () => {
    expect(mensajeParaSebastian(con({}))).toBeNull();
    montar(con({}));
    expect(screen.getByRole("button", { name: "Copiar para Sebastián" })).toBeDisabled();
  });
});
