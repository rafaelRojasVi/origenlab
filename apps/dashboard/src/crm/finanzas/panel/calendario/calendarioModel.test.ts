import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { CalendarioEvento, PanelSnapshot } from "../snapshot/types";
import { veredictoDe } from "./CashLine";
import { buildModel, lineScale, presetOf, sessionNet, splitOf, visible, weeksOf, type Ev } from "./calendarioModel";

const ev = (p: Partial<Ev> & { id: string }): Ev => ({ fecha: "2026-12-30", direccion: "sale", tipo: "f29", monto: 100000, texto: "F29 de prueba", estimado: false, caso: null, fuente: "prueba", falta: null, ...p });
const snap = (eventos: CalendarioEvento[], extra: Partial<PanelSnapshot["calendario"]> = {}): PanelSnapshot => {
  const S = structuredClone(fixtureSnapshot);
  S.calendario = { ...S.calendario, eventos, atrasados: [], sin_fecha: [], ...extra };
  return S;
};
const V = fixtureSnapshot.ventas;

describe("company cash line", () => {
  it("starts from the opening cash, steps on each dated company movement and goes dashed after the first estimate", () => {
    const S = snap([ev({ id: "a", fecha: "2026-12-26", direccion: "entra", tipo: "saldo_cliente", monto: 1000000 }), ev({ id: "b", fecha: "2026-12-28", monto: 400000, estimado: true })]);
    const m = buildModel(S);
    expect(m.open).toBe(190000);
    expect(m.bal[0]).toBe(190000);
    expect(m.bal[1]).toBe(1190000);
    expect(m.bal[3]).toBe(790000);
    expect(m.firstEst).toBe(3);
    expect(m.est[2]).toBe(false);
    expect(m.est[3]).toBe(true);
    expect(m.lowI).toBe(0);
    expect(m.negI).toBe(-1);
  });

  it("leaves Sebastián's import payments out of the line", () => {
    const m = buildModel(snap([ev({ id: "i", tipo: "importacion_x", monto: 9000000, paga: "sebastian" })]));
    expect(Math.min(...m.bal)).toBe(190000);
  });

  it("flags the first day below zero and the row that causes it", () => {
    const m = buildModel(snap([ev({ id: "big", fecha: "2026-12-27", monto: 500000 })]));
    expect(m.negI).toBe(2);
    expect(m.negKey).toBe("big");
    expect(m.lowI).toBe(2);
  });

  it("starts from the bank reading plus rows registered in this session; the lowest point does not get worse", () => {
    const S = snap([ev({ id: "in", fecha: "2027-01-05", direccion: "entra", tipo: "factura", monto: 800000 }), ev({ id: "tax", fecha: "2027-01-12", monto: 900000 })]);
    S.movimientos.resumen.saldo_banco_real = { id: "b1", clp: 700000, fecha: "2026-12-24", cuenta: "todas", leido_por: "Persona Uno", detalle: "x", fuente: "y" };
    const before = buildModel(S);
    expect(before.open).toBe(700000);
    // the client pays today: the row is registered and the future event stops promising it
    const S2 = structuredClone(S);
    S2.movimientos.caja.push({ fecha: "2026-12-25", tipo: "cobro", tipo_texto: "Cobro", texto: "x", entra: 800000, sale: 0, saldo_corrido: 0, fecha_estimada: false, fuente: "z", nuevo: true } as never);
    S2.calendario.eventos = S2.calendario.eventos.filter((e) => e.id !== "in");
    expect(sessionNet(S2)).toBe(800000);
    const after = buildModel(S2);
    expect(after.open).toBe(1500000);
    expect(Math.min(...after.bal)).toBe(Math.min(...before.bal));
  });

  it("keeps overdue rows covered by a payment agreement out of «Atrasado»", () => {
    const m = buildModel(snap([], { atrasados: [ev({ id: "g", tipo: "giro_en_convenio", texto: "x" }), ev({ id: "h", tipo: "cuota_convenio_tgr", texto: "cuota vencida" })] }));
    expect(m.late.map((e) => e.id)).toEqual(["h"]);
  });
});

describe("scale of the line", () => {
  it("clips a far payment that would flatten the early days, and says the true peak", () => {
    const m = buildModel(snap([ev({ id: "a", fecha: "2026-12-28", monto: 100000 }), ev({ id: "big", fecha: "2027-03-01", direccion: "entra", tipo: "factura", monto: 20000000 })]));
    const sc = lineScale(m);
    expect(sc.clipped).toBe(true);
    expect(sc.hi).toBeLessThan(1000000);
    expect(sc.peak).toBe(20090000);
  });
  it("does not clip when everything is of one size", () => {
    expect(lineScale(buildModel(snap([ev({ id: "a", fecha: "2026-12-28" })]))).clipped).toBe(false);
  });
});

describe("rows", () => {
  it("builds the registrar preset the row needs", () => {
    const v4 = V[3];
    expect(presetOf(ev({ id: "c", direccion: "entra", tipo: "factura", caso: "V4", texto: "saldo de la factura 104", monto: 3808000 }), V, "2026-12-25")).toMatchObject({ tipo: "cobro", ventaId: v4.caso_id, factura: "104", monto: 3808000 });
    expect(presetOf(ev({ id: "t", tipo: "f29" }), V, "2026-12-25")).toMatchObject({ tipo: "impuesto", eventoId: "t" });
    expect(presetOf(ev({ id: "g", tipo: "giro_vencido", fecha: null }), V, "2026-12-25")).toMatchObject({ tipo: "impuesto", eventoId: "g", fecha: "2026-12-25" });
    expect(presetOf(ev({ id: "i", tipo: "importacion_x", paga: "sebastian" }), V, "2026-12-25")).toMatchObject({ tipo: "pago_proveedor", socio: "sebastian" });
    expect(presetOf(ev({ id: "i2", tipo: "iva_importacion", paga: "sebastian" }), V, "2026-12-25")).toMatchObject({ tipo: "pago_proveedor", socio: "sebastian" });
    expect(presetOf(ev({ id: "f", direccion: "informativo", tipo: "factoring_vence" }), V, "2026-12-25")).toBeNull();
  });

  it("a retention to be released is an incoming row with no «+» (it is recorded on the invoice) and no sale split", () => {
    const r = ev({ id: "r", direccion: "entra", tipo: "retencion_por_liberar", caso: "V4", monto: 300000 });
    expect(presetOf(r, V, "2026-12-25")).toBeNull();
    expect(splitOf(r)).toBeNull();
  });

  it("shows the split the API sent for an incoming payment, and none for a payment out or one the API did not split", () => {
    const parts = { tatiana: 100, sebastian: 100, capital: 700, impuestos: 100 };
    expect(splitOf(ev({ id: "c", direccion: "entra", tipo: "saldo_cliente", caso: "V2", monto: 1000, reparto: parts }))).toEqual(parts);
    expect(splitOf(ev({ id: "x", direccion: "sale" }))).toBeNull();
  });

  it("filters by chip but keeps notices, and groups visible rows by Monday week", () => {
    const f = { entra: false, sale: true, imp: false };
    expect(visible(ev({ id: "a", direccion: "entra", tipo: "saldo_cliente" }), f)).toBe(false);
    expect(visible(ev({ id: "b", tipo: "f29" }), f)).toBe(false);
    expect(visible(ev({ id: "c", tipo: "importacion_x" }), f)).toBe(true);
    expect(visible(ev({ id: "d", direccion: "informativo" }), f)).toBe(true);
    const w = weeksOf([ev({ id: "1", fecha: "2026-12-28" }), ev({ id: "2", fecha: "2027-01-03" }), ev({ id: "3", fecha: "2027-01-04" })]);
    expect(w.map((x) => [x.start, x.rows.length])).toEqual([["2026-12-28", 2], ["2027-01-04", 1]]);
  });
});


describe("the one-line verdict under the cash line", () => {
  const pron = (o: Partial<NonNullable<PanelSnapshot["calendario"]["pronostico"]>> = {}) => ({ vencido_a_pagar: 0, vencido_n: 0, vencido_texto: "", punto_mas_bajo_pagando_lo_vencido: 190000, entradas_total: 0, entradas_n: 0, entradas_con_dia_supuesto_total: 0, entradas_con_dia_supuesto_n: 0,
    entradas_que_llegan_hoy_o_antes: [], sin_supuestos: true, nota: "", ...o });

  it("says ✓ only when nothing is overdue and no incoming day is assumed", () => {
    const m = buildModel(snap([ev({ id: "a", fecha: "2026-12-28", monto: 50000 })]));
    expect(veredictoDe(m, pron()).marca).toBe("✓");
    expect(veredictoDe(m, undefined).marca).toBe("✓");
  });

  it("drops the ✓ and says what rests on an assumption: overdue bills and assumed days (including one for today)", () => {
    const m = buildModel(snap([ev({ id: "a", fecha: "2026-12-28", direccion: "entra", tipo: "saldo_cliente", monto: 100000, estimado: true })]));
    const v = veredictoDe(m, pron({ vencido_a_pagar: 400000, vencido_n: 3, entradas_n: 9, entradas_con_dia_supuesto_n: 8, entradas_que_llegan_hoy_o_antes: [{ texto: "Cliente Ficticio", monto: 100000, fecha: "2026-12-28" }] }));
    expect(v.marca).toBe("✕"); // paying what is overdue takes the cash below zero (190.000 of cash, 400.000 overdue)
    expect(v.lineas).toHaveLength(2); // two short lines; the reasons are folded
    expect(v.lineas[0]).toMatch(/^Caja hoy: /);
    expect(v.lineas[1]).toMatch(/^Si se paga lo vencido: .*\(bajo cero\)$/);
    expect(v.texto.replace(/\s/g, " ")).toContain("$ 400.000 ya vencidos (3 giros o cuotas)");
    expect(v.texto).toContain("bajo cero");
    expect(v.texto).toContain("8 de 9 entradas tienen un día supuesto, y una se supone para hoy");
    const sinVencido = veredictoDe(m, pron({ entradas_n: 9, entradas_con_dia_supuesto_n: 8 }));
    expect(sinVencido.marca).toBe("!");
    expect(sinVencido.texto).not.toMatch(/No baja de cero/);
  });
});
