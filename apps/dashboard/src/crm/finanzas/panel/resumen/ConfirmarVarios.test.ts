import { describe, expect, it } from "vitest";
import { cuantos, etiquetaConfirmar } from "./ConfirmarVarios";

const f = (...tipos: string[]) => tipos.map((tipo) => ({ tipo })) as never;

describe("the one «Confirmar…» label", () => {
  it("names only the kinds that are there, in the word-list words", () => {
    expect(etiquetaConfirmar(f("entrega", "entrega", "entrega"))).toBe("Confirmar 3 entregas");
    expect(etiquetaConfirmar(f("entrega", "te_volvio"))).toBe("Confirmar 1 entrega y 1 devolución");
    expect(cuantos(f("retiro", "entrega", "te_volvio", "te_volvio"))).toBe("1 entrega, 2 devoluciones y 1 adelanto");
  });
});
