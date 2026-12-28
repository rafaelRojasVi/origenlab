/** Action → command mapping (path, body) and the inverse each «Deshacer» sends. Fictional ids only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ctxReal, ejecutar, type Accion, type Ctx } from "./acciones";

type Llamada = [string, Record<string, unknown>];

/** A fake `Ctx`: every command is recorded and answers with the ids a real one would. */
function fake(extra: Partial<Ctx["refs"]> = {}) {
  const llamadas: Llamada[] = [];
  const subidas: Array<[string, string, string]> = [];
  const ctx: Ctx = {
    send: vi.fn(async (path, body) => {
      llamadas.push([path, body]);
      return { invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-1", transfer_id: "tr-1", version: 4, expense_id: "ex-1", payment_group: "grp-1", cession_id: "ces-1", payout_id: "po-1" };
    }),
    attach: vi.fn(async (s, id, f) => { subidas.push([s, id, f.name]); return "doc-1"; }),
    refs: {
      factura: async () => ({ id: "inv-1", version: 7 }),
      caso: async () => ({ version: 3, anticipo: null, ocNeto: null, repartida: null }),
      traspasos: async (ids) => ids.map((id) => ({ id, version: 2, partner: "sebastian", direction: "in", date: "2026-12-10", amount_clp: 1000, paid_to: "empresa", notes: "n" }) as never),
      f29: async () => null,
      ...extra,
    },
  };
  return { ctx, llamadas, subidas };
}
const rutas = (l: Llamada[]) => l.map((x) => x[0].replace("/v2/commands/", ""));
const archivo = new File(["x"], "comp.pdf", { type: "application/pdf" });

describe("ejecutar: each action calls its existing command and says how to take it back", () => {
  it("cobro → mark-invoice-paid on the named invoice; undo → mark-invoice-unpaid; the receipt goes to the invoice", async () => {
    const { ctx, llamadas, subidas } = fake();
    const h = await ejecutar({ k: "cobro", folio: 101, fecha: "2026-12-10", monto: 5000, comprobante: archivo }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/mark-invoice-paid", expect.objectContaining({ invoice_id: "inv-1", invoice_version: 7, paid_on: "2026-12-10", amount: 5000 })]);
    expect(subidas).toEqual([["invoice", "inv-1", "comp.pdf"]]);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["mark-invoice-paid", "remove-finance-document", "mark-invoice-unpaid"]);
    expect(llamadas[2][1]).toMatchObject({ invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-1" });
  });

  it("anticipo → set-case-advance-received; undo clears it (the sale had none)", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "anticipo", casoId: "caso-1", fecha: "2026-12-10", monto: 5000 }, ctx);
    expect(llamadas[0][1]).toMatchObject({ opportunity_id: "caso-1", opportunity_version: 3, advance_received_on: "2026-12-10", advance_received_clp: 5000 });
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ advance_received_on: null, advance_received_clp: null });
  });

  it("anticipo on a sale that already has one is refused: the command replaces, it does not add", async () => {
    const { ctx, llamadas } = fake({ caso: async () => ({ version: 3, anticipo: { on: "2026-11-01", clp: 700 }, ocNeto: null, repartida: null }) });
    await expect(ejecutar({ k: "anticipo", casoId: "caso-1", fecha: "2026-12-10", monto: 5000 }, ctx)).rejects.toThrow(/ya tiene un anticipo/);
    expect(llamadas).toHaveLength(0);
  });

  it("pago_pedidos to the company → pay-orders-by-partner; undo clears the split then removes the transfer", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "pago_pedidos", pedidoIds: ["o1", "o2"], pagadoA: "empresa", fecha: "2026-12-10", monto: 9000, proveedor: "Proveedor Ficticio" }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/pay-orders-by-partner", expect.objectContaining({ order_ids: ["o1", "o2"], paid_to: "empresa", transferred_on: "2026-12-10", amount_clp: 9000 })]);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["pay-orders-by-partner", "allocate-partner-transfer", "remove-partner-transfer"]);
    expect(llamadas[1][1]).toMatchObject({ allocations: [], expected_version: 4 });
  });

  it("pago_pedidos paid to the supplier has no undo (the orders were re-costed)", async () => {
    const { ctx } = fake();
    const h = await ejecutar({ k: "pago_pedidos", pedidoIds: ["o1"], pagadoA: "proveedor", fecha: "2026-12-10", monto: 9000, proveedor: "Proveedor Ficticio" }, ctx);
    expect(h.deshacer).toBeNull();
  });

  it("pago_filas → add-row-payment with the lines; undo → remove-row-payment", async () => {
    const { ctx, llamadas } = fake();
    const lineas = [{ subject_kind: "purchase_invoice", subject_id: "p1", amount_clp: 400 }] as never;
    const h = await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "sebastian", lineas }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/add-row-payment", expect.objectContaining({ paid_on: "2026-12-10", paid_by: "sebastian", lines: lineas })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-row-payment", expect.objectContaining({ payment_group: "grp-1" })]);
  });

  it("gasto → upsert-expense; undo → remove-expense with the version it answered", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "gasto", fecha: "2026-12-10", categoria: "oficina", detalle: " Resmas ", monto: 3000, pagoCon: "tatiana" }, ctx);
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
    const h = await ejecutar({ k: "traspaso", tipo, fecha: "2026-12-10", monto: 2000, registra: "tatiana" }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/upsert-partner-transfer", expect.objectContaining({ partner, direction, transferred_on: "2026-12-10", amount_clp: 2000, paid_to: "empresa" })]);
    expect(String(llamadas[0][1].note)).toContain("registrada por Tatiana");
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-partner-transfer", expect.objectContaining({ transfer_id: "tr-1", expected_version: 4 })]);
  });

  it("cesion → cede-invoice + record-cession-payout; undo takes both back", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "cesion", folio: 101, fecha: "2026-12-10", factora: " Financiera Ficticia ", factoraRut: "", deposito: 8000 }, ctx);
    expect(rutas(llamadas)).toEqual(["cede-invoice", "record-cession-payout"]);
    expect(llamadas[0][1]).toMatchObject({ invoice_id: "inv-1", expected_version: 7, factor_name: "Financiera Ficticia" });
    expect(llamadas[0][1]).not.toHaveProperty("factor_rut");
    expect(llamadas[1][1]).toMatchObject({ cession_id: "ces-1", amount_received: 8000, retained_amount: 0 });
    await h.deshacer!();
    expect(rutas(llamadas).slice(2)).toEqual(["remove-cession-payout", "undo-invoice-cession"]);
  });

  it("f29 → record-tax-period (with the version when the month exists); no undo", async () => {
    const { ctx, llamadas } = fake({ f29: async () => ({ version: 5 }) });
    const h = await ejecutar({ k: "f29", periodo: "2026-11", fecha: "2026-12-10", monto: 6000 }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/record-tax-period", expect.objectContaining({ period: "2026-11", expected_version: 5, paid_on: "2026-12-10", paid_amount: 6000 })]);
    expect(h.deshacer).toBeNull();
  });

  it("confirmar → confirm-partner-transfer once per id; no undo (no «unconfirm» command)", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "confirmar", ids: ["a", "b"] }, ctx);
    expect(llamadas.map((l) => l[1].transfer_id)).toEqual(["a", "b"]);
    expect(rutas(llamadas)).toEqual(["confirm-partner-transfer", "confirm-partner-transfer"]);
    expect(h.deshacer).toBeNull();
  });

  it("editar_traspaso → upsert-partner-transfer keeping the rest; undo writes the old values", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "editar_traspaso", id: "t9", monto: 1500 }, ctx);
    expect(llamadas[0][1]).toMatchObject({ transfer_id: "t9", expected_version: 2, partner: "sebastian", direction: "in", transferred_on: "2026-12-10", amount_clp: 1500, paid_to: "empresa", transfer_notes: "n" });
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ transfer_id: "t9", expected_version: 4, amount_clp: 1000 });
  });

  it("quitar_traspaso → remove-partner-transfer; undo → restore-partner-transfer", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "quitar_traspaso", id: "t9", motivo: "Duplicada" }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/remove-partner-transfer", expect.objectContaining({ transfer_id: "t9", expected_version: 2, reason: "Duplicada" })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/restore-partner-transfer", expect.objectContaining({ transfer_id: "t9", expected_version: 4 })]);
  });

  it("adjuntar → the document endpoint; undo → remove-finance-document", async () => {
    const { ctx, llamadas, subidas } = fake();
    const h = await ejecutar({ k: "adjuntar", sujeto: "partner_transfer", id: "t9", archivo }, ctx);
    expect(subidas).toEqual([["partner_transfer", "t9", "comp.pdf"]]);
    await h.deshacer!();
    expect(llamadas[0]).toEqual(["/v2/commands/remove-finance-document", expect.objectContaining({ document_id: "doc-1" })]);
  });

  it("monto_oc → set-won-amount; undo writes back the previous amount", async () => {
    const { ctx, llamadas } = fake({ caso: async () => ({ version: 3, anticipo: null, ocNeto: 900, repartida: null }) });
    const h = await ejecutar({ k: "monto_oc", casoId: "caso-1", neto: 1000, motivo: "La OC trae otro precio" }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/set-won-amount", expect.objectContaining({ opportunity_id: "caso-1", opportunity_version: 3, won_net: 1000, note: "La OC trae otro precio" })]);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ won_net: 900 });
  });

  it("repartida → set-case-distributed; undo writes back the previous day", async () => {
    const { ctx, llamadas } = fake({ caso: async () => ({ version: 3, anticipo: null, ocNeto: null, repartida: "2026-12-01" }) });
    const h = await ejecutar({ k: "repartida", casoId: "caso-1", dia: null }, ctx);
    expect(llamadas[0]).toEqual(["/v2/commands/set-case-distributed", expect.objectContaining({ opportunity_id: "caso-1", opportunity_version: 3, distributed_on: null })]);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ distributed_on: "2026-12-01" });
  });

  it("a receipt that fails to upload does not undo the saving: it says so", async () => {
    const { ctx } = fake();
    ctx.attach = vi.fn(async () => { throw new Error("boom"); });
    const h = await ejecutar({ k: "gasto", fecha: "2026-12-10", categoria: "oficina", detalle: "", monto: 3000, pagoCon: "tatiana", comprobante: archivo } as Accion, ctx);
    expect(h.mensaje).toContain("El comprobante no se subió");
  });
});

describe("ctxReal.send: one request, its own idempotency key", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("posts the body with an Idempotency-Key that is new for every call", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await ctxReal.send("/v2/commands/upsert-expense", { amount_clp: 1 });
    await ctxReal.send("/v2/commands/upsert-expense", { amount_clp: 1 });
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toContain("/v2/commands/upsert-expense");
    expect(calls[0][1].method).toBe("POST");
    const keys = calls.map((c) => (c[1].headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).not.toBe(keys[1]);
    expect(JSON.parse(String(calls[0][1].body))).toMatchObject({ amount_clp: 1 });
  });
});
