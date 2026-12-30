/** Action → command mapping (path, body) and the inverse each «Deshacer» sends. Fictional ids only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";
import type { BulkRow } from "../../nueva/bulkApply";
import { AccionError, ctxReal, ejecutar, settleSent, type Accion, type Ctx } from "./acciones";

type Llamada = [string, Record<string, unknown>];

/** The snapshot the saves read their ids and versions from: the shared fictional fixture, with two sales (the first with an advance and an OC amount). */
function snap(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.facturas.ventas[0] = { ...S.facturas.ventas[0], id: "inv-1", version: 7, folio: 101 };
  S.ventas[0] = { ...S.ventas[0], caso_id: "caso-1", caso_version: 3 };
  S.ventas[1] = { ...S.ventas[1], caso_id: "caso-2", caso_version: 5, anticipo: { on: "2026-11-01", clp: 700 }, monto_oc: { neto: 900, motivo: "", antes: 800 }, repartida_el: "2026-12-01" };
  S.movimientos.socios[2] = { ...S.movimientos.socios[2], id: "t9", version: 2, socio: "sebastian", tipo: "entrega", fecha: "2026-12-10", monto: 1000, pagado_a: "empresa", notas: "n" };
  return S;
}

/** A fake `Ctx`: every command is recorded and answers with the ids a real one would. */
function fake() {
  const llamadas: Llamada[] = [];
  const subidas: Array<[string, string, string]> = [];
  const ctx: Ctx = {
    send: vi.fn(async (path, body) => {
      llamadas.push([path, body]);
      return { invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-1", transfer_id: "tr-1", version: 4, expense_id: "ex-1", payment_group: "grp-1", cession_id: "ces-1", payout_id: "po-1", opportunity_version: 9, balance_id: "bal-1", agreement_id: "agr-1" };
    }),
    attach: vi.fn(async (s, id, f) => { subidas.push([s, id, f.name]); return "doc-1"; }),
    attachOc: vi.fn(async () => "oc-1"),
    removeOc: vi.fn(async () => undefined),
  };
  return { ctx, llamadas, subidas };
}
const rutas = (l: Llamada[]) => l.map((x) => x[0].replace("/v2/commands/", ""));
const archivo = new File(["x"], "comp.pdf", { type: "application/pdf" });

describe("ejecutar: each action calls its existing command and says how to take it back", () => {
  it("cobro → mark-invoice-paid on the named invoice; undo → mark-invoice-unpaid; the receipt goes to the invoice", async () => {
    const { ctx, llamadas, subidas } = fake();
    const h = await ejecutar({ k: "cobro", folio: 101, fecha: "2026-12-10", monto: 5000, comprobante: archivo }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/mark-invoice-paid", expect.objectContaining({ invoice_id: "inv-1", invoice_version: 7, paid_on: "2026-12-10", amount: 5000 })]);
    expect(subidas).toEqual([["invoice", "inv-1", "comp.pdf"]]);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["mark-invoice-paid", "remove-finance-document", "mark-invoice-unpaid"]);
    expect(llamadas[2][1]).toMatchObject({ invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-1" });
  });

  it("anticipo → set-case-advance-received; undo clears it (the sale had none)", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "anticipo", casoId: "caso-1", fecha: "2026-12-10", monto: 5000 }, ctx, snap());
    expect(llamadas[0][1]).toMatchObject({ opportunity_id: "caso-1", opportunity_version: 3, advance_received_on: "2026-12-10", advance_received_clp: 5000 });
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ advance_received_on: null, advance_received_clp: null });
  });

  it("anticipo_ligar → link-advance-to-invoice with both versions; undo → unlink-advance-from-invoice with the versions and the payment it answered", async () => {
    const { ctx, llamadas } = fake();
    const S = snap();
    S.ventas[1] = { ...S.ventas[1], caso_id: "caso-2", caso_version: 5, anticipo: { on: "2026-12-02", clp: 700 } };
    S.facturas.ventas[0] = { ...S.facturas.ventas[0], id: "inv-1", version: 7, folio: 101 };
    const h = await ejecutar({ k: "anticipo_ligar", casoId: "caso-2", folio: 101 }, ctx, S);
    expect(llamadas[0]).toEqual(["/v2/commands/link-advance-to-invoice", expect.objectContaining({ opportunity_id: "caso-2", opportunity_version: 5, invoice_id: "inv-1", invoice_version: 7 })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/unlink-advance-from-invoice", expect.objectContaining({ opportunity_id: "caso-2", opportunity_version: 9, invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-1" })]);
    await expect(ejecutar({ k: "anticipo_ligar", casoId: "caso-1", folio: 101 }, ctx, snap())).rejects.toThrow(/ya no tiene un anticipo suelto/);
  });

  it("anticipo on a sale that already has one is refused unless the person agreed to replace it; the undo puts the old one back", async () => {
    const { ctx, llamadas } = fake();
    await expect(ejecutar({ k: "anticipo", casoId: "caso-2", fecha: "2026-12-10", monto: 5000 }, ctx, snap())).rejects.toThrow(/ya tiene un anticipo de \$\s700/);
    expect(llamadas).toHaveLength(0);
    const h = await ejecutar({ k: "anticipo", casoId: "caso-2", fecha: "2026-12-10", monto: 5000, reemplaza: true }, ctx, snap());
    expect(llamadas[0][1]).toMatchObject({ opportunity_id: "caso-2", opportunity_version: 5, advance_received_clp: 5000 });
    expect(h.mensaje).toMatch(/cambiado de \$\s700 a \$\s5\.000/);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ opportunity_version: 9, advance_received_on: "2026-11-01", advance_received_clp: 700 });
  });

  it("pago_pedidos to the company → pay-orders-by-partner; undo clears the split then removes the transfer", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "pago_pedidos", pedidoIds: ["o1", "o2"], pagadoA: "empresa", fecha: "2026-12-10", monto: 9000, proveedor: "Proveedor Ficticio" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/pay-orders-by-partner", expect.objectContaining({ order_ids: ["o1", "o2"], paid_to: "empresa", transferred_on: "2026-12-10", amount_clp: 9000 })]);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["pay-orders-by-partner", "allocate-partner-transfer", "remove-partner-transfer"]);
    expect(llamadas[1][1]).toMatchObject({ allocations: [], expected_version: 4 });
  });

  it("pago_pedidos paid to the supplier has no undo (the orders were re-costed)", async () => {
    const { ctx } = fake();
    const h = await ejecutar({ k: "pago_pedidos", pedidoIds: ["o1"], pagadoA: "proveedor", fecha: "2026-12-10", monto: 9000, proveedor: "Proveedor Ficticio" }, ctx, snap());
    expect(h.deshacer).toBeNull();
  });

  it("pago_filas → add-row-payment with the lines; undo → remove-row-payment", async () => {
    const { ctx, llamadas } = fake();
    const lineas = [{ subject_kind: "purchase_invoice", subject_id: "p1", amount_clp: 400 }] as never;
    const h = await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "sebastian", lineas }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/add-row-payment", expect.objectContaining({ paid_on: "2026-12-10", paid_by: "sebastian", lines: lineas })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-row-payment", expect.objectContaining({ payment_group: "grp-1" })]);
  });

  it("gasto → upsert-expense; undo → remove-expense with the version it answered", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "gasto", fecha: "2026-12-10", categoria: "oficina", detalle: " Resmas ", monto: 3000, pagoCon: "tatiana" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/upsert-expense", expect.objectContaining({ month: "2026-12-01", spent_on: "2026-12-10", category: "oficina", amount_clp: 3000, paid_by: "tatiana", expense_notes: "Resmas" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-expense", expect.objectContaining({ expense_id: "ex-1", expected_version: 4 })]);
  });

  it.each([
    ["entrega", "sebastian", "in"],
    ["devolucion", "sebastian", "out"],
    ["adelanto", "tatiana", "out"],
  ] as const)("traspaso %s → upsert-partner-transfer (%s, %s); undo → remove-partner-transfer", async (tipo, partner, direction) => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "traspaso", tipo, fecha: "2026-12-10", monto: 2000, registra: "Tatiana" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/upsert-partner-transfer", expect.objectContaining({ partner, direction, transferred_on: "2026-12-10", amount_clp: 2000, paid_to: "empresa" })]);
    expect(String(llamadas[0][1].note)).toContain("registrada por Tatiana");
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-partner-transfer", expect.objectContaining({ transfer_id: "tr-1", expected_version: 4 })]);
  });

  it("entrega_separada → upsert-partner-transfer + allocate-partner-transfer with the lines; undo empties the split and removes the entrega", async () => {
    const { ctx, llamadas } = fake();
    const lineas = [{ amount_clp: 700, supplier_order_id: "po-1" }, { amount_clp: 300, purchase_document_id: "pd-1" }];
    const h = await ejecutar({ k: "entrega_separada", fecha: "2026-12-10", monto: 1000, registra: "Tatiana", lineas }, ctx, snap());
    expect(rutas(llamadas)).toEqual(["upsert-partner-transfer", "allocate-partner-transfer"]);
    expect(llamadas[1][1]).toEqual(expect.objectContaining({ transfer_id: "tr-1", expected_version: 4, allocations: lineas }));
    expect(h.mensaje).toContain("separada en 2 compras");
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["upsert-partner-transfer", "allocate-partner-transfer", "allocate-partner-transfer", "remove-partner-transfer"]);
    expect(llamadas[2][1]).toEqual(expect.objectContaining({ allocations: [] }));
  });

  it("entrega_separada: when the split is refused the entrega is taken back and nothing stays saved", async () => {
    const { ctx, llamadas } = fake();
    (ctx.send as ReturnType<typeof vi.fn>).mockImplementation(async (path: string, body: Record<string, unknown>) => {
      llamadas.push([path, body]);
      if (path.endsWith("allocate-partner-transfer")) throw new AccionError("la línea pasa de lo que falta");
      return { transfer_id: "tr-1", version: 4 };
    });
    await expect(ejecutar({ k: "entrega_separada", fecha: "2026-12-10", monto: 1000, registra: "Tatiana", lineas: [{ amount_clp: 1000, supplier_order_id: "po-1" }] }, ctx, snap())).rejects.toThrow(/No quedó nada guardado/);
    expect(rutas(llamadas)).toEqual(["upsert-partner-transfer", "allocate-partner-transfer", "remove-partner-transfer"]);
  });

  it("cesion → cede-invoice + record-cession-payout; undo takes both back", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "cesion", folio: 101, fecha: "2026-12-10", factora: " Financiera Ficticia ", factoraRut: "", deposito: 8000 }, ctx, snap());
    expect(rutas(llamadas)).toEqual(["cede-invoice", "record-cession-payout"]);
    expect(llamadas[0][1]).toMatchObject({ invoice_id: "inv-1", expected_version: 7, factor_name: "Financiera Ficticia" });
    expect(llamadas[0][1]).not.toHaveProperty("factor_rut");
    expect(llamadas[1][1]).toMatchObject({ cession_id: "ces-1", amount_received: 8000, retained_amount: 0 });
    await h.deshacer!();
    expect(rutas(llamadas).slice(2)).toEqual(["remove-cession-payout", "undo-invoice-cession"]);
  });

  it("f29 → record-tax-period (with the version when the month exists); no undo", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "f29", periodo: "2026-11", fecha: "2026-12-10", monto: 6000 }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/record-tax-period", expect.objectContaining({ period: "2026-11", expected_version: 1, paid_on: "2026-12-10", paid_amount: 6000 })]);
    expect(h.deshacer).toBeNull();
  });

  it("confirmar → confirm-partner-transfer once per id; no undo (no «unconfirm» command)", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "confirmar", ids: ["m1", "t9"] }, ctx, snap());
    expect(llamadas.map((l) => l[1].transfer_id)).toEqual(["m1", "t9"]);
    expect(rutas(llamadas)).toEqual(["confirm-partner-transfer", "confirm-partner-transfer"]);
    expect(h.deshacer).toBeNull();
  });

  it("editar_traspaso → upsert-partner-transfer keeping the rest; undo writes the old values", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "editar_traspaso", id: "t9", monto: 1500 }, ctx, snap());
    expect(llamadas[0][1]).toMatchObject({ transfer_id: "t9", expected_version: 2, partner: "sebastian", direction: "in", transferred_on: "2026-12-10", amount_clp: 1500, paid_to: "empresa", transfer_notes: "n" });
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ transfer_id: "t9", expected_version: 4, amount_clp: 1000 });
  });

  it("quitar_traspaso → remove-partner-transfer; undo → restore-partner-transfer", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "quitar_traspaso", id: "t9", motivo: "Duplicada" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/remove-partner-transfer", expect.objectContaining({ transfer_id: "t9", expected_version: 2, reason: "Duplicada" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/restore-partner-transfer", expect.objectContaining({ transfer_id: "t9", expected_version: 4 })]);
  });

  it("adjuntar → the document endpoint; undo → remove-finance-document", async () => {
    const { ctx, llamadas, subidas } = fake();
    const h = await ejecutar({ k: "adjuntar", sujeto: "partner_transfer", id: "t9", archivo }, ctx, snap());
    expect(subidas).toEqual([["partner_transfer", "t9", "comp.pdf"]]);
    await h.deshacer!();
    expect(llamadas[0]).toEqual(["/v2/commands/remove-finance-document", expect.objectContaining({ document_id: "doc-1" })]);
  });

  it("monto_oc → set-won-amount; undo writes back the previous amount", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "monto_oc", casoId: "caso-2", neto: 1000, motivo: "La OC trae otro precio" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/set-won-amount", expect.objectContaining({ opportunity_id: "caso-2", opportunity_version: 5, won_net: 1000, note: "La OC trae otro precio" })]);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ opportunity_version: 9, won_net: 900 });
  });

  it("repartida → set-case-distributed; undo writes back the previous day", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "repartida", casoId: "caso-2", dia: null }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/set-case-distributed", expect.objectContaining({ opportunity_id: "caso-2", opportunity_version: 5, distributed_on: null })]);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ distributed_on: "2026-12-01" });
  });

  it("banco_anotar → record-bank-balance; undo → remove-bank-balance of the reading it made", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "banco_anotar", fecha: "2026-12-24", cuenta: "", monto: 1_340_000, nota: " cartola " }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/record-bank-balance", expect.objectContaining({ read_on: "2026-12-24", account: "todas", amount_clp: 1_340_000, balance_note: "cartola" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-bank-balance", expect.objectContaining({ balance_id: "bal-1" })]);
  });

  it("banco_quitar → remove-bank-balance with the reason; undo records the same reading again", async () => {
    const { ctx, llamadas } = fake();
    const S = snap();
    S.movimientos.resumen.saldo_banco_real = { id: "bal-0", clp: 700, fecha: "2026-12-24", cuenta: "Cuenta Uno", leido_por: "Persona Uno", detalle: "app del banco", fuente: "f" };
    const h = await ejecutar({ k: "banco_quitar", id: "bal-0", motivo: "mal leído" }, ctx, S);
    expect(llamadas[0]).toEqual(["/v2/commands/remove-bank-balance", expect.objectContaining({ balance_id: "bal-0", note: "mal leído" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/record-bank-balance", expect.objectContaining({ read_on: "2026-12-24", account: "Cuenta Uno", amount_clp: 700, balance_note: "app del banco" })]);
    await expect(ejecutar({ k: "banco_quitar", id: "otra", motivo: "x" }, ctx, S)).rejects.toThrow(AccionError);
  });

  it("convenio_anotar → record-tgr-agreement with its instalments; undo removes the agreement", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "convenio_anotar", resolucion: " R-1 ", fecha: "2026-12-10", giros: [9001], total: 60000, condonacion: true, nota: "", cuotas: [{ numero: 1, vence: "2027-01-31", monto: 30000 }, { numero: 2, vence: "2027-02-28", monto: 30000 }] }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/record-tgr-agreement", expect.objectContaining({ resolution: "R-1", agreed_on: "2026-12-10", giro_folios: [9001], total_clp: 60000, has_condonacion: true, instalments: [{ number: 1, due_on: "2027-01-31", amount_clp: 30000 }, { number: 2, due_on: "2027-02-28", amount_clp: 30000 }] })]);
    expect(llamadas[0][1]).not.toHaveProperty("agreement_note");
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-tgr-agreement", expect.objectContaining({ agreement_id: "agr-1" })]);
  });

  it("cuota_pagada / cuota_no_pagada are each other's undo", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "cuota_pagada", id: "q1", version: 1, numero: 3, fecha: "2026-12-10", monto: 30000 }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/record-tgr-instalment-payment", expect.objectContaining({ instalment_id: "q1", expected_version: 1, paid_on: "2026-12-10", paid_amount_clp: 30000 })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-tgr-instalment-payment", expect.objectContaining({ instalment_id: "q1", expected_version: 4 })]);
    const k = await ejecutar({ k: "cuota_no_pagada", id: "q1", version: 2, numero: 3, fecha: "2026-12-10", monto: 30000 }, ctx, snap());
    await k.deshacer!();
    expect(rutas(llamadas).slice(2)).toEqual(["remove-tgr-instalment-payment", "record-tgr-instalment-payment"]);
    expect(llamadas[3][1]).toMatchObject({ paid_on: "2026-12-10", paid_amount_clp: 30000 });
  });

  it("the cession's due day and «el cliente ya pagó» each come back with their inverse", async () => {
    const { ctx, llamadas } = fake();
    const v = await ejecutar({ k: "cesion_vence", cesionId: "ces-1", version: 2, dia: "2027-01-15", antes: "2027-01-10" }, ctx, snap());
    await v.deshacer!();
    expect(llamadas[0]).toEqual(["/v2/commands/set-cession-client-due", expect.objectContaining({ cession_id: "ces-1", expected_version: 2, client_due_on: "2027-01-15" })]);
    expect(llamadas[1][1]).toMatchObject({ expected_version: 4, client_due_on: "2027-01-10" });
    const p = await ejecutar({ k: "cesion_cliente_pago", cesionId: "ces-1", version: 2, fecha: "2026-12-20" }, ctx, snap());
    await p.deshacer!();
    expect(rutas(llamadas).slice(2)).toEqual(["record-cession-client-payment", "remove-cession-client-payment"]);
    const q = await ejecutar({ k: "cesion_cliente_no_pago", cesionId: "ces-1", version: 3, fecha: "2026-12-20" }, ctx, snap());
    await q.deshacer!();
    expect(rutas(llamadas).slice(4)).toEqual(["remove-cession-client-payment", "record-cession-client-payment"]);
    expect(llamadas[5][1]).toMatchObject({ paid_on: "2026-12-20" });
  });

  it("pedido_fecha sets the day on every order of the shipment and the undo puts back each one's own day", async () => {
    const { ctx, llamadas } = fake();
    const pedidos = [{ id: "o1", version: 2, fecha_supuesta: "2027-01-05", import_estimate_clp: null }, { id: "o2", version: 3, fecha_supuesta: null, import_estimate_clp: null }];
    const h = await ejecutar({ k: "pedido_fecha", pedidos, dia: "2027-01-20" }, ctx, snap());
    expect(llamadas.map((l) => [l[1].order_id, l[1].expected_version, l[1].assumed_pay_on])).toEqual([["o1", 2, "2027-01-20"], ["o2", 3, "2027-01-20"]]);
    await h.deshacer!();
    expect(llamadas.slice(2).map((l) => [l[1].order_id, l[1].assumed_pay_on])).toEqual([["o1", "2027-01-05"], ["o2", null]]);
  });

  it("envio_estimacion is set on the first order only; clearing it goes through every order that carries one", async () => {
    const { ctx, llamadas } = fake();
    const pedidos = [{ id: "o1", version: 2, fecha_supuesta: null, import_estimate_clp: null }, { id: "o2", version: 3, fecha_supuesta: null, import_estimate_clp: 500000 }];
    const h = await ejecutar({ k: "envio_estimacion", pedidos, clp: 900000 }, ctx, snap());
    expect(llamadas.map((l) => [l[1].order_id, l[1].import_estimate_clp])).toEqual([["o1", 900000]]);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ order_id: "o1", expected_version: 4, import_estimate_clp: null });
    const q = await ejecutar({ k: "envio_estimacion", pedidos, clp: null }, ctx, snap());
    expect(llamadas.slice(2).map((l) => l[1].order_id)).toEqual(["o2"]);
    await q.deshacer!();
    expect(llamadas[3][1]).toMatchObject({ order_id: "o2", import_estimate_clp: 500000 });
    // an edit of an estimate that already carried a day and author: the undo sends them back (the old one must not become the newest typed)
    const tipeado = [{ id: "o3", version: 2, fecha_supuesta: null, import_estimate_clp: 1000000, import_estimate_at: "2026-12-20T10:00:00+00:00", import_estimate_by_id: "op-1" }];
    const e = await ejecutar({ k: "envio_estimacion", pedidos: tipeado, clp: 900000 }, ctx, snap());
    await e.deshacer!();
    expect(llamadas[llamadas.length - 1][1]).toMatchObject({ order_id: "o3", import_estimate_clp: 1000000, restore_at: "2026-12-20T10:00:00+00:00", restore_by_operator_id: "op-1" });
    await expect(ejecutar({ k: "envio_estimacion", pedidos: [pedidos[0]], clp: null }, ctx, snap())).rejects.toThrow(AccionError);
  });

  it("quitar_archivo → remove-finance-document with the reason; undo → restore-finance-document", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "quitar_archivo", docId: "d9", nombre: "x.pdf", motivo: "Era de otra venta" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/remove-finance-document", expect.objectContaining({ document_id: "d9", note: "Era de otra venta" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/restore-finance-document", expect.objectContaining({ document_id: "d9" })]);
  });

  it("oc_adjuntar goes through the case document call and its undo removes it; oc_quitar has no undo", async () => {
    const { ctx } = fake();
    const h = await ejecutar({ k: "oc_adjuntar", casoId: "caso-1", archivo }, ctx, snap());
    expect(ctx.attachOc).toHaveBeenCalledWith("caso-1", archivo);
    await h.deshacer!();
    expect(ctx.removeOc).toHaveBeenCalledWith("oc-1", expect.any(String));
    const q = await ejecutar({ k: "oc_quitar", docId: "oc-2", nombre: "oc.pdf", motivo: "Duplicada" }, ctx, snap());
    expect(ctx.removeOc).toHaveBeenLastCalledWith("oc-2", "Duplicada");
    expect(q.deshacer).toBeNull();
  });

  it("a save that needs a row the snapshot does not have says so before sending anything", async () => {
    const { ctx, llamadas } = fake();
    await expect(ejecutar({ k: "cobro", folio: 999, fecha: "2026-12-10", monto: 1 }, ctx, snap())).rejects.toThrow(/No encuentro la factura 999/);
    await expect(ejecutar({ k: "repartida", casoId: "nada", dia: null }, ctx, snap())).rejects.toThrow(AccionError);
    await expect(ejecutar({ k: "quitar_traspaso", id: "nada", motivo: "x" }, ctx, snap())).rejects.toThrow(AccionError);
    expect(llamadas).toHaveLength(0);
  });

  it("a receipt that fails to upload does not undo the saving: it says so", async () => {
    const { ctx } = fake();
    ctx.attach = vi.fn(async () => { throw new Error("boom"); });
    const h = await ejecutar({ k: "gasto", fecha: "2026-12-10", categoria: "oficina", detalle: "", monto: 3000, pagoCon: "tatiana", comprobante: archivo } as Accion, ctx, snap());
    expect(h.mensaje).toContain("El comprobante no se subió");
  });
});

describe("ctxReal.send: one request, its own idempotency key", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("posts the body with an Idempotency-Key that follows the body: same body, same key; a changed body, a new key", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    // First try loses its answer (no settle): the second «Guardar» with the same body must replay.
    await ctxReal.send("/v2/commands/upsert-expense", { amount_clp: 1 });
    await ctxReal.send("/v2/commands/upsert-expense", { amount_clp: 1 });
    settleSent(); // it worked: the same body is now a new save
    await ctxReal.send("/v2/commands/upsert-expense", { amount_clp: 1 });
    await ctxReal.send("/v2/commands/upsert-expense", { amount_clp: 2 });
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls).toHaveLength(4);
    expect(calls[0][0]).toContain("/v2/commands/upsert-expense");
    expect(calls[0][1].method).toBe("POST");
    const keys = calls.map((c) => (c[1].headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[2]);
    expect(JSON.parse(String(calls[0][1].body))).toMatchObject({ amount_clp: 1 });
  });
});

describe("ejecutar: supplier orders and who paid (phase 2)", () => {
  const nuevo = { supplier_name: "Proveedor Nuevo", ordered_on: "2026-12-10", amount_original: 1000, currency: "USD", opportunity_id: "caso-1" };

  it("pedido_guardar (new) → upsert-supplier-order; undo → remove-supplier-order at the receipt's version", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "pedido_guardar", args: nuevo, antes: null }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/upsert-supplier-order", expect.objectContaining(nuevo)]);
    expect(h.mensaje).toMatch(/^Pedido agregado/);
    await h.deshacer!();
    expect(llamadas[1][0]).toBe("/v2/commands/remove-supplier-order");
    expect(llamadas[1][1]).toMatchObject({ expected_version: 4 });
  });

  it("pedido_guardar (edit) keeps the order's quote and its undo writes the old values back, clearing what the edit set", async () => {
    const { ctx, llamadas } = fake();
    const S = snap();
    const antes = { ...S.pedidos.items[0], cotizacion_id: "q-1" };
    await ejecutar({ k: "pedido_guardar", args: { ...nuevo, order_id: "so-1", expected_version: 2, paid_on: "2026-12-11" }, antes }, ctx, S);
    expect(llamadas[0][1]).toMatchObject({ order_id: "so-1", expected_version: 2, quote_id: "q-1", paid_on: "2026-12-11" });
    const h = await ejecutar({ k: "pedido_guardar", args: { ...nuevo, order_id: "so-1", expected_version: 2, paid_on: "2026-12-11" }, antes }, ctx, S);
    await h.deshacer!();
    const back = llamadas.at(-1)!;
    expect(back[0]).toBe("/v2/commands/upsert-supplier-order");
    expect(back[1]).toMatchObject({ order_id: "so-1", expected_version: 4, supplier_name: antes.proveedor, amount_original: 3000, currency: "USD", quote_id: "q-1", paid_by: null });
    expect(back[1]).not.toHaveProperty("paid_on"); // the day the first version said (none) is not invented
  });

  it("editing an estimated cost sends no is_estimate (it becomes the real order); its undo puts the flag back", async () => {
    const { ctx, llamadas } = fake();
    const S = snap();
    const antes = { ...S.pedidos.items[0], estimado: true };
    const h = await ejecutar({ k: "pedido_guardar", args: { ...nuevo, order_id: "so-1", expected_version: 2 }, antes }, ctx, S);
    expect(llamadas[0][1]).not.toHaveProperty("is_estimate");
    await h.deshacer!();
    expect(llamadas.at(-1)![1]).toMatchObject({ order_id: "so-1", is_estimate: true });
  });

  it("pedido_quitar → remove-supplier-order with the reason; undo → restore-supplier-order", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "pedido_quitar", id: "so-1", version: 2, nombre: "Proveedor Demo", motivo: "Duplicado" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/remove-supplier-order", expect.objectContaining({ order_id: "so-1", expected_version: 2, note: "Duplicado" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/restore-supplier-order", expect.objectContaining({ order_id: "so-1", expected_version: 4 })]);
  });

  it("pago_quitar → remove-row-payment; undo → restore-row-payment of the same group", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "pago_quitar", grupo: "g-1", etiqueta: "Proveedor Demo" }, ctx, snap());
    await h.deshacer!();
    expect(llamadas.map((l) => [l[0].replace("/v2/commands/", ""), l[1].payment_group])).toEqual([["remove-row-payment", "g-1"], ["restore-row-payment", "g-1"]]);
  });

  it("payee → upsert-supplier-payee (new: no version, no undo; edit: version, undo writes the old text back)", async () => {
    const { ctx, llamadas } = fake();
    const nueva = await ejecutar({ k: "payee", supplierKey: "proveedor demo", nombre: "Proveedor Demo", details: " Cuenta 1 ", version: null, antes: null }, ctx, snap());
    expect(llamadas[0][1]).toMatchObject({ supplier_key: "proveedor demo", details: "Cuenta 1" });
    expect(llamadas[0][1]).not.toHaveProperty("expected_version");
    expect(nueva.deshacer).toBeNull();
    const h = await ejecutar({ k: "payee", supplierKey: "nosotros", nombre: "nosotros", details: "Cuenta 2", version: 1, antes: "Cuenta 1" }, ctx, snap());
    expect(llamadas[1][1]).toMatchObject({ supplier_key: "nosotros", expected_version: 1 });
    await h.deshacer!();
    expect(llamadas[2][1]).toMatchObject({ supplier_key: "nosotros", details: "Cuenta 1", expected_version: 4 });
  });

  it("pago_pedidos paid direct to the supplier: undo clears the split, removes the transfer and puts each order back as it was", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "pago_pedidos", pedidoIds: ["so-1"], pagadoA: "proveedor", fecha: "2026-12-10", monto: 3000000, proveedor: "Proveedor Demo" }, ctx, snap());
    expect(h.deshacer).not.toBeNull();
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["pay-orders-by-partner", "allocate-partner-transfer", "remove-partner-transfer", "upsert-supplier-order"]);
    expect(llamadas[3][1]).toMatchObject({ order_id: "so-1", expected_version: 3, amount_original: 3000, currency: "USD", amount_clp: 3000000, paid_by: null });
    expect(llamadas[3][1]).not.toHaveProperty("paid_on");
  });

  it("pagado_por / pagado_el → set-paid-by / set-paid-on; undo sends what was there before", async () => {
    const { ctx, llamadas } = fake();
    const por = await ejecutar({ k: "pagado_por", sujeto: "supplier_order", id: "so-1", version: 2, nombre: "Demo", valor: "sebastian", antes: null }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/set-paid-by", expect.objectContaining({ subject_kind: "supplier_order", subject_id: "so-1", expected_version: 2, paid_by: "sebastian" })]);
    await por.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ expected_version: 4, paid_by: null });
    const el = await ejecutar({ k: "pagado_el", sujeto: "expense", id: "ex-9", version: 5, nombre: "Gasto", valor: "2026-12-10", antes: "2026-12-01" }, ctx, snap());
    expect(llamadas[2]).toEqual(["/v2/commands/set-paid-on", expect.objectContaining({ subject_kind: "expense", subject_id: "ex-9", expected_version: 5, paid_on: "2026-12-10" })]);
    await el.deshacer!();
    expect(llamadas[3][1]).toMatchObject({ paid_on: "2026-12-01", expected_version: 4 });
  });

  const fila = (id: string, version: number): BulkRow => ({ id, kind: "expense", subjectId: `x-${id}`, version, paid_by: null, paid_on: null });
  it("pagado_lote → one set-paid-by + set-paid-on per row with progress; a failed row is reported and the rest stay done; undo goes back", async () => {
    const { ctx, llamadas } = fake();
    const avance: number[] = [];
    let fallas: unknown[] = [];
    const h = await ejecutar({ k: "pagado_lote", filas: [fila("a", 1), fila("b", 1)], cambio: { paid_by: "tatiana", paid_on: "2026-12-10" }, nombres: { a: "A", b: "B" }, progreso: (n) => avance.push(n), fallas: (f) => { fallas = f; } }, ctx, snap());
    expect(rutas(llamadas)).toEqual(["set-paid-by", "set-paid-on", "set-paid-by", "set-paid-on"]);
    expect(avance).toEqual([1, 2]);
    expect(fallas).toEqual([]);
    await h.deshacer!();
    expect(rutas(llamadas).slice(4)).toEqual(["set-paid-by", "set-paid-on", "set-paid-by", "set-paid-on"]);

    const mal = fake();
    mal.ctx.send = vi.fn(async (p, b) => { if (b.subject_id === "x-b") throw new Error("boom"); mal.llamadas.push([p, b]); return { version: 4 }; });
    const parcial = await ejecutar({ k: "pagado_lote", filas: [fila("a", 1), fila("b", 1)], cambio: { paid_by: "tatiana" }, nombres: { a: "A", b: "B" }, fallas: (f) => { fallas = f; } }, mal.ctx, snap());
    expect(parcial.mensaje).toMatch(/1 fila guardada, 1 con problema/);
    expect(fallas).toHaveLength(1);
    expect(fallas[0]).toMatchObject({ id: "b", nombre: "B" });
  });

  it("pagado_lote where every row fails is a refusal (the store reverts and shows it)", async () => {
    const { ctx } = fake();
    ctx.send = vi.fn(async () => { throw new Error("no"); });
    await expect(ejecutar({ k: "pagado_lote", filas: [fila("a", 1)], cambio: { paid_by: "tatiana" }, nombres: {} }, ctx, snap())).rejects.toBeInstanceOf(AccionError);
  });

  it("compra_enlace → link-order-document factura|distinta; undo → unlink-order-document with the link's version", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "compra_enlace", pedidoId: "so-1", documentoId: "pd-1", tipo: "distinta" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/link-order-document", expect.objectContaining({ supplier_order_id: "so-1", purchase_document_id: "pd-1", kind: "distinta" })]);
    await h.deshacer!();
    expect(llamadas[1][0]).toBe("/v2/commands/unlink-order-document");
    expect(llamadas[1][1]).toMatchObject({ expected_version: 4 });
  });

  it("compra_venta → allocate-purchase of each purchase to the sale (share 1); undo clears each split", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "compra_venta", documentos: [{ id: "pd-1", nombre: "A" }, { id: "pd-2", nombre: "B" }], casoId: "caso-1" }, ctx, snap());
    expect(llamadas.map((l) => l[1])).toEqual([expect.objectContaining({ purchase_document_id: "pd-1", allocations: [{ opportunity_id: "caso-1", share: 1 }] }), expect.objectContaining({ purchase_document_id: "pd-2" })]);
    await h.deshacer!();
    expect(llamadas.slice(2).map((l) => [l[1].purchase_document_id, l[1].allocations])).toEqual([["pd-1", []], ["pd-2", []]]);
  });
});


describe("a save that stops halfway leaves nothing behind", () => {
  it("pago_filas: when the payment is refused, the receipt that was already uploaded is taken off again", async () => {
    const { ctx, llamadas, subidas } = fake();
    ctx.send = vi.fn(async (path, body) => { llamadas.push([path, body]); if (path.endsWith("/add-row-payment")) throw new Error("refused"); return {}; });
    const linea = { subject_kind: "supplier_order", subject_id: "so-1", amount_clp: 1000 } as never;
    await expect(ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "sebastian", lineas: [linea], comprobante: archivo }, ctx, snap())).rejects.toThrow("refused");
    expect(subidas).toEqual([["supplier_order", "so-1", "comp.pdf"]]);
    expect(rutas(llamadas)).toEqual(["add-row-payment", "remove-finance-document"]);
  });

  it("cesion: when the deposit fails the cession is undone and the message says so", async () => {
    const { ctx, llamadas } = fake();
    ctx.send = vi.fn(async (path, body) => { llamadas.push([path, body]); if (path.endsWith("/record-cession-payout")) throw new Error("boom"); return { cession_id: "ces-1", version: 3 }; });
    await expect(ejecutar({ k: "cesion", folio: 101, fecha: "2026-12-10", factora: "Financiera Ficticia", factoraRut: "", deposito: 900 }, ctx, snap())).rejects.toThrow(/la cesión de la factura 101 se deshizo/);
    expect(rutas(llamadas)).toEqual(["cede-invoice", "record-cession-payout", "undo-invoice-cession"]);
    expect(llamadas[2][1]).toMatchObject({ cession_id: "ces-1", expected_version: 3 });
  });

  it("cesion: when the cession cannot be undone either, it says the invoice was left ceded with no deposit", async () => {
    const { ctx } = fake();
    ctx.send = vi.fn(async (path) => { if (path.endsWith("/cede-invoice")) return { cession_id: "ces-1", version: 3 }; throw new Error("down"); });
    await expect(ejecutar({ k: "cesion", folio: 101, fecha: "2026-12-10", factora: "Financiera Ficticia", factoraRut: "", deposito: 900 }, ctx, snap())).rejects.toThrow(/quedó cedida sin depósito/);
  });

  it("editar_traspaso on a confirmed transfer says the undo does not give the confirmation back", async () => {
    const { ctx } = fake();
    const S = snap();
    S.movimientos.socios[2] = { ...S.movimientos.socios[2], estado: "confirmada" };
    const h = await ejecutar({ k: "editar_traspaso", id: "t9", monto: 2000 }, ctx, S);
    expect(h.mensaje).toMatch(/no la confirmación/);
  });
});
