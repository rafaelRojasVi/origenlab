import { describe, expect, it } from "vitest";
import { avisoFecha, formatoMonto, leerEntero, leerMonto } from "./monto";

const clp = (t: string, o = {}) => leerMonto(t, o);
describe("leerMonto: pesos", () => {
  it.each([["1.500.000", 1500000], ["1500000", 1500000], ["$ 1.500.000 CLP", 1500000], [" 2468135 ", 2468135], ["999.999.999.999", 999999999999]])("«%s» → %d", (t, v) => {
    expect(clp(t)).toMatchObject({ valor: v, error: null });
  });
  it("12,5 is refused, never 125", () => expect(clp("12,5")).toMatchObject({ valor: null, error: "Los pesos no llevan decimales" }));
  it.each(["1.5", "1.50", "15.5", "1.500.00", "12.34.5"])("«%s» is ambiguous, never 15", (t) => expect(clp(t)).toMatchObject({ valor: null, error: "¿Quisiste decir 1.500 o 15? Escribe el monto completo" }));
  it("a minus sign is refused unless the field allows it", () => {
    expect(clp("-5000")).toMatchObject({ valor: null, error: "El monto va sin signo; para una salida elige el tipo de movimiento" });
    expect(clp("-5.000", { negativo: true })).toMatchObject({ valor: -5000, error: null });
  });
  it("more than 12 digits is refused", () => expect(clp("1.000.000.000.000")).toMatchObject({ valor: null, error: "El monto tiene demasiados dígitos (máximo 12)" }));
  it("letters are refused", () => expect(clp("12abc")).toMatchObject({ valor: null }));
  it("empty is not an error; zero is, unless it means something", () => {
    expect(clp("  ")).toMatchObject({ valor: null, vacio: true, error: null });
    expect(clp("0")).toMatchObject({ valor: null, error: "El monto debe ser mayor que cero" });
    expect(clp("0", { cero: true })).toMatchObject({ valor: 0, error: null });
  });
});
describe("leerMonto: dollars and euros", () => {
  it("5.776,91 → 5776.91", () => expect(leerMonto("5.776,91", { decimales: 2 })).toMatchObject({ valor: 5776.91, texto: "5.776,91" }));
  it("5776,9 and 5776.91 are read, 3 decimals refused", () => {
    expect(leerMonto("5776,9", { decimales: 2 }).valor).toBe(5776.9);
    expect(leerMonto("5776.91", { decimales: 2 }).valor).toBe(5776.91);
    expect(leerMonto("1,234", { decimales: 2 })).toMatchObject({ valor: null, error: "Máximo dos decimales" });
  });
  it("a trailing comma is kept while typing", () => expect(leerMonto("5776,", { decimales: 2 }).texto).toBe("5.776,"));
});
describe("formatoMonto / leerEntero / avisoFecha", () => {
  it("shows thousands separators", () => { expect(formatoMonto(2468135)).toBe("2.468.135"); expect(formatoMonto(0)).toBe(""); expect(formatoMonto(5776.91, 2)).toBe("5.776,91"); });
  it("cuotas are whole numbers from 1 to 48", () => {
    expect(leerEntero("12", 1, 48)).toEqual({ valor: 12, error: null });
    expect(leerEntero("-3", 1, 48).error).toBe("Escribe un número entero entre 1 y 48");
    expect(leerEntero("9999", 1, 48).valor).toBeNull();
    expect(leerEntero("2,5", 1, 48).valor).toBeNull();
  });
  it("odd dates ask «¿Seguro?» in words", () => {
    const hoy = "2026-12-28";
    expect(avisoFecha("2026-12-20", hoy)).toBeNull();
    expect(avisoFecha("2027-03-05", hoy)).toBe("¿Seguro? 5 de marzo de 2027");
    expect(avisoFecha("2025-12-31", hoy)).toBeNull();
    expect(avisoFecha("2024-12-31", hoy)).toBe("¿Seguro? 31 de diciembre de 2024");
    expect(avisoFecha("2027-02-25", hoy)).toBeNull(); // 59 days
  });
});
