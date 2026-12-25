import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { adjuntarFalta, alternarNoIncluir, compraKey, contar, csvFilas, csvTexto, estadoFactura, faltanGrupos, filasOc, filasVenta, marcarEmitida, porCobrar } from "./papelesView";
import { facturasCompra, facturasVenta } from "./tipos";

const fuente = "Fixture de prueba";
/** The shared fixture plus a credit note on invoice 101, a personal purchase with IVA and an advance not tied to an invoice. */
function datos(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.facturas.ventas.push({ folio: 7, tipo: 61, tipo_texto: "Nota de crédito", fecha: "2026-12-10", cliente: "Cliente Ficticio", caso: "V1", neto: -1000000, iva: -190000, total_con_iva: -1190000, pagado: 0, saldo: 0, cedida: false, refiere_a: 101, fuente });
  S.facturas.compras.push({ tipo: 33, proveedor: "Comercio Personal", folio: 77, fecha: "2026-12-08", neto: 5000, iva_recuperable: 950, total_con_iva: 5950, clasificacion: "personal", pagado_por: null, periodo_sii: "2026-12", caso: null, fuente });
  return S;
}

describe("sales invoices", () => {
  it("puts a credit note under its invoice and subtracts it", () => {
    const filas = filasVenta(datos());
    const i = filas.findIndex((r) => r.kind === "factura" && r.f.folio === 101);
    expect(filas[i]).toMatchObject({ neto: 0, total: 0, ncs: 1 });
    expect(filas[i + 1]).toMatchObject({ kind: "nc", de: 101 });
  });

  it("names the state: cancelled, financed, open or overdue", () => {
    const S = datos();
    const f = (n: number) => facturasVenta(S).find((x) => x.folio === n)!;
    expect(estadoFactura(S, f(101)).label).toBe("Anulada");
    expect(estadoFactura(S, f(104)).label).toBe("Financiada");
    S.facturas.ventas.push({ ...f(101), folio: 105, tipo: 33, caso: "V2", neto: 100, iva: 19, total_con_iva: 119, pagado: 0, saldo: 119 });
    expect(estadoFactura(S, f(105)).label).toBe("Por cobrar");
    S.calendario.eventos.push({ id: "x", fecha: "2026-12-20", direccion: "entra", tipo: "factura", monto: 119, texto: "t", estimado: false, caso: "V2", fuente, falta: null });
    expect(estadoFactura(S, f(105)).label).toBe("Vencida");
  });

  it("subtracts an advance not tied to any invoice from what is still owed", () => {
    const S = datos();
    S.ventas[1].pagos = [{ fecha: "2026-12-12", monto_con_iva: 500000, tipo: "anticipo", factura: null, fuente }];
    S.facturas.ventas.push({ folio: 106, tipo: 33, tipo_texto: "Factura", fecha: "2026-12-15", cliente: "Laboratorio Ficticio", caso: "V2", neto: 2000000, iva: 380000, total_con_iva: 2380000, pagado: 0, saldo: 2380000, cedida: false, refiere_a: null, fuente });
    expect(porCobrar(S, facturasVenta(S).find((x) => x.folio === 106)!)).toBe(1880000);
  });
});

describe("«Por emitir» → «Marcar emitida»", () => {
  it("moves the amount to the sales invoices, leaves the sale's «Faltan» and does not touch the input", () => {
    const S = datos(), antes = JSON.stringify(S);
    S.ventas[2].falta.push({ tipo: "papel", texto: "Factura de venta", fuente });
    const sinTocar = JSON.stringify(S);
    const N = marcarEmitida(S, "V3");
    expect(JSON.stringify(S)).toBe(sinTocar);
    expect(antes).not.toBe(sinTocar);
    expect(contar(S)).toMatchObject({ venta: 3, emitir: 1, faltan: 2 });
    expect(contar(N)).toMatchObject({ venta: 4, emitir: 0, faltan: 1 });
    expect(N.facturas.ventas.at(-1)).toMatchObject({ caso: "V3", total_con_iva: 595000, saldo: 595000, fecha: "2026-12-25" });
    expect(N.ventas[2].facturas).toHaveLength(2);
  });
  it("ignores a sale that is not in the list", () => {
    const S = datos();
    expect(marcarEmitida(S, "no-existe")).toBe(S);
  });
});

describe("compras and attachments", () => {
  it("toggles «No incluir» on one purchase only", () => {
    const S = datos(), k = compraKey(facturasCompra(S)[1]);
    const N = alternarNoIncluir(S, k);
    expect(facturasCompra(N).map((c) => !!c.no_incluir)).toEqual([false, true]);
    expect(facturasCompra(alternarNoIncluir(N, k)).map((c) => !!c.no_incluir)).toEqual([false, false]);
  });

  it("groups what is missing by sale and keeps an attached file name", () => {
    const S = datos();
    S.pendientes.push({ id: "pp", tipo: "papel", texto: "Comprobante de prueba", caso: null, fuente, bloquea_cifras: true });
    const g = faltanGrupos(S);
    expect(g.map((x) => x.titulo)).toEqual(["Universidad Ejemplo", "Sin una venta en particular"]);
    const item = g[1].items[0];
    expect(item.bloquea).toBe(true);
    const N = adjuntarFalta(S, item.origen, "comprobante.pdf");
    expect(faltanGrupos(N)[1].items[0].adjunto).toBe("comprobante.pdf");
    expect(faltanGrupos(S)[1].items[0].adjunto).toBeUndefined();
  });
});

describe("CSV", () => {
  it("writes one «;»-separated, BOM-led file per view and quotes quotes", () => {
    const S = datos();
    const t = csvTexto(csvFilas(S, "emitir"));
    expect(t.startsWith("\ufeff\"Venta\";\"Cotización\"")).toBe(true);
    expect(t).toContain('"Universidad Ejemplo";"CN09873";"595000"');
    expect(csvTexto([['a"b']])).toBe('\ufeff"a""b"');
  });
});

describe("purchase orders", () => {
  it("lists every attached order and one «falta» row per sale with no client OC", () => {
    const S = datos(), filas = filasOc(S);
    expect(filas.filter((r) => r.oc)).toHaveLength(2);
    const sinOc = filas.filter((r) => r.falta).map((r) => r.falta?.id);
    expect(sinOc).not.toContain("V1"); // V1 has its client OC; a supplier order alone would not count
    expect(sinOc).toHaveLength(S.ventas.length - 1);
    expect(contar(S).oc).toBe(2);
  });
});
