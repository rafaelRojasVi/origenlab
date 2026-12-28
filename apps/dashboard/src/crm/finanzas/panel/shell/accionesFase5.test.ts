/** Phase 5 saves: splitting an entrega, bringing a removed transfer back, an F29 typed by month, removing an agreement, attaching an order with its number, and every «Quitar» carrying the person's reason. Fictional ids only. */
import { describe, expect, it, vi } from "vitest";
import { conImpuestos } from "../impuestos/datosPrueba";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { MovimientoSocio, PanelSnapshot } from "../snapshot/types";
import { ejecutar, type Ctx } from "./acciones";

type Llamada = [string, Record<string, unknown>];
const rutas = (l: Llamada[]) => l.map((x) => x[0].replace("/v2/commands/", ""));

function fake() {
  const llamadas: Llamada[] = [];
  const ctx: Ctx = {
    send: vi.fn(async (path, body) => { llamadas.push([path, body]); return { version: 9, invoice_id: "inv-1", invoice_version: 8, payment_id: "pay-2" }; }),
    attach: vi.fn(async () => "doc-1"),
    attachOc: vi.fn(async () => "oc-9"),
    removeOc: vi.fn(async () => undefined),
  };
  return { ctx, llamadas };
}
/** A snapshot with one entrega to the company, already split in two lines, and one removed devolución. */
function snap(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  const base = S.movimientos.socios[1];
  const entrega: MovimientoSocio = {
    ...base, id: "ent-1", tipo: "entrega", tipo_texto: "Entrega", monto: 1_000_000, pagado_a: "empresa", asignado: 400_000, por_asignar: 600_000, version: 5,
    asignaciones: [{ id: "a1", monto: 300_000, nota: null, destino: { tipo: "supplier_order", id: "so-1", etiqueta: "Proveedor Demo" } }, { id: "a2", monto: 100_000, nota: "para ella", destino: { tipo: "retiro", id: null, etiqueta: "Retiro" } }],
  };
  const quitada: MovimientoSocio = { ...base, id: "q-1", estado: "quitada", version: 3, quitada_por: { at: "2026-12-20T10:00:00", by: "Operadora Uno", reason: "duplicada" } };
  S.movimientos.socios = [entrega, quitada];
  return S;
}

describe("Separar una entrega", () => {
  it("allocate-partner-transfer replaces the split at the row's version; «Deshacer» puts the old lines back at the new version", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "separar", id: "ent-1", lineas: [{ amount_clp: 700_000, supplier_order_id: "so-2" }, { amount_clp: 100_000, is_retiro: true }] }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/allocate-partner-transfer", expect.objectContaining({ transfer_id: "ent-1", expected_version: 5, allocations: [{ amount_clp: 700_000, supplier_order_id: "so-2" }, { amount_clp: 100_000, is_retiro: true }] })]);
    expect(h.mensaje).toMatch(/queda por separar \$\s?200\.000/);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ transfer_id: "ent-1", expected_version: 9, allocations: [{ amount_clp: 300_000, supplier_order_id: "so-1" }, { amount_clp: 100_000, is_retiro: true, note: "para ella" }] });
  });

  it("a split that covers the whole entrega says nothing is left", async () => {
    const { ctx } = fake();
    const h = await ejecutar({ k: "separar", id: "ent-1", lineas: [{ amount_clp: 1_000_000, expense_id: "g-1" }] }, ctx, snap());
    expect(h.mensaje).toMatch(/no queda nada por separar/);
  });
});

describe("«Mostrar quitadas» → «Restaurar»", () => {
  it("restore-partner-transfer at the row's version; «Deshacer» removes it again with a reason", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "traspaso_restaurar", id: "q-1" }, ctx, snap());
    expect(llamadas[0]).toEqual(["/v2/commands/restore-partner-transfer", expect.objectContaining({ transfer_id: "q-1", expected_version: 3 })]);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/remove-partner-transfer", expect.objectContaining({ transfer_id: "q-1", expected_version: 9, reason: expect.stringMatching(/Deshecho/) })]);
  });
});

describe("every «Quitar» sends the person's reason as the stored note", () => {
  it("a client payment, a supplier payment, an instalment and «el cliente ya pagó» carry the reason", async () => {
    const { ctx, llamadas } = fake();
    const S = snap();
    S.facturas.ventas[0] = { ...S.facturas.ventas[0], id: "inv-1", version: 7, folio: 101, pagos: [{ id: "pay-1", fecha: "2026-12-12", monto: 1190000, posible_liquidacion: false }] };
    await ejecutar({ k: "cobro_quitar", folio: 101, pagoId: "pay-1", motivo: "se anotó dos veces" }, ctx, S);
    await ejecutar({ k: "pago_quitar", grupo: "g-1", etiqueta: "Proveedor Demo", motivo: "era otra transferencia" }, ctx, S);
    await ejecutar({ k: "cuota_no_pagada", id: "q1", version: 2, numero: 1, fecha: "2026-12-01", monto: 5000, motivo: "no salió del banco" }, ctx, S);
    await ejecutar({ k: "cesion_cliente_no_pago", cesionId: "c-1", version: 2, fecha: "2026-12-10", motivo: "lo avisaron mal" }, ctx, S);
    expect(llamadas.map((l) => l[1].note)).toEqual(["se anotó dos veces", "era otra transferencia", "no salió del banco", "lo avisaron mal"]);
    expect(rutas(llamadas)).toEqual(["mark-invoice-unpaid", "remove-row-payment", "remove-tgr-instalment-payment", "remove-cession-client-payment"]);
  });

  it("an agreement out: remove-tgr-agreement with the reason; «Deshacer» records it again with the same instalments", async () => {
    const { ctx, llamadas } = fake();
    const S = conImpuestos();
    const c = S.impuestos.convenios[0];
    const h = await ejecutar({ k: "convenio_quitar", id: c.id, motivo: "era de otra empresa" }, ctx, S);
    expect(llamadas[0]).toEqual(["/v2/commands/remove-tgr-agreement", expect.objectContaining({ agreement_id: c.id, note: "era de otra empresa" })]);
    await h.deshacer!();
    expect(llamadas[1][0]).toBe("/v2/commands/record-tgr-agreement");
    expect(llamadas[1][1]).toMatchObject({ resolution: c.resolucion, agreed_on: c.acordado_el, giro_folios: c.giros, total_clp: c.total_clp });
    expect((llamadas[1][1].instalments as unknown[]).length).toBe(c.cuotas.length);
  });
});

describe("«Anotar el F29» de un mes", () => {
  it("a month with a row: record-tax-period at its version with only what was typed; «Deshacer» puts the old values back", async () => {
    const { ctx, llamadas } = fake();
    const S = conImpuestos();
    const h = await ejecutar({ k: "f29_mes", periodo: "2026-09", args: { f29_total: 120_000, ppm_amount: 600 } }, ctx, S);
    expect(llamadas[0]).toEqual(["/v2/commands/record-tax-period", { period: "2026-09", expected_version: 2, f29_total: 120_000, ppm_amount: 600 }]);
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ period: "2026-09", expected_version: 9, f29_total: 100_500, ppm_amount: 500 });
  });

  it("a month with no row is created without a version, and no command takes it back: «Deshacer» is not offered and the toast says so", async () => {
    const { ctx, llamadas } = fake();
    const h = await ejecutar({ k: "f29_mes", periodo: "2026-10", args: { f29_total: 50_000, paid_on: "2026-11-20", paid_amount: 50_000 } }, ctx, conImpuestos());
    expect(llamadas[0][1]).toEqual({ period: "2026-10", f29_total: 50_000, paid_on: "2026-11-20", paid_amount: 50_000 });
    expect(h.deshacer).toBeNull();
    expect(h.mensaje).toMatch(/«Deshacer» no está disponible/);
  });
});

describe("Adjuntar OC del cliente / pedido a proveedor", () => {
  it("from a case email with its number and note: the call carries the kind, the number and the note; «Deshacer» removes the document", async () => {
    const { ctx } = fake();
    const eleccion = { kind: "email" as const, source_record_id: "src-1", document_sha256: "abc", filename: "oc.pdf" };
    const h = await ejecutar({ k: "oc_adjuntar_con", casoId: "caso-1", eleccion, tipo: "purchase_order", numero: "4500-1", nota: "llegó por correo" }, ctx, snap());
    expect(ctx.attachOc).toHaveBeenCalledWith("caso-1", eleccion, { kind: "purchase_order", numero: "4500-1", nota: "llegó por correo" });
    expect(h.mensaje).toMatch(/OC N\.º 4500-1 adjuntado/);
    await h.deshacer!();
    expect(ctx.removeOc).toHaveBeenCalledWith("oc-9", expect.stringMatching(/Deshecho/));
  });

  it("our order to the supplier, from the computer: the same call with kind supplier_order", async () => {
    const { ctx } = fake();
    const archivo = { kind: "file" as const, file: new File(["x"], "pedido.pdf") };
    const h = await ejecutar({ k: "oc_adjuntar_con", casoId: "caso-1", eleccion: archivo, tipo: "supplier_order", numero: "", nota: "" }, ctx, snap());
    expect(ctx.attachOc).toHaveBeenCalledWith("caso-1", archivo, { kind: "supplier_order", numero: "", nota: "" });
    expect(h.mensaje).toMatch(/Pedido a proveedor adjuntado/);
  });
});
