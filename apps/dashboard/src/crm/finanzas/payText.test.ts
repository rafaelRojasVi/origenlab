import { describe, expect, it } from "vitest";
import type { HoyTransfer } from "./financeApi";
import { payText } from "./HoyColumns";

const part = (currency: string, amount_original: number, amount_clp: number, extra: object = {}) => ({ currency, amount_original, amount_clp, ...extra });
const order = (supplier: string, amount_clp: number, parts: object[]) => ({ supplier, amount_clp, parts }) as unknown as HoyTransfer;

describe("the message for whoever pays the suppliers", () => {
  it("lists each order in its own currency and splits the total", () => {
    const text = payText([
      order("Proveedor Demo Inc.", 300000, [part("USD", 100.5, 100000), part("USD", 200, 200000)]),
      order("Importadora Ficticia", 50000, [part("CLP", 50000, 50000)]),
    ], 350000);
    expect(text.split("\n")).toEqual([
      "Pedidos a proveedores por pagar:",
      "• Proveedor Demo Inc.: USD 300,50 (≈ $ 300.000)",
      "• Importadora Ficticia: $ 50.000",
      "Total: USD 300,50 + $ 50.000 en pesos (≈ $ 350.000 con IVA; los pesos de moneda extranjera son estimados)",
    ]);
  });
  it("a partly paid foreign order asks only for what is left", () => {
    expect(payText([order("Proveedor Demo Inc.", 50000, [part("USD", 100, 50000, { total_clp: 100000, paid_clp: 50000 })])], 50000)).toContain("USD 50,00");
  });
});
