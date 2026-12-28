import { describe, expect, it } from "vitest";
import { plano, textoPlano } from "./plano";

describe("plano: words, not programmer text", () => {
  it("drops a file path and takes the bank's reference out of the text", () => {
    const r = plano("Cuenta A a Cuenta B, 23-dic, $1.000. ID TEF_IPE0000000000001. Archivo origenlab-sii/2026-12-24/banco_demo.json");
    expect(r.texto).toBe("Cuenta A a Cuenta B, 23-dic, $1.000.");
    expect(r.referencia).toBe("TEF_IPE0000000000001");
  });
  it("drops «(copia local)» and never prints «null»", () => {
    expect(textoPlano("anotado por Ana (copia local) el 24-12")).toBe("anotado por Ana el 24-12");
    expect(textoPlano("DIN · null")).toBe("DIN · sin dato");
  });
  it("leaves a plain sentence alone", () => {
    expect(plano("Gasto de oficina")).toEqual({ texto: "Gasto de oficina", referencia: null });
  });
  it("writes a date the way a person reads it", () => {
    expect(textoPlano("estimación anotada por Ana el 2026-12-28")).toBe("estimación anotada por Ana el 28 dic 2026");
    expect(textoPlano("folio 2026-13-45")).toBe("folio 2026-13-45"); // not a date: left alone
  });
});
