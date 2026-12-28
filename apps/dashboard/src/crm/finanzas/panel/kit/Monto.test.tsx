import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Monto, moneyText } from "./Monto";

describe("Monto", () => {
  it("formats with the dashboard formatter and the IVA base", () => {
    expect(moneyText(1234567, { base: "neto" })).toBe("$\u00a01.234.567 neto");
    expect(moneyText(1234567, { base: "con_iva" })).toBe("$\u00a01.234.567 con IVA");
  });
  it("names a tax line as the tax, never «con IVA»", () => {
    expect(moneyText(190000, { base: "iva" })).toBe("$\u00a0190.000 de IVA");
    expect(moneyText(1250, { base: "ppm" })).toBe("$\u00a01.250 de PPM");
    expect(moneyText(111111, { base: "pagado" })).toBe("$\u00a0111.111 pagado");
  });
  it("marks an estimate with ≈ and negatives with −", () => {
    expect(moneyText(-5000, { estimado: true })).toBe("≈ −$\u00a05.000");
  });
  it("says «sin dato» for an unknown amount", () => {
    expect(moneyText(null, { estimado: true, base: "neto" })).toBe("sin dato");
  });
  it("renders the text", () => {
    render(<Monto clp={260000} estimado base="neto" />);
    expect(screen.getByText("≈ $ 260.000 neto")).toBeInTheDocument();
  });
});
