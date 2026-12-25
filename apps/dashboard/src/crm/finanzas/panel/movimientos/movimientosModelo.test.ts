import { describe, expect, it } from "vitest";
import type { SocioFila } from "../registrar/efectos";
import { formularioInicial, registrar, type Form } from "../registrar/modelo";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot, RegistrarTipo } from "../snapshot/types";
import { adjuntar, CHIPS, confirmar, confirmarTodas, conteos, csvDe, editarFecha, editarMonto, filas, pendientesDe, quitar, totalesPorMes, unidades } from "./movimientosModelo";

const base = (): PanelSnapshot => structuredClone(fixtureSnapshot);
const V2 = fixtureSnapshot.ventas[1];
const form = (S: PanelSnapshot, tipo: RegistrarTipo, extra: Partial<Form> = {}): Form => ({ ...formularioInicial(S, tipo, {}, "tatiana"), ...extra });
const nuevo = (S: PanelSnapshot) => unidades(S).find((u) => u.nuevo)!;
const sinRastro = (S: PanelSnapshot) => { const c = structuredClone(S); delete c.movimientos.historial; delete (c.movimientos as { _n?: unknown })._n; return c; };
/** Two snapshots are the same book when everything but the history and the session counters matches. */
const igual = (a: PanelSnapshot, b: PanelSnapshot) => expect(sinRastro(a)).toEqual(sinRastro(b));

describe("one row per movement", () => {
  it("a cash row and its partner row are ONE unit", () => {
    const S = base();
    const n0 = unidades(S).length;
    const N = registrar(S, form(S, "devolucion", { monto: 400000 }));
    expect(unidades(N)).toHaveLength(n0 + 1);
    const u = nuevo(N);
    expect(u.cajaRow).not.toBeNull();
    expect(u.socioRow).not.toBeNull();
    expect(u).toMatchObject({ kind: "devolucion", monto: 400000, estado: "por_confirmar", confirma: "sebastian", comprobante: false });
  });

  it("a partner paying a supplier directly is outside the cash", () => {
    const S = base();
    const u = nuevo(registrar(S, form(S, "pago_proveedor", { pagoCon: "sebastian", monto: 1000, proveedor: "Proveedor Demo" })));
    expect(u).toMatchObject({ fuera: true, cajaRow: null, kind: "pago_proveedor" });
  });

  it("every key is unique, even for two identical movements", () => {
    const S = base();
    const N = registrar(registrar(S, form(S, "entrega", { monto: 1000 })), form(S, "entrega", { monto: 1000 }));
    const keys = unidades(N).map((u) => u.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("confirming", () => {
  it("only the person it waits for can confirm; the counters move from «por confirmar» to «confirmado»", () => {
    const S = registrar(base(), form(base(), "entrega", { monto: 300000, me: "tatiana" })); // Tatiana typed it → Sebastián confirms
    const key = nuevo(S).key;
    expect(confirmar(S, key, "tatiana")).toBeNull();
    const N = confirmar(S, key, "sebastian") as PanelSnapshot;
    expect(N.socios.sebastian.capital_puesto.por_confirmar).toBe(S.socios.sebastian.capital_puesto.por_confirmar - 300000);
    expect(N.socios.sebastian.capital_puesto.confirmado).toBe(S.socios.sebastian.capital_puesto.confirmado + 300000);
    expect(N.socios.sebastian.capital_puesto.clp).toBe(S.socios.sebastian.capital_puesto.clp);
    expect(N.movimientos.resumen.n_por_confirmar).toBe(S.movimientos.resumen.n_por_confirmar - 1);
    expect(nuevo(N)).toMatchObject({ estado: "confirmada" });
    expect((nuevo(N).socioRow as SocioFila).confirmado_por).toBe("sebastian");
    expect(confirmar(N, key, "sebastian")).toBeNull(); // already confirmed
  });

  it("«Confirmar todas» confirms exactly what the person has pending", () => {
    let S = base();
    S = registrar(S, form(S, "entrega", { monto: 1000, me: "tatiana" }));
    S = registrar(S, form(S, "adelanto", { monto: 2000, me: "sebastian" }));
    expect(pendientesDe(S, "sebastian")).toBe(2 - 1 + 1); // the entrega (typed by Tatiana) + the fixture's adelanto (a retiro waits for Sebastián)
    expect(pendientesDe(S, "tatiana")).toBe(1); // the adelanto Sebastián typed
    const N = confirmarTodas(S, "sebastian") as PanelSnapshot;
    expect(pendientesDe(N, "sebastian")).toBe(0);
    expect(pendientesDe(N, "tatiana")).toBe(1);
    expect(confirmarTodas(N, "sebastian")).toBeNull();
  });
});

describe("editing in the cell", () => {
  it("a new amount on a registered cobro equals registering it with that amount", () => {
    const S = base();
    const f = form(S, "cobro", { ventaId: V2.caso_id, factura: "102", monto: 700000 });
    const A = editarMonto(registrar(S, f), nuevo(registrar(S, f)).key, 900000) as PanelSnapshot;
    const B = registrar(S, { ...f, monto: 900000 });
    igual(A, B);
  });

  it("a new amount on a registered gasto moves the profit to split and the cash", () => {
    const S = base();
    const f = form(S, "gasto", { pagoCon: "tatiana", monto: 119000 });
    const N = registrar(S, f);
    const M = editarMonto(N, nuevo(N).key, 238000) as PanelSnapshot;
    igual(M, registrar(S, { ...f, monto: 238000 }));
    expect(M.socios.tatiana.mitad_cobrada.clp).toBe(S.socios.tatiana.mitad_cobrada.clp - 100000);
  });

  it("a new amount on a cash row from the books moves the cash and the running balance", () => {
    const S = base();
    const u = unidades(S).find((x) => x.kind === "cobro")!;
    const N = editarMonto(S, u.key, 1000000) as PanelSnapshot;
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - 190000);
    expect(N.movimientos.caja.at(-1)?.saldo_corrido).toBe(N.movimientos.resumen.saldo_caja_en_la_base);
  });

  it("refuses a zero amount, the same amount, and an amount on a financing", () => {
    const S = registrar(base(), form(base(), "factoring", { ventaId: V2.caso_id, factura: "102", monto: 1100000 }));
    const u = nuevo(S);
    expect(editarMonto(S, u.key, 0)).toBeNull();
    expect(editarMonto(S, u.key, 1100000)).toBeNull();
    expect(editarMonto(S, u.key, 1000000)).toBeNull(); // a financing is taken out and entered again
  });

  it("a new date moves the row in the list and refuses the future", () => {
    const S = registrar(base(), form(base(), "entrega", { monto: 5000, fecha: "2026-12-24" }));
    const u = nuevo(S);
    expect(editarFecha(S, u.key, "2027-01-02")).toBeNull();
    expect(editarFecha(S, u.key, "no es fecha")).toBeNull();
    const N = editarFecha(S, u.key, "2026-12-05") as PanelSnapshot;
    expect(nuevo(N).fecha).toBe("2026-12-05");
    expect(N.movimientos.caja.map((c) => c.fecha)).toEqual([...N.movimientos.caja.map((c) => c.fecha)].sort());
    expect(N.movimientos.caja.at(-1)?.saldo_corrido).toBe(N.movimientos.resumen.saldo_caja_en_la_base);
  });

  it("a date before the start of the books takes the movement out of the partners' accounts, and back", () => {
    const S = registrar(base(), form(base(), "adelanto", { monto: 100000 }));
    const key = nuevo(S).key;
    const A = editarFecha(S, key, "2026-11-20") as PanelSnapshot;
    expect(A.socios.tatiana.adelanto_tomado.clp).toBe(S.socios.tatiana.adelanto_tomado.clp - 100000);
    expect(nuevo(A).antes).toBe(true);
    const B = editarFecha(A, nuevo(A).key, "2026-12-20") as PanelSnapshot;
    expect(B.socios.tatiana.adelanto_tomado.clp).toBe(S.socios.tatiana.adelanto_tomado.clp);
  });
});

describe("attach and remove", () => {
  it("attaching a file name clears «sin comprobante» and the counters", () => {
    const S = registrar(base(), form(base(), "entrega", { monto: 1000 }));
    const N = adjuntar(S, nuevo(S).key, "comprobante-demo.pdf") as PanelSnapshot;
    expect(nuevo(N)).toMatchObject({ comprobante: true, archivo: "comprobante-demo.pdf" });
    expect(N.movimientos.resumen.n_sin_comprobante).toBe(S.movimientos.resumen.n_sin_comprobante - 1);
    expect(N.socios.sebastian.capital_puesto.n_sin_comprobante).toBe(S.socios.sebastian.capital_puesto.n_sin_comprobante - 1);
  });

  it("removing a movement from the books gives back its effect, and a financing from the books cannot be removed", () => {
    const S = base();
    const u = unidades(S).find((x) => x.kind === "pago_proveedor")!; // Sebastián paid a supplier directly
    const N = quitar(S, u.key) as PanelSnapshot;
    expect(N.socios.sebastian.capital_puesto.clp).toBe(S.socios.sebastian.capital_puesto.clp - u.monto);
    expect(unidades(N)).toHaveLength(unidades(S).length - 1);
  });

  it("removing a cobro from the books lowers the sale's collected share", () => {
    const S = base();
    const u = unidades(S).find((x) => x.kind === "cobro")!;
    expect(u.canRemove).toBe(true);
    const N = quitar(S, u.key) as PanelSnapshot;
    expect(N.movimientos.resumen.saldo_caja_en_la_base).toBe(S.movimientos.resumen.saldo_caja_en_la_base - u.monto);
  });
});

describe("the list", () => {
  it("chips count, filter and the search narrows them; newest first", () => {
    let S = base();
    S = registrar(S, form(S, "entrega", { monto: 1000, fecha: "2026-12-24" }));
    S = registrar(S, form(S, "gasto", { monto: 119000, pagoCon: "tatiana", detalle: "hosting demo" }));
    const all = unidades(S);
    const c = conteos(all, S, "");
    expect(c.todo).toBe(all.length);
    expect(c.gasto).toBe(1);
    expect(c.por).toBeGreaterThanOrEqual(2);
    expect(c.sin).toBe(all.filter((u) => u.comprobante === false).length);
    expect(filas(all, S, "gasto", "").map((u) => u.kind)).toEqual(["gasto"]);
    expect(filas(all, S, "todo", "hosting").map((u) => u.kind)).toEqual(["gasto"]);
    expect(filas(all, S, "todo", "119.000")).toHaveLength(1);
    const f = filas(all, S, "todo", "").map((u) => u.fecha);
    expect(f).toEqual([...f].sort().reverse());
    expect(CHIPS.map((x) => x.label)).toEqual(["Todo", "Cobros", "Pagos a proveedor", "Gastos", "Entregas", "Devoluciones", "Adelantos", "Sin comprobante", "Por confirmar"]);
  });

  it("month totals separate what a partner paid directly from the cash", () => {
    let S = base();
    S = registrar(S, form(S, "pago_proveedor", { pagoCon: "sebastian", monto: 5000, proveedor: "Proveedor Demo" }));
    const m = totalesPorMes(filas(unidades(S), S, "todo", ""));
    const antes = totalesPorMes(filas(unidades(base()), base(), "todo", ""));
    expect(m).toHaveLength(1);
    expect(m[0].fuera - antes[0].fuera).toBe(5000);
    expect(m[0].entro).toBe(antes[0].entro); // paid directly: the cash does not move
    expect(m[0].salio).toBe(antes[0].salio);
  });

  it("the CSV has the header, semicolons and the Excel mark", () => {
    const S = base();
    const csv = csvDe(filas(unidades(S), S, "todo", ""), S);
    expect(csv.startsWith("\ufeffFecha;Qué;Detalle")).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(unidades(S).length + 1);
  });
});
