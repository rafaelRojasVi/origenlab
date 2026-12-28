import { describe, expect, it } from "vitest";
import { alertas, casoUuid, propuestas, quien, quienConfirma, ventasAbiertas } from "./resumenView";
import { snapshotDePrueba } from "./prueba";

const sp = (t: string | undefined) => t?.replace(/\u00a0/g, " "); // the money format keeps «$» and the number together with a no-break space

describe("quienConfirma: the other partner", () => {
  it("Sebastián's entrega is confirmed by Tatiana; an adelanto and a devolución by Sebastián", () => {
    expect(quienConfirma({ tipo: "entrega" })).toBe("Tatiana");
    expect(quienConfirma({ tipo: "retiro" })).toBe("Sebastián");
    expect(quienConfirma({ tipo: "te_volvio" })).toBe("Sebastián");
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

  it("proposes linking a sale's loose advance to its open invoice only when that invoice's balance can hold it", () => {
    const S = snapshotDePrueba();
    const i = S.ventas.findIndex((v) => v.facturas.some((f) => f.folio !== null && f.saldo > 0 && !f.cedida && v.por_cobrar_con_iva > 0));
    const f = S.ventas[i].facturas.find((x) => x.saldo > 0)!;
    S.ventas[i] = { ...S.ventas[i], anticipo: { on: "2026-12-02", clp: f.saldo } };
    const p = propuestas(S, new Set()).find((x) => x.id === `ant-${S.ventas[i].caso_id}`);
    expect(p?.accion).toEqual({ tipo: "ligar", casoId: S.ventas[i].caso_id, folio: f.folio });
    S.ventas[i] = { ...S.ventas[i], anticipo: { on: "2026-12-02", clp: f.saldo + 1 } }; // more than the invoice has left: the money is surely on it already
    expect(propuestas(S, new Set()).map((x) => x.id)).not.toContain(`ant-${S.ventas[i].caso_id}`);
  });

  it("leaves hidden ones out and drops the tax registration once the ledger holds it", () => {
    const S = snapshotDePrueba();
    expect(propuestas(S, new Set(["tr-m4", "comp"])).map((p) => p.id)).not.toContain("tr-m4");
    S.pendientes = S.pendientes.filter((p) => p.id !== "p2"); // the API drops the pending line once the F29 is registered
    expect(propuestas(S, new Set()).map((p) => p.id)).not.toContain("pen-p2");
  });

  it("does not propose what does not change the figures, nor money that is already settled", () => {
    const S = snapshotDePrueba();
    S.pendientes = [{ id: "x", tipo: "dato", texto: "Dato suelto", caso: null, fuente: "", bloquea_cifras: false }];
    S.movimientos.socios.forEach((x) => (x.comprobante = true));
    S.movimientos.socios = S.movimientos.socios.map((x) => ({ ...x, confirmado: true, estado: "confirmada" as const }));
    S.facturas.por_emitir = [];
    expect(propuestas(S, new Set())).toEqual([]);
  });
});

describe("alertas", () => {
  it("raises «plata de Sebastián en un gasto de la empresa» and «¿misma compra o compras distintas?» from what the read carries", () => {
    const S = snapshotDePrueba();
    S.movimientos.alertas = [{ id: "seba-1", tipo: "seba_en_gasto_empresa", monto: 40000, texto: "Software ficticio", explicacion: "plata que Sebastián entregó, repartida a un gasto de la empresa", gasto_id: "e1", traspaso_id: "t2", asignacion_id: "a1", fuente: "x" }];
    S.salidas.reviews = [{ order_id: "so-1", purchase_document_id: "pd-1", supplier: "Proveedor Demo", order_total: 3000000, document_total: 238000, folio: 77 }];
    const A = alertas(S);
    expect(sp(A.find((x) => x.id === "seba-gasto")?.sub)).toContain("Software ficticio: $ 40.000");
    expect(A.find((x) => x.id === "seba-gasto")?.destino).toBe("movimientos");
    const m = A.find((x) => x.id === "misma-compra")!;
    expect(m.texto).toBe("Una compra espera tu decisión: ¿misma compra o compras distintas?");
    expect(sp(m.sub)).toContain("Proveedor Demo: pedido de $ 3.000.000 y factura 77 de $ 238.000");
    expect(alertas(snapshotDePrueba()).some((x) => x.id === "seba-gasto" || x.id === "misma-compra")).toBe(false);
  });

  it("says what Sebastián has to put, with the month and the part that has no day yet", () => {
    const a = alertas(snapshotDePrueba()).find((x) => x.id === "aporte");
    expect(sp(a?.texto)).toBe("Sebastián tiene que poner ≈ $ 710.000 para las importaciones");
    expect(sp(a?.sub)).toContain("≈ $ 520.000 en enero y ≈ $ 190.000 sin día todavía");
    expect(a?.sub).toContain("Incluye el IVA de importación");
    expect(a?.destino).toBe("ventas");
  });

  it("shows at most seven, and nothing for a company account that stays above zero", () => {
    const S = snapshotDePrueba();
    S.calendario.primer_deficit = { fecha: "2027-01-05", monto: -100000 };
    S.calendario.eventos.push({ ...S.calendario.eventos[1], id: "c", tipo: "cuota_convenio_tgr", fecha: "2026-12-30" });
    S.calendario.atrasados.push({ ...S.calendario.atrasados[0], tipo: "factoring_vence", texto: "Vence la factura 104" });
    const A = alertas(S);
    expect(A.length).toBeLessThanOrEqual(7);
    expect(A.map((x) => x.id)).toEqual(expect.arrayContaining(["deficit", "cuota", "aporte", "factoring"]));
    expect(A[0].id).toBe("deficit");
    expect(alertas(snapshotDePrueba()).some((x) => x.id === "deficit")).toBe(false);
  });
});

describe("alertas de impuestos y de caja que antes no se veían", () => {
  it("shows the overdue giro with Tesorería's total and day, the giros nobody read, a convenio near lapse, the renta and the year end", () => {
    const S = snapshotDePrueba();
    S.impuestos.giro_sin_convenio = { folio: 9002, saldo_sii: 400000, total_tgr: 452000, vencido_desde: "2026-11-20", tgr_leido_el: "2026-12-24", fuente: "prueba" };
    S.impuestos.giros_sin_lectura = [{ folio: 9003, periodo: "2026-09", vencido_desde: "2026-12-01", saldo_sii: 150000, sii_leido_el: "2026-12-11", convenio_sii: null, texto: "sin lectura" }];
    const base = { nivel: "warn" as const, base: "neto", estimado: true, fecha: null, verificado: true, fuente: "prueba", detalle: ["detalle"] };
    S.impuestos.alertas_fiscales = [{ ...base, id: "convenio-R-1", tipo: "convenio", titulo: "Convenio R-1: riesgo de caducar", texto: "1 cuota impaga", monto: 20000 },
      { ...base, id: "renta", tipo: "renta", titulo: "Renta de abril: el PPM no la cubre", texto: "pagaría ≈ $ 500.000", monto: 500000 },
      { ...base, id: "cierre_de_ano", tipo: "cierre_de_ano", titulo: "Fin de año", texto: "Quedan 3 días", monto: 900000 }];
    S.calendario.pronostico = { vencido_a_pagar: 600000, vencido_n: 2, vencido_texto: "un giro y una cuota", punto_mas_bajo_pagando_lo_vencido: -410000, entradas_total: 1, entradas_n: 1, entradas_con_dia_supuesto_total: 1, entradas_con_dia_supuesto_n: 1,
      entradas_que_llegan_hoy_o_antes: [], sin_supuestos: false, nota: "parte del saldo del banco" };
    const A = alertas(S);
    expect(A.map((x) => x.id)).toEqual(expect.arrayContaining(["deficit", "giro", "giro-sin-lectura", "convenio-R-1", "renta", "cierre_de_ano"]));
    expect(sp(A.find((x) => x.id === "giro")?.monto)).toBe("$ 452.000 con recargos, según Tesorería");
    expect(A.find((x) => x.id === "giro")?.texto).toContain("Tesorería no lo tiene en ningún convenio");
    expect(A.find((x) => x.id === "giro-sin-lectura")?.texto).toContain("no sabemos si tiene convenio");
    expect(sp(A.find((x) => x.id === "deficit")?.texto)).toBe("Si se paga lo vencido, la caja de la empresa queda bajo cero");
    expect(A.some((x) => /consulta a tu contador/i.test(`${x.texto} ${x.sub}`))).toBe(false);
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
