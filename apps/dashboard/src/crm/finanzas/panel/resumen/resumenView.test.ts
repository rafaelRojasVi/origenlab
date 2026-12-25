import { describe, expect, it } from "vitest";
import { formularioInicial, registrar } from "../registrar/modelo";
import { alertas, casoUuid, confirmarTraspasos, propuestas, quien, quienConfirma, ventasAbiertas } from "./resumenView";
import { snapshotDePrueba } from "./prueba";

const sp = (t: string | undefined) => t?.replace(/\u00a0/g, " "); // the money format keeps «$» and the number together with a no-break space

describe("quienConfirma: the other partner", () => {
  it("Sebastián's entrega is confirmed by Tatiana; an adelanto and a devolución by Sebastián", () => {
    expect(quienConfirma({ tipo: "entrega" })).toBe("Tatiana");
    expect(quienConfirma({ tipo: "retiro" })).toBe("Sebastián");
    expect(quienConfirma({ tipo: "te_volvio" })).toBe("Sebastián");
  });
});

describe("confirmarTraspasos", () => {
  it("moves the amount from «por confirmar» to «confirmado» without changing the totals, and leaves the input alone", () => {
    const S = snapshotDePrueba();
    const before = structuredClone(S);
    const out = confirmarTraspasos(S, ["m3"]);
    expect(S).toEqual(before);
    const a = out.socios.tatiana.adelanto_tomado;
    expect([a.clp, a.por_confirmar, a.confirmado]).toEqual([240000, 0, 240000]);
    expect(out.socios.sebastian.capital_puesto.por_confirmar).toBe(520000);
    expect(out.movimientos.socios.find((x) => x.id === "m3")).toMatchObject({ estado: "confirmada", confirmado: true, confirmado_el: "2026-12-25" });
    expect(out.movimientos.resumen).toMatchObject({ n_por_confirmar: 1, n_confirmados: 3 });
  });

  it("confirms several at once and ignores a transfer that is already confirmed", () => {
    const S = snapshotDePrueba();
    const out = confirmarTraspasos(S, ["m3", "m4", "m1"]);
    expect(out.socios.sebastian.capital_puesto).toMatchObject({ por_confirmar: 0, confirmado: 2320000, clp: 2320000 });
    expect(out.movimientos.resumen).toMatchObject({ n_por_confirmar: 0, n_confirmados: 4 });
    expect(confirmarTraspasos(out, ["m3"])).toBe(out);
  });
});

describe("propuestas", () => {
  it("lists blocking registrations first, then transfers, invoices to issue and missing receipts", () => {
    const L = propuestas(snapshotDePrueba(), new Set());
    expect(L.map((p) => p.id)).toEqual(["pen-p2", "tr-m4", "tr-m3", "fa-V3", "comp", "pen-p1"]);
    expect(sp(L[1].antes + L[1].negrita + L[1].despues)).toBe("Entrega: Sebastián puso $ 520.000 el 21 dic. ¿Tatiana lo confirma?");
    expect(L[0].accion).toEqual({ tipo: "anotar", preset: { tipo: "impuesto", periodo: "2026-11" } });
    expect(L[5].accion).toMatchObject({ tipo: "ir", tab: "ventas", id: "00000000-0000-4000-8000-000000000003" });
  });

  it("leaves hidden ones out and drops the tax registration once the ledger holds it", () => {
    const S = snapshotDePrueba();
    expect(propuestas(S, new Set(["tr-m4", "comp"])).map((p) => p.id)).not.toContain("tr-m4");
    S.movimientos.caja.push({ ...S.movimientos.caja[0], nuevo: true, kind: "impuesto" } as (typeof S.movimientos.caja)[number]);
    expect(propuestas(S, new Set()).map((p) => p.id)).not.toContain("pen-p2");
  });

  it("does not propose what does not change the figures, nor money that is already settled", () => {
    const S = snapshotDePrueba();
    S.pendientes = [{ id: "x", tipo: "dato", texto: "Dato suelto", caso: null, fuente: "", bloquea_cifras: false }];
    S.movimientos.socios.forEach((x) => (x.comprobante = true));
    S.movimientos.socios = confirmarTraspasos(S, ["m3", "m4"]).movimientos.socios;
    S.facturas.por_emitir = [];
    expect(propuestas(S, new Set())).toEqual([]);
  });
});

describe("alertas", () => {
  it("says what Sebastián has to put, with the month and the part that has no day yet", () => {
    const a = alertas(snapshotDePrueba()).find((x) => x.id === "aporte");
    expect(sp(a?.texto)).toBe("Sebastián tiene que poner ≈ $ 520.000 en enero para las importaciones + ≈ $ 190.000 sin día todavía");
    expect(a?.sub).toContain("Incluye el IVA de importación");
    expect(a?.destino).toBe("ventas");
  });

  it("shows at most four, and nothing for a company account that stays above zero", () => {
    const S = snapshotDePrueba();
    S.calendario.primer_deficit = { fecha: "2027-01-05", monto: -100000 };
    S.calendario.eventos.push({ ...S.calendario.eventos[1], id: "c", tipo: "cuota_convenio_tgr", fecha: "2026-12-30" });
    S.calendario.atrasados.push({ ...S.calendario.atrasados[0], tipo: "factoring_vence", texto: "Vence la factura 104" });
    const A = alertas(S);
    expect(A).toHaveLength(4);
    expect(A[0].id).toBe("deficit");
    expect(alertas(snapshotDePrueba()).some((x) => x.id === "deficit")).toBe(false);
  });
});

describe("a proposal leaves once its registration is saved", () => {
  it("the F29 proposal is gone after the registrar saves an impuesto, and back when that is undone", () => {
    const S = snapshotDePrueba();
    const hay = (X: typeof S) => propuestas(X, new Set()).some((p) => /F29/.test(p.despues));
    expect(hay(S)).toBe(true);
    const N = registrar(S, { ...formularioInicial(S, "impuesto", { tipo: "impuesto" }, "tatiana"), monto: 77000 });
    expect(hay(N)).toBe(false);
    expect(hay(S)).toBe(true); // `registrar` never touches the snapshot it is given: undo restores it as it was
  });
});

describe("small rules", () => {
  it("opens the F29 of the month named in a tax proposal", () => {
    const f29 = propuestas(snapshotDePrueba(), new Set()).find((p) => p.id === "pen-p2");
    expect(f29?.accion).toMatchObject({ tipo: "anotar", preset: { tipo: "impuesto", periodo: "2026-11" } });
  });
  it("lists the open sales", () => {
    expect(ventasAbiertas(snapshotDePrueba())).toHaveLength(3);
  });
  it("finds a sale by short id or UUID, and cleans the client", () => {
    const S = snapshotDePrueba();
    expect(casoUuid(S, "V2")).toBe(S.ventas[1].caso_id);
    expect(casoUuid(S, "nope")).toBeNull();
    expect(quien("Laboratorio Ficticio (particular)")).toBe("Laboratorio Ficticio");
  });
});
