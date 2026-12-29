import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import { compraKey, contar, csvFilas, csvTexto, estadoFactura, faltanGrupos, filasOc, filasVenta, papelesDeVenta, porCobrar } from "./papelesView";
import { facturasCompra, facturasVenta } from "./tipos";

const fuente = "Fixture de prueba";
/** The shared fixture plus a credit note on invoice 101, a personal purchase with IVA and an advance not tied to an invoice. */
function datos(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.facturas.ventas.push({ id: "inv-7", version: 1, documents: [], folio: 7, tipo: 61, tipo_texto: "Nota de crédito", fecha: "2026-12-10", cliente: "Cliente Ficticio", caso: "V1", neto: -1000000, iva: -190000, total_con_iva: -1190000, pagado: 0, saldo: 0, cedida: false, refiere_a: 101, fuente });
  S.facturas.compras.push({ id: "pd-77", documents: [], tipo: 33, proveedor: "Comercio Personal", folio: 77, fecha: "2026-12-08", neto: 5000, iva_recuperable: 950, total_con_iva: 5950, clasificacion: "personal", pagado_por: null, periodo_sii: "2026-12", caso: null, fuente });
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
    S.facturas.ventas.push({ id: "inv-106", version: 1, documents: [], folio: 106, tipo: 33, tipo_texto: "Factura", fecha: "2026-12-15", cliente: "Laboratorio Ficticio", caso: "V2", neto: 2000000, iva: 380000, total_con_iva: 2380000, pagado: 0, saldo: 2380000, cedida: false, refiere_a: null, fuente });
    expect(porCobrar(S, facturasVenta(S).find((x) => x.folio === 106)!)).toBe(1880000);
  });
});

describe("compras and attachments", () => {
  it("gives each purchase its own key", () => {
    const S = datos(), keys = facturasCompra(S).map(compraKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("groups what is missing by sale", () => {
    const S = datos();
    S.pendientes.push({ id: "pp", tipo: "papel", texto: "Comprobante de prueba", caso: null, fuente, bloquea_cifras: true });
    const g = faltanGrupos(S);
    expect(g.map((x) => x.titulo)).toEqual(["Laboratorio Ficticio", "Universidad Ejemplo", "Cliente Demo S.A.", "Sin una venta en particular"]);
    const item = g[3].items[0];
    expect(item.bloquea).toBe(true);
  });

  it("lists a missing client OC and a missing purchase invoice, once, and not a paper the sale has", () => {
    const S = datos();
    const v = S.ventas.find((x) => x.id === "V3")!;
    v.costo.importacion_estimada_neto = null; // a local purchase, not an import: the SII purchase invoice applies
    const textos = faltanGrupos(S).find((g) => g.venta?.id === "V3")!.items.map((i) => i.texto);
    expect(textos.filter((t) => /OC del cliente/.test(t))).toHaveLength(1);
    expect(textos.filter((t) => /factura de compra/.test(t))).toHaveLength(1);
    expect(faltanGrupos(S).find((g) => g.venta?.id === "V1")).toBeUndefined(); // V1 has its OC and its purchase invoice
  });

  it("says each paper once — está / falta / no aplica — from the files themselves", () => {
    const S = datos();
    const por = (id: string) => Object.fromEntries(papelesDeVenta(S, S.ventas.find((x) => x.id === id)!).map((p) => [p.id, p.estado]));
    expect(por("V1")).toEqual({ oc: "esta", pedido: "esta", factura_venta: "esta", factura_compra: "esta" });
    expect(por("V2")).toMatchObject({ oc: "falta", factura_compra: "no_aplica" }); // an import: its papers are the DIN and the supplier's invoice
    S.facturas.ocs = [...(S.facturas.ocs ?? []), { id: "oc-v2", tipo: "cliente", caso: S.ventas.find((x) => x.id === "V2")!.caso_id, cliente: "Laboratorio Ficticio", numero: "4500", archivo: "oc.pdf", content_type: "application/pdf", fecha: "2026-12-03", fuente: "prueba" }];
    expect(por("V2").oc).toBe("esta");
  });
});

describe("CSV", () => {
  it("writes one «;»-separated, BOM-led file per view and quotes quotes", () => {
    const S = datos();
    const t = csvTexto(csvFilas(S, "emitir"));
    expect(t.startsWith("\ufeff\"Venta\";\"Razón social\";\"Cotización\"")).toBe(true); // the short name and the legal name both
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
