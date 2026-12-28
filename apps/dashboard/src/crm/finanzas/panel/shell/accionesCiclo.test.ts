/** Factoring cycle, client payments, a payment sent straight to a supplier, and the importación saves: command mapping + the inverse each «Deshacer» sends. Fictional ids only. */
import { describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { Liquidacion, PanelSnapshot } from "../snapshot/types";
import { AccionError, ejecutar, type Ctx } from "./acciones";

type Llamada = [string, Record<string, unknown>];

function snap(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.facturas.ventas[0] = { ...S.facturas.ventas[0], id: "inv-1", version: 7, folio: 101, pagos: [{ id: "pay-1", fecha: "2026-12-12", monto: 1190000, posible_liquidacion: false }] };
  S.facturas.ventas[1] = { ...S.facturas.ventas[1], id: "inv-4", version: 5, folio: 104, cedida: true, cesion_id: "ces-1" };
  S.financiamientos.items[0] = { ...S.financiamientos.items[0], cesion_id: "ces-1", cesion_version: 6, factura: 104 };
  return S;
}
function fake(answers: Record<string, Record<string, unknown>> = {}) {
  const llamadas: Llamada[] = [];
  const subidas: Array<[string, string, string]> = [];
  const ctx: Ctx = {
    send: vi.fn(async (path, body) => {
      llamadas.push([path, body]);
      return { invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-2", transfer_id: "tr-1", version: 4, cession_id: "ces-2", payout_id: "po-1", ...(answers[path.replace("/v2/commands/", "")] ?? {}) };
    }),
    attach: vi.fn(async (s, id, f) => { subidas.push([s, id, f.name]); return "doc-1"; }),
    attachOc: vi.fn(async () => "oc-1"),
    removeOc: vi.fn(async () => undefined),
  };
  return { ctx, llamadas, subidas };
}
const rutas = (l: Llamada[]) => l.map((x) => x[0].replace("/v2/commands/", ""));

describe("financiamiento de factura (factoring): the whole cycle, each step with its way back", () => {
  it("ceder → cede-invoice with the invoice's id and version; undo → undo-invoice-cession of the new cession", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "ceder", folio: 101, fecha: "2026-12-20", factora: " Factora Ficticia ", factoraRut: "", monto: 900000 }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/cede-invoice", expect.objectContaining({ invoice_id: "inv-1", expected_version: 7, ceded_on: "2026-12-20", factor_name: "Factora Ficticia", amount_ceded: 900000 })]);
    expect(llamadas[0][1]).not.toHaveProperty("factor_rut");
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/undo-invoice-cession", expect.objectContaining({ cession_id: "ces-2", expected_version: 4 })]);
  });

  it("liquidar (deposit) → record-cession-payout with the part held back and the papers on the cession; undo → remove-cession-payout, then the papers off", async () => {
    const { ctx, llamadas, subidas } = fake();
    const h = await ejecutar({ k: "liquidar", modo: "liquidacion", cesionId: "ces-1", fecha: "2026-12-22", recibido: 900000, retenido: 200000, comprobante: new File(["x"], "liq.pdf") }, ctx, snap());
    expect(subidas).toEqual([["invoice_cession", "ces-1", "liq.pdf"]]);
    expect(llamadas[0]).toEqual(["/v2/commands/record-cession-payout", expect.objectContaining({ cession_id: "ces-1", paid_on: "2026-12-22", amount_received: 900000, retained_amount: 200000, finance_document_id: "doc-1" })]);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["record-cession-payout", "remove-cession-payout", "remove-finance-document"]);
    expect(llamadas[1][1]).toMatchObject({ payout_id: "po-1" });
  });

  it("liquidar (release) → record-cession-release and sends no retained amount", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "liquidar", modo: "liberacion", cesionId: "ces-1", fecha: "2026-12-26", recibido: 300000, retenido: 5 }, ctx, snap());
    expect(llamadas[0][0]).toBe("/v2/commands/record-cession-release");
    expect(llamadas[0][1]).not.toHaveProperty("retained_amount");
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["record-cession-release", "remove-cession-payout"]);
  });

  it("liquidacion_quitar → remove-cession-payout with the reason; undo records the same deposit again (payout keeps what it held back)", async () => {
    const { ctx, llamadas } = fake();
    const l: Liquidacion = { id: "liq-1", tipo: "liquidacion", fecha: "2026-12-16", monto: 3600000, retenido: 300000, documento: "doc-9" };
    const h = await ejecutar({ k: "liquidacion_quitar", cesionId: "ces-1", liquidacion: l, motivo: "se anotó dos veces" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/remove-cession-payout", { payout_id: "liq-1", note: "se anotó dos veces" }]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/record-cession-payout", expect.objectContaining({ cession_id: "ces-1", paid_on: "2026-12-16", amount_received: 3600000, retained_amount: 300000, finance_document_id: "doc-9" })]);
  });

  it("a release removed comes back as a release", async () => {
    const { ctx, llamadas } = fake();
    const l: Liquidacion = { id: "liq-2", tipo: "liberacion", fecha: "2026-12-26", monto: 100000, retenido: 0, documento: null };
    const h = await ejecutar({ k: "liquidacion_quitar", cesionId: "ces-1", liquidacion: l, motivo: "x" }, ctx, snap());
    await h.deshacer!();
    expect(llamadas[1][0]).toBe("/v2/commands/record-cession-release");
    expect(llamadas[1][1]).not.toHaveProperty("retained_amount");
  });

  it("cesion_deshacer is refused while deposits are on it; with none → undo-invoice-cession with the reason, and the undo cedes again with the same data", async () => {
    const S = snap();
    const { ctx, llamadas } = fake();
    await expect(ejecutar({ k: "cesion_deshacer", cesionId: "ces-1", motivo: "x" }, ctx, S)).rejects.toThrow(AccionError);
    expect(llamadas).toHaveLength(0);
    S.financiamientos.items[0] = { ...S.financiamientos.items[0], liquidaciones: [], vence_cliente_a_factora: "2027-01-14" };
    const h = await ejecutar({ k: "cesion_deshacer", cesionId: "ces-1", motivo: "la cedimos por error" }, ctx, S);
    expect(llamadas[0]).toEqual(["/v2/commands/undo-invoice-cession", { cession_id: "ces-1", expected_version: 6, note: "la cedimos por error" }]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/cede-invoice", expect.objectContaining({ invoice_id: "inv-4", expected_version: 5, ceded_on: "2026-12-15", factor_name: "Factora Ficticia", amount_ceded: 3808000 })]);
    expect(llamadas[2]).toEqual(["/v2/commands/set-cession-client-due", expect.objectContaining({ cession_id: "ces-2", client_due_on: "2027-01-14" })]);
  });

  it("cobro_convertir → convert-payment-to-payout; the API has no way back (an invoice that is ceded takes no client payment), so no undo is offered", async () => {
    const S = snap();
    S.facturas.ventas[1] = { ...S.facturas.ventas[1], pagos: [{ id: "pay-9", fecha: "2026-12-20", monto: 3808000, posible_liquidacion: true }] };
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "cobro_convertir", folio: 104, pagoId: "pay-9" }, ctx, S);
    expect(llamadas).toEqual([["/v2/commands/convert-payment-to-payout", expect.objectContaining({ payment_id: "pay-9" })]]);
    expect(h.deshacer).toBeNull();
    expect(h.mensaje).toMatch(/quita esa liquidación/);
  });
});

describe("a client payment of an invoice: correct it or take it off", () => {
  it("cobro_corregir → the wrong one off, the right one on; undo → the new one off, the old one back", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "cobro_corregir", folio: 101, pagoId: "pay-1", fecha: "2026-12-14", monto: 1000000 }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/mark-invoice-unpaid", expect.objectContaining({ invoice_id: "inv-1", invoice_version: 7, payment_id: "pay-1" })]);
    expect(llamadas[1]).toEqual(["/v2/commands/mark-invoice-paid", expect.objectContaining({ invoice_id: "inv-1", invoice_version: 8, paid_on: "2026-12-14", amount: 1000000 })]);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["mark-invoice-unpaid", "mark-invoice-paid", "mark-invoice-unpaid", "mark-invoice-paid"]);
    expect(llamadas[2][1]).toMatchObject({ payment_id: "pay-2" });
    expect(llamadas[3][1]).toMatchObject({ paid_on: "2026-12-12", amount: 1190000 });
  });

  it("when the right payment is refused the old one is put back and the refusal reaches the person", async () => {
    const llamadas: Llamada[] = [];
    let n = 0;
    const ctx: Ctx = { send: vi.fn(async (p, b) => { llamadas.push([p, b]); if (p.endsWith("mark-invoice-paid") && ++n === 1) throw new Error("rechazado"); return { invoice_id: "inv-1", invoice_version: 8 }; }), attach: vi.fn(), attachOc: vi.fn(), removeOc: vi.fn() };
    await expect(ejecutar({ k: "cobro_corregir", folio: 101, pagoId: "pay-1", fecha: "2026-12-14", monto: 5 }, ctx, snap())).rejects.toThrow("rechazado");
    expect(rutas(llamadas)).toEqual(["mark-invoice-unpaid", "mark-invoice-paid", "mark-invoice-paid"]);
    expect(llamadas[2][1]).toMatchObject({ paid_on: "2026-12-12", amount: 1190000 });
  });

  it("cobro_quitar → mark-invoice-unpaid; undo → the same payment on again", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "cobro_quitar", folio: 101, pagoId: "pay-1" }, ctx, snap());
    expect(llamadas[0][1]).toMatchObject({ payment_id: "pay-1", invoice_version: 7 });
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/mark-invoice-paid", expect.objectContaining({ invoice_version: 8, paid_on: "2026-12-12", amount: 1190000 })]);
  });

  it("a payment the snapshot does not have is refused before any command", async () => {
    const { ctx, llamadas } = fake();
    await expect(ejecutar({ k: "cobro_quitar", folio: 101, pagoId: "nope" }, ctx, snap())).rejects.toThrow(/No encuentro ese cobro/);
    expect(llamadas).toHaveLength(0);
  });
});

describe("«Quitar este pago»: a payment sent straight to the supplier", () => {
  const conPago = (): PanelSnapshot => {
    const S = snap();
    S.movimientos.socios[0] = { ...S.movimientos.socios[0], id: "t1", version: 2, pagado_a: "proveedor", asignado: 1800000, fecha: "2026-12-03", monto: 1800000, asignaciones: [{ id: "al-1", monto: 1800000, nota: null, destino: { tipo: "supplier_order", id: "so-1", etiqueta: "Proveedor Demo" } }] };
    S.pedidos.items[0] = { ...S.pedidos.items[0], version: 5, pagado_el: "2026-12-03", pagado_el_dicho: "2026-12-03", pagado_por: "sebastian", monto_clp: 1800000, ya_transfirio_clp: 1800000 };
    return S;
  };
  it("empties the split, removes the entrega with the reason, opens the order again; the undo restores, re-splits and re-pays in that order", async () => {
    const { ctx, llamadas } = fake({ "allocate-partner-transfer": { version: 3 }, "remove-partner-transfer": { version: 4 }, "restore-partner-transfer": { version: 5 }, "upsert-supplier-order": { version: 6 } });
    const h = await ejecutar({ k: "pago_directo_quitar", id: "t1", motivo: "se pagó dos veces" }, ctx, conPago());
    expect(rutas(llamadas)).toEqual(["allocate-partner-transfer", "remove-partner-transfer", "upsert-supplier-order"]);
    expect(llamadas[0][1]).toMatchObject({ transfer_id: "t1", expected_version: 2, allocations: [] });
    expect(llamadas[1][1]).toMatchObject({ transfer_id: "t1", expected_version: 3, reason: "se pagó dos veces" });
    expect(llamadas[2][1]).toMatchObject({ order_id: "so-1", expected_version: 5, paid_by: null });
    expect(llamadas[2][1]).not.toHaveProperty("paid_on");
    await h.deshacer!();
    expect(rutas(llamadas).slice(3)).toEqual(["restore-partner-transfer", "allocate-partner-transfer", "upsert-supplier-order"]);
    expect(llamadas[3][1]).toMatchObject({ expected_version: 4 });
    expect(llamadas[4][1]).toMatchObject({ expected_version: 5, allocations: [{ amount_clp: 1800000, supplier_order_id: "so-1" }] });
    expect(llamadas[5][1]).toMatchObject({ order_id: "so-1", expected_version: 6, paid_on: "2026-12-03", paid_by: "sebastian" });
  });

  it("an entrega paid to the company only takes the split out and removes it (no order is touched)", async () => {
    const S = conPago();
    S.movimientos.socios[0] = { ...S.movimientos.socios[0], pagado_a: "empresa", asignaciones: [{ id: "al-2", monto: 1800000, nota: null, destino: { tipo: "expense", id: "ex-1", etiqueta: "Gasto" } }] };
    const { ctx, llamadas } = fake({ "allocate-partner-transfer": { version: 3 } });
    await ejecutar({ k: "pago_directo_quitar", id: "t1", motivo: "x" }, ctx, S);
    expect(rutas(llamadas)).toEqual(["allocate-partner-transfer", "remove-partner-transfer"]);
  });

  it("if the removal is refused the split is put back", async () => {
    const llamadas: Llamada[] = [];
    const ctx: Ctx = { send: vi.fn(async (p, b) => { llamadas.push([p, b]); if (p.endsWith("remove-partner-transfer")) throw new Error("no se puede"); return { version: 3 }; }), attach: vi.fn(), attachOc: vi.fn(), removeOc: vi.fn() };
    await expect(ejecutar({ k: "pago_directo_quitar", id: "t1", motivo: "x" }, ctx, conPago())).rejects.toThrow("no se puede");
    expect(rutas(llamadas)).toEqual(["allocate-partner-transfer", "remove-partner-transfer", "allocate-partner-transfer"]);
    expect(llamadas[2][1]).toMatchObject({ allocations: [{ amount_clp: 1800000, supplier_order_id: "so-1" }] });
  });

  it("refuses when the entrega says it was split but not to what", async () => {
    const S = conPago();
    S.movimientos.socios[0] = { ...S.movimientos.socios[0], asignaciones: [] };
    const { ctx, llamadas } = fake();
    await expect(ejecutar({ k: "pago_directo_quitar", id: "t1", motivo: "x" }, ctx, S)).rejects.toThrow(AccionError);
    expect(llamadas).toHaveLength(0);
  });
});

describe("importaciones: the sales a document paid for, and its class", () => {
  it("compra_reparto → allocate-purchase per document with the shares; undo puts each document's earlier shares back (none = empty)", async () => {
    const { ctx, llamadas } = fake();
    const reparto = [{ opportunity_id: "c1", share: 0.6 }, { opportunity_id: "c2", share: 0.4 }];
    const h = await ejecutar({ k: "compra_reparto", documentos: [{ id: "d1", nombre: "DIN", antes: [] }, { id: "d2", nombre: "Flete", antes: [{ opportunity_id: "c9", share: 1 }] }], reparto }, ctx, snap());
    expect(llamadas.map((x) => x[1])).toEqual([expect.objectContaining({ purchase_document_id: "d1", allocations: reparto }), expect.objectContaining({ purchase_document_id: "d2", allocations: reparto })]);
    await h.deshacer!();
    expect(llamadas[2][1]).toMatchObject({ purchase_document_id: "d1", allocations: [] });
    expect(llamadas[3][1]).toMatchObject({ purchase_document_id: "d2", allocations: [{ opportunity_id: "c9", share: 1 }] });
  });

  it("compra_clase → reclassify-purchase; undo → the other class", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "compra_clase", id: "d1", nombre: "Flete Ficticio", a: "mercaderia" }, ctx, snap());
    expect(llamadas[0][1]).toMatchObject({ purchase_document_id: "d1", classification: "mercaderia" });
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ purchase_document_id: "d1", classification: "gasto" });
  });
});
