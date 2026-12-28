import { describe, expect, it } from "vitest";
import { rutaAlCerrarVenta } from "./volver";

const cambio = (de: string, a: string) => { window.location.hash = a; window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: `http://x/${de}`, newURL: `http://x/${a}` })); };

describe("rutaAlCerrarVenta", () => {
  it("goes back to the screen the sale was opened from", () => {
    cambio("#/finanzas-nuevo/ventas", "#/finanzas-nuevo/resumen");
    cambio("#/finanzas-nuevo/resumen", "#/finanzas-nuevo/ventas/caso-1");
    expect(rutaAlCerrarVenta("#/finanzas-nuevo/ventas")).toBe("#/finanzas-nuevo/resumen");
  });
  it("skips another sale's address when one sale opens from another", () => {
    cambio("#/finanzas-nuevo/ventas/caso-1", "#/finanzas-nuevo/ventas/caso-2");
    expect(rutaAlCerrarVenta("#/finanzas-nuevo/ventas")).toBe("#/finanzas-nuevo/resumen");
  });
});
