import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { PanelProvider, usePanel } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot, RegistrarTipo } from "../snapshot/types";
import { quitar, unidades } from "../movimientos/movimientosModelo";
import { calcular, cifras, formularioInicial, previsualizar, problemas, registrar, type Form } from "./modelo";
import type { CajaFila, SocioFila } from "./efectos";

const base = (): PanelSnapshot => structuredClone(fixtureSnapshot);
const V2 = fixtureSnapshot.ventas[1]; // open sale: 2.380.000 con IVA, half collected
const V3 = fixtureSnapshot.ventas[2]; // no cost yet
const form = (S: PanelSnapshot, tipo: RegistrarTipo, extra: Partial<Form> = {}): Form => ({ ...formularioInicial(S, tipo, {}, "tatiana"), ...extra });
const venta = (S: PanelSnapshot, i = 1) => S.ventas[i];
const ultimaCaja = (S: PanelSnapshot) => S.movimientos.caja.find((c) => (c as CajaFila).nuevo) as CajaFila;
const ultimaSocio = (S: PanelSnapshot) => S.movimientos.socios.find((r) => (r as SocioFila).nuevo) as SocioFila;
/** The snapshot without the session history, to compare «after quitar» with «before». */
const sinHistorial = (S: PanelSnapshot) => { const c = structuredClone(S); delete c.movimientos.historial; delete (c.movimientos as { _n?: unknown })._n; return c; };

describe("cobro", () => {
  it("full payment of what a sale still owes: each partner gets half the share of the profit; the sale closes; the cash and the calendar follow", () => {
    const S = base();
    const f = form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: V2.por_cobrar_con_iva });
    const N = registrar(S, f);
    // profit 797.500 → half 398.750; half was already earned → 199.375 more each
    expect(N.socios.tatiana.queda_hoy.clp).toBe(S.socios.tatiana.queda_hoy.clp + 199375);
    expect(N.socios.sebastian.mitad_cobrada.clp).toBe(S.socios.sebastian.mitad_cobrada.clp + 199375);
    expect(N.socios.sebastian.le_debemos_hoy.clp).toBe(S.socios.sebastian.le_debemos_hoy.clp + 199375);
    expect(N.socios.tatiana.mitad_por_cobrar.clp).toBe(S.socios.tatiana.mitad_por_cobrar.clp - 199375);
    expect(venta(N).por_cobrar_con_iva).toBe(0);
    expect(venta(N).pct_cobrado).toBe(100);
    expect(venta(N).cobrado_total_con_iva).toBe(2380000);
    expect(venta(N).facturas[0].saldo).toBe(0);
    expect(venta(N).pagos).toHaveLength(2);
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base + 1190000);
    expect(N.calendario.eventos.find((e) => e.caso === V2.id && e.tipo === "saldo_cliente")).toBeUndefined();
    const c = ultimaCaja(N);
    expect(c).toMatchObject({ nuevo: true, monto: 1190000, direccion: "entra", entra: 1190000, sale: 0, ventaId: V2.caso_id });
    expect(c.saldo_corrido).toBe(N.movimientos.resumen.saldo_caja_en_la_base);
    expect(S).toEqual(base()); // the snapshot passed in is never touched
  });

  it("a partial payment reduces the calendar event instead of removing it, and gives a proportional share", () => {
    const S = base();
    const N = registrar(S, form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 595000 }));
    expect(N.calendario.eventos.find((e) => e.id === "e1")?.monto).toBe(595000);
    expect(N.socios.tatiana.queda_hoy.clp - S.socios.tatiana.queda_hoy.clp).toBe(99688); // 25 % more of the sale × 398.750 (rounded)
    expect(venta(N).pct_cobrado).toBeCloseTo(75, 1);
  });

  it("more than the open balance: only the balance is shared, and it warns", () => {
    const S = base();
    const c = calcular(S, form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 2000000 }));
    expect(c.warn[0]).toMatch(/Sobran/);
    const N = registrar(S, form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 2000000 }));
    expect(venta(N).por_cobrar_con_iva).toBe(0);
  });

  it("with no cost the sale has no profit to share: the figures do not move for the partners", () => {
    const S = base();
    const N = registrar(S, form(S, "cobro", { ventaId: V3.caso_id, factura: "103", monto: 595000 }));
    expect(N.socios.tatiana.queda_hoy.clp).toBe(S.socios.tatiana.queda_hoy.clp);
    expect(calcular(S, form(S, "cobro", { ventaId: V3.caso_id, factura: "103", monto: 595000 })).warn.join(" ")).toMatch(/falta un costo/);
  });

  it("asks for the sale before computing", () => {
    const S = base();
    expect(calcular(S, form(S, "cobro", { monto: 1000 })).noCalc).toBe("elige la venta");
    expect(problemas(S, form(S, "cobro", { monto: 1000 })).map((p) => p[0])).toContain("r-cliente");
  });
});

describe("pago a proveedor", () => {
  it("paid by Sebastián: adds to what he put, waits for Tatiana, never touches the company cash", () => {
    const S = base();
    const N = registrar(S, form(S, "pago_proveedor", { pagoCon: "sebastian", me: "sebastian", monto: 500000, proveedor: "Proveedor Demo", ventaId: V2.caso_id }));
    expect(N.socios.sebastian.capital_puesto.clp).toBe(S.socios.sebastian.capital_puesto.clp + 500000);
    expect(N.socios.sebastian.capital_puesto.por_confirmar).toBe(S.socios.sebastian.capital_puesto.por_confirmar + 500000);
    expect(N.socios.sebastian.le_debemos_hoy.clp).toBe(S.socios.sebastian.le_debemos_hoy.clp + 500000);
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base);
    const r = ultimaSocio(N);
    expect(r).toMatchObject({ estado: "por_confirmar", confirma: "tatiana", pagado_a: "proveedor", comprobante: false });
    expect(N.movimientos.resumen.n_por_confirmar).toBe(2);
    expect(N.movimientos.resumen.n_sin_comprobante).toBe(2);
  });

  it("paid by Tatiana: leaves the company cash, no partner counter moves", () => {
    const S = base();
    const N = registrar(S, form(S, "pago_proveedor", { pagoCon: "tatiana", monto: 100000, proveedor: "Proveedor Demo" }));
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - 100000);
    expect(ultimaCaja(N)).toMatchObject({ nuevo: true, direccion: "sale", sale: 100000, monto: 100000 });
    expect(N.socios.sebastian.capital_puesto.clp).toBe(S.socios.sebastian.capital_puesto.clp);
  });

  it("needs a supplier", () => {
    const S = base();
    expect(problemas(S, form(S, "pago_proveedor", { monto: 1 })).map((p) => p[0])).toContain("r-prov");
  });
});

describe("gasto", () => {
  it("with factura: the profit to split drops by the neto, half each partner; nobody is reimbursed", () => {
    const S = base();
    const N = registrar(S, form(S, "gasto", { pagoCon: "tatiana", monto: 119000, iva: "si" }));
    expect(N.socios.tatiana.mitad_cobrada.clp).toBe(S.socios.tatiana.mitad_cobrada.clp - 50000);
    expect(N.socios.sebastian.mitad_cobrada.clp).toBe(S.socios.sebastian.mitad_cobrada.clp - 50000);
    expect(N.socios.tatiana.queda_hoy.clp).toBe(S.socios.tatiana.queda_hoy.clp - 50000);
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - 119000);
  });

  it("without factura: the whole amount lowers the profit", () => {
    const S = base();
    const N = registrar(S, form(S, "gasto", { pagoCon: "tatiana", monto: 100000, iva: "no" }));
    expect(N.socios.tatiana.mitad_cobrada.clp).toBe(S.socios.tatiana.mitad_cobrada.clp - 50000);
    expect(calcular(S, form(S, "gasto", { monto: 100000, iva: "no" })).gasto?.base).toBe(100000);
  });

  it("paid by Sebastián: adds to what he put as well", () => {
    const S = base();
    const N = registrar(S, form(S, "gasto", { pagoCon: "sebastian", monto: 119000 }));
    expect(N.socios.sebastian.capital_puesto.clp).toBe(S.socios.sebastian.capital_puesto.clp + 119000);
    expect(N.socios.sebastian.mitad_cobrada.clp).toBe(S.socios.sebastian.mitad_cobrada.clp - 50000);
  });

  it("from before the start of the books: enters the cash, does not lower the profit", () => {
    const S = base();
    const f = form(S, "gasto", { pagoCon: "tatiana", monto: 119000, fecha: "2026-11-20" });
    const N = registrar(S, f);
    expect(N.socios.tatiana.mitad_cobrada.clp).toBe(S.socios.tatiana.mitad_cobrada.clp);
    expect(calcular(S, f).warn.join(" ")).toMatch(/antes del 1-dic/);
  });
});

describe("entrega, devolución, adelanto", () => {
  it("entrega: cash in, Sebastián puso +, confirmed by the other partner", () => {
    const S = base();
    const N = registrar(S, form(S, "entrega", { monto: 300000, me: "tatiana" }));
    expect(N.socios.sebastian.capital_puesto.clp).toBe(S.socios.sebastian.capital_puesto.clp + 300000);
    expect(N.socios.sebastian.le_debemos_hoy.clp).toBe(S.socios.sebastian.le_debemos_hoy.clp + 300000);
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base + 300000);
    expect(ultimaSocio(N).confirma).toBe("sebastian");
    expect(registrar(S, form(S, "entrega", { monto: 300000, me: "sebastian" })).movimientos.socios.at(-1)?.tipo).toBe("entrega");
    const e = registrar(S, form(S, "entrega", { monto: 300000, me: "sebastian" }));
    expect(ultimaSocio(e).confirma).toBe("tatiana");
  });

  it("devolución lowers what Sebastián is owed and the cash", () => {
    const S = base();
    const N = registrar(S, form(S, "devolucion", { monto: 400000 }));
    expect(N.socios.sebastian.devuelto.clp).toBe(S.socios.sebastian.devuelto.clp + 400000);
    expect(N.socios.sebastian.le_debemos_hoy.clp).toBe(S.socios.sebastian.le_debemos_hoy.clp - 400000);
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - 400000);
    expect(ultimaCaja(N)).toMatchObject({ direccion: "sale", monto: 400000 });
  });

  it("adelanto lowers what Tatiana has left", () => {
    const S = base();
    const N = registrar(S, form(S, "adelanto", { monto: 100000 }));
    expect(N.socios.tatiana.adelanto_tomado.clp).toBe(340000);
    expect(N.socios.tatiana.queda_hoy.clp).toBe(S.socios.tatiana.queda_hoy.clp - 100000);
    expect(N.socios.tatiana.queda_con_el_saldo.clp).toBe(S.socios.tatiana.queda_con_el_saldo.clp - 100000);
  });

  it("before 1 dec: cash moves, the partner's account does not", () => {
    const S = base();
    const N = registrar(S, form(S, "adelanto", { monto: 100000, fecha: "2026-11-30" }));
    expect(N.socios.tatiana.adelanto_tomado.clp).toBe(240000);
    expect(ultimaSocio(N).antes_del_inicio).toBe(true);
  });

  it("a future date becomes today", () => {
    const S = base();
    expect(formularioInicial(S, "entrega", { fecha: "2027-01-05" }, "tatiana").fecha).toBe("2026-12-25");
  });
});

describe("financiamiento de factura (factoring)", () => {
  it("cedes THAT invoice: the discount is a cost of the sale, half each; the deposit is shared as a payment", () => {
    const S = base();
    const f = form(S, "factoring", { ventaId: V2.caso_id, factura: "102", monto: 1100000 });
    const N = registrar(S, f);
    expect(venta(N).descuento_factoring).toBe(90000);
    expect(venta(N).costo.lineas.at(-1)).toMatchObject({ concepto: "factoring", neto: 90000 });
    expect(venta(N).por_socio.tatiana.total).toBe(398750 - 45000);
    expect(venta(N).facturas[0].cedida).toBe(true);
    expect(N.financiamientos.items.at(-1)).toMatchObject({ factura: 102, depositado: 1100000, descuento_perdido: 90000 });
    expect(N.financiamientos.totales.depositado).toBe(3600000 + 1100000);
    expect(N.calendario.eventos.find((e) => e.tipo === "factoring_vence" && e.caso === V2.id)).toBeDefined();
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base + 1100000);
  });

  it("an already ceded invoice is never ceded again: nothing is pre-filled and it says why", () => {
    const S = base();
    const f = formularioInicial(S, "factoring", { factura: 104 }, "tatiana");
    expect(f.ventaId).toBe("");
    expect(f.monto).toBe(0);
    expect(f.nota).toMatch(/ya está cedida/);
    const g = form(S, "factoring", { ventaId: fixtureSnapshot.ventas[3].caso_id, factura: "104", monto: 100 });
    expect(calcular(S, g).noCalc).toMatch(/ya está cedida/);
  });

  it("a deposit larger than the invoice balance is refused", () => {
    const S = base();
    expect(calcular(S, form(S, "factoring", { ventaId: V2.caso_id, factura: "102", monto: 5000000 })).noCalc).toMatch(/mayor que el saldo/);
  });

  it("pre-fills the deposit from the average discount of earlier cessions", () => {
    const S = base();
    const f = formularioInicial(S, "factoring", { factura: 102 }, "tatiana");
    expect(f).toMatchObject({ ventaId: V2.caso_id, factura: "102" });
    expect(f.monto).toBe(Math.round(1190000 * (1 - 208000 / 3808000)));
  });
});

describe("impuesto", () => {
  it("paying the whole event removes it from the calendar and leaves the cash", () => {
    const S = base();
    const f = formularioInicial(S, "impuesto", { eventoId: "e2" }, "tatiana");
    expect(f).toMatchObject({ impEv: "e2", monto: 423000 });
    const N = registrar(S, f);
    expect(N.calendario.eventos.find((e) => e.id === "e2")).toBeUndefined();
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - 423000);
    expect(N.socios.tatiana.queda_hoy.clp).toBe(S.socios.tatiana.queda_hoy.clp); // tax never changes a partner's account
  });

  it("paying less reduces the event and warns when the amount differs by more than $ 1.000", () => {
    const S = base();
    const f = form(S, "impuesto", { impEv: "e2", monto: 100000 });
    expect(registrar(S, f).calendario.eventos.find((e) => e.id === "e2")?.monto).toBe(323000);
    expect(calcular(S, f).warn[0]).toMatch(/esperaba/);
  });

  it("a period picks the F29 of that month; a month with no event is written as a label", () => {
    const S = base();
    S.calendario.eventos[1].texto = "F29 de diciembre: IVA y PPM";
    expect(formularioInicial(S, "impuesto", { periodo: "2026-12" } as never, "tatiana").impEv).toBe("e2");
    const g = formularioInicial(S, "impuesto", { periodo: "2027-02" } as never, "tatiana");
    expect(g.impEv).toBe("");
    expect(g.impLabel).toBe("F29 de febrero");
    expect(registrar(S, { ...g, monto: 5000 }).movimientos.caja.find((c) => (c as CajaFila).nuevo)?.texto).toBe("Impuesto · F29 de febrero");
  });
});

describe("the calendar keeps events in three lists", () => {
  const giro = { id: "g1", fecha: null, direccion: "sale" as const, tipo: "giro_vencido", monto: 540000, texto: "Giro 9001 (IVA postergado), vencido desde el 31-10, sin convenio", estimado: false, caso: null, fuente: "Fuente de prueba", falta: "sin plan de pago", paga: "empresa" as const };

  it("an overdue giro with no agreement is registered as an impuesto: the undated event leaves, and comes back with Quitar", () => {
    const S = base();
    S.calendario.sin_fecha.push(structuredClone(giro));
    const f = formularioInicial(S, "impuesto", { giro: 9001 } as never, "tatiana");
    expect(f).toMatchObject({ impEv: "g1", monto: 540000 });
    expect(formularioInicial(S, "impuesto", { eventoId: "g1" } as never, "tatiana").impEv).toBe("g1");
    const N = registrar(S, f);
    expect(N.calendario.sin_fecha).toHaveLength(0);
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - 540000);
    const R = quitar(N, unidades(N).find((u) => u.nuevo)?.key ?? "") as PanelSnapshot;
    expect(R.calendario.sin_fecha).toEqual(S.calendario.sin_fecha);
    expect(sinHistorial(R)).toEqual(sinHistorial(S));
  });

  it("a giro the calendar does not know is written as a label, never matched to another tax", () => {
    const S = base();
    const f = formularioInicial(S, "impuesto", { giro: 777, monto: 1000 } as never, "tatiana");
    expect(f.impEv).toBe("");
    expect(f.impLabel).toBe("Giro 777");
  });

  it("a client payment on an overdue balance removes it from the overdue list", () => {
    const S = base();
    const N = registrar(S, form(S, "cobro", { ventaId: V3.caso_id, factura: "103", monto: 595000 }));
    expect(N.calendario.atrasados).toHaveLength(0);
    const R = quitar(N, unidades(N).find((u) => u.nuevo)?.key ?? "") as PanelSnapshot;
    expect(R.calendario.atrasados).toEqual(S.calendario.atrasados);
  });
});

describe("presets", () => {
  it("every type opens with its own defaults", () => {
    const S = base();
    expect(formularioInicial(S, "cobro", { ventaId: V2.caso_id }, "tatiana")).toMatchObject({ ventaId: V2.caso_id, factura: "102", monto: 1190000 });
    expect(formularioInicial(S, "cobro", { ventaId: V2.caso_id, monto: 50000 }, "tatiana").monto).toBe(50000);
    expect(formularioInicial(S, "cobro", { ventaId: V2.caso_id, factura: 104 } as never, "tatiana").nota).toMatch(/no tiene saldo|ya está cedida/);
    expect(formularioInicial(S, "pago_proveedor", { ventaId: V2.caso_id, socio: "tatiana" } as never, "sebastian")).toMatchObject({ pagoCon: "tatiana", proveedor: "Proveedor Demo" });
    expect(formularioInicial(S, "gasto", {}, "tatiana").pagoCon).toBe("tatiana");
    expect(formularioInicial(S, "entrega", { monto: 5000, fecha: "2026-12-10" }, "tatiana")).toMatchObject({ monto: 5000, fecha: "2026-12-10" });
  });

  it("a first anticipo for an «anticipo 50 %» sale is half the total", () => {
    const S = base();
    S.ventas[3].condiciones_pago = "anticipo_50_factura_30";
    S.ventas[3].facturas = [];
    expect(formularioInicial(S, "cobro", { ventaId: S.ventas[3].caso_id }, "tatiana").monto).toBe(Math.round(3808000 / 2));
  });
});

describe("«Cómo queda» and undo", () => {
  it("shows before → after for both partners, the sale and the cash, without touching the snapshot", () => {
    const S = base();
    const f = form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 1190000 });
    const { antes, despues } = previsualizar(S, f);
    expect(antes).toEqual(cifras(S, V2.caso_id));
    expect(despues.T - antes.T).toBe(199375);
    expect(despues.B).toBe(antes.B);
    expect(despues.BM - antes.BM).toBe(199375);
    expect(antes.pct).toBe(50);
    expect(despues.pct).toBe(100);
    expect(despues.caja - antes.caja).toBe(1190000);
    expect(S).toEqual(base());
  });

  it("apply then Deshacer through the store restores a deep-equal snapshot, for every kind", () => {
    const wrapper = ({ children }: { children: ReactNode }) => <PanelProvider initial={structuredClone(fixtureSnapshot)}>{children}</PanelProvider>;
    const { result } = renderHook(() => usePanel(), { wrapper });
    const casos: Form[] = [
      form(fixtureSnapshot, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 1190000 }),
      form(fixtureSnapshot, "pago_proveedor", { pagoCon: "sebastian", monto: 500000, proveedor: "Proveedor Demo" }),
      form(fixtureSnapshot, "gasto", { pagoCon: "tatiana", monto: 119000 }),
      form(fixtureSnapshot, "entrega", { monto: 300000 }),
      form(fixtureSnapshot, "devolucion", { monto: 300000 }),
      form(fixtureSnapshot, "adelanto", { monto: 300000 }),
      form(fixtureSnapshot, "factoring", { ventaId: V2.caso_id, factura: "102", monto: 1100000 }),
      form(fixtureSnapshot, "impuesto", { impEv: "e2", monto: 423000 }),
    ];
    for (const f of casos) {
      act(() => result.current.apply("Registrado", (S) => registrar(S, f)));
      expect(result.current.S).not.toEqual(fixtureSnapshot);
      act(() => result.current.undo());
      expect(result.current.S).toEqual(fixtureSnapshot);
    }
  });

  it("registering two things then undoing twice goes back step by step", () => {
    const wrapper = ({ children }: { children: ReactNode }) => <PanelProvider initial={structuredClone(fixtureSnapshot)}>{children}</PanelProvider>;
    const { result } = renderHook(() => usePanel(), { wrapper });
    act(() => result.current.apply("Uno", (S) => registrar(S, form(S, "entrega", { monto: 1000 }))));
    const one = structuredClone(result.current.S);
    act(() => result.current.apply("Dos", (S) => registrar(S, form(S, "entrega", { monto: 2000 }))));
    expect(result.current.S.movimientos.socios).toHaveLength(5);
    act(() => result.current.undo());
    expect(result.current.S).toEqual(one);
  });

  it("taking a registration out again (Quitar) gives back every figure", () => {
    const S = base();
    for (const f of [
      form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 700000 }),
      form(S, "factoring", { ventaId: V2.caso_id, factura: "102", monto: 1100000 }),
      form(S, "gasto", { pagoCon: "tatiana", monto: 119000 }),
      form(S, "pago_proveedor", { pagoCon: "sebastian", monto: 500000, proveedor: "Proveedor Demo" }),
      form(S, "devolucion", { monto: 300000 }),
      form(S, "impuesto", { impEv: "e2", monto: 100000 }),
    ]) {
      const N = registrar(S, f);
      const key = unidades(N).find((u) => u.nuevo)?.key ?? "";
      const R = quitar(N, key);
      expect(R, f.tipo).not.toBeNull();
      expect(sinHistorial(R as PanelSnapshot)).toEqual(sinHistorial(S));
    }
  });
});

describe("a registered movement never lands twice", () => {
  it("each registration gets its own id", () => {
    const S = base();
    const N = registrar(registrar(S, form(S, "entrega", { monto: 1000 })), form(S, "entrega", { monto: 1000 }));
    const ids = (N.movimientos.socios as SocioFila[]).filter((r) => r.nuevo).map((r) => r.nid);
    expect(new Set(ids).size).toBe(2);
  });
  it("spy: no network call", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    registrar(base(), form(base(), "entrega", { monto: 1 }));
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
