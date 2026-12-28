import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { Cliente, nombreCliente, nombreDeCaso, nombreVenta, razonDeVenta, ventaDeFactura, ventaPorCaso } from "./cliente";

const datos = (): PanelSnapshot => {
  const S = structuredClone(fixtureSnapshot);
  S.facturas.ventas.find((f) => f.folio === 104)!.cliente = "Razón Demo Limitada"; // the name on the invoice of sale V4 («Cliente Demo S.A.»)
  return S;
};

describe("one name per client", () => {
  it("shows the short name alone when the invoice carries the same name, whatever its capitals, accents or legal suffix", () => {
    expect(nombreCliente("Golden Ejemplo S.A.", "GOLDEN EJEMPLO S.A.").razon).toBeNull();
    expect(nombreCliente("Agrícola Demo", "AGRICOLA DEMO LIMITADA").razon).toBeNull();
    expect(nombreCliente("Lab Demo", null).texto).toBe("Lab Demo");
  });

  it("writes «Corto (factura a nombre de Razón Social)» when they differ, and the search holds both", () => {
    const n = nombreCliente("demo.cl", "SERVICIOS DEMO Y CIA LIMITADA");
    expect(n.texto).toBe("demo.cl (factura a nombre de SERVICIOS DEMO Y CIA LIMITADA)");
    expect(n.buscar).toContain("demo.cl");
    expect(n.buscar).toContain("SERVICIOS DEMO");
    render(<Cliente n={n} />);
    expect(screen.getByText("demo.cl")).toBeInTheDocument();
    expect(screen.getByText(/factura a nombre de SERVICIOS DEMO/)).toBeInTheDocument();
  });

  it("gives a sale the name on its invoice (found by the invoice's folio) and on its cession", () => {
    const S = datos();
    const v4 = S.ventas.find((v) => v.id === "V4")!;
    expect(razonDeVenta(S, v4)).toBe("Razón Demo Limitada");
    expect(nombreVenta(S, v4).texto).toBe("Cliente Demo S.A. (factura a nombre de Razón Demo Limitada)");
    expect(nombreDeCaso(S, "V4").texto).toBe(nombreVenta(S, v4).texto);
    expect(nombreDeCaso(S, "no-existe", "Nombre suelto").texto).toBe("Nombre suelto");
  });

  it("finds a sale by id, or by its short name when only one sale has it (the real read names invoices and purchases by the short name)", () => {
    const S = datos();
    expect(ventaPorCaso(S, "V1")?.id).toBe("V1");
    expect(ventaPorCaso(S, "Laboratorio Ficticio")?.id).toBe("V2");
    S.ventas[0].cliente = "Laboratorio Ficticio"; // two sales share the name: it names neither
    expect(ventaPorCaso(S, "Laboratorio Ficticio")).toBeNull();
    expect(ventaDeFactura(S, { folio: 104, caso: "Laboratorio Ficticio" })?.id).toBe("V4"); // the folio settles it
  });
});
