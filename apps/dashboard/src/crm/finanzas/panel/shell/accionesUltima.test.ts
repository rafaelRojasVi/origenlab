/** Last pass: a purchase document paid with Sebastián's money records his entrega in the same command; a company expense edit keeps its category, withholding and «sin IVA»; an F29 noted by mistake is removed and noted again. Fictional ids only. */
import { describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ejecutar, type Ctx } from "./acciones";

type Llamada = [string, Record<string, unknown>];
const rutas = (l: Llamada[]) => l.map((x) => x[0].replace("/v2/commands/", ""));
const archivo = new File(["x"], "comp.pdf", { type: "application/pdf" });

function fake(answer: Record<string, unknown> = {}) {
  const llamadas: Llamada[] = [];
  const subidas: Array<[string, string]> = [];
  const ctx: Ctx = {
    send: vi.fn(async (path, body) => { llamadas.push([path, body]); return { version: 7, expense_id: "ex-1", payment_group: "grp-1", partner_transfer_id: "tr-9", entrega_clp: 119_000, ...answer }; }),
    attach: vi.fn(async (s, id) => { subidas.push([s, id]); return `doc-${subidas.length}`; }),
    attachOc: vi.fn(async () => "oc"), removeOc: vi.fn(async () => undefined),
  };
  return { ctx, llamadas, subidas };
}
const lineas = [{ subject_kind: "purchase_document", subject_id: "pd-1", amount_clp: 119_000 }] as never;

describe("pago_filas con plata de Sebastián", () => {
  it("asks for his entrega in the same command, attaches the receipt to it too, and says it is por confirmar", async () => {
    const { ctx, llamadas, subidas } = fake();
    const h = await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "sebastian", lineas, comprobante: archivo, registra: "Tatiana Ficticia" }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0][1]).toMatchObject({ paid_by: "sebastian", with_partner_entrega: true, finance_document_id: "doc-1" });
    expect(subidas).toEqual([["purchase_document", "pd-1"], ["partner_transfer", "tr-9"]]);
    expect(h.mensaje).toMatch(/Entrega de Sebastián/);
    expect(h.mensaje).toMatch(/Lo confirma Sebastián/);
    await h.deshacer!();
    expect(rutas(llamadas)).toEqual(["add-row-payment", "remove-row-payment", "remove-finance-document", "remove-finance-document"]); // the one inverse takes the entrega back with the payment
  });
  it("says nothing new was put in when his entrega already covered the document, and Tatiana's payment asks for no entrega", async () => {
    const a = fake({ partner_transfer_id: null, entrega_clp: 0 });
    const h = await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "sebastian", lineas, registra: "Tatiana Ficticia" }, a.ctx, structuredClone(fixtureSnapshot));
    expect(h.mensaje).toMatch(/ya estaba entregado|ya estaba contado/);
    const b = fake();
    await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "tatiana", lineas }, b.ctx, structuredClone(fixtureSnapshot));
    expect(b.llamadas[0][1]).not.toHaveProperty("with_partner_entrega", true);
  });
  it("an order line never asks for the entrega (orders are paid with «Pago a proveedor» de Sebastián)", async () => {
    const { ctx, llamadas } = fake();
    await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "sebastian", lineas: [{ subject_kind: "supplier_order", subject_id: "so-1", amount_clp: 5 }] as never }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0][1]).not.toHaveProperty("with_partner_entrega", true);
  });
});

describe("gastos: categoría, retención y sin IVA", () => {
  it("a honorarios expense sends the withholding and «sin IVA» as fields, not in the note", async () => {
    const { ctx, llamadas } = fake();
    await ejecutar({ k: "gasto", fecha: "2026-12-10", categoria: "honorarios", detalle: "Diseño", monto: 100_000, pagoCon: "tatiana", retencion: 13_750, sinIva: true }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0][1]).toMatchObject({ category: "honorarios", amount_clp: 100_000, retencion_clp: 13_750, sin_iva: true, expense_notes: "Diseño" });
  });
  it("an edit sends the withholding and «sin IVA» it loaded, and its undo puts the old ones back", async () => {
    const { ctx, llamadas } = fake();
    const antes = { fecha: "2026-12-05", categoria: "honorarios", detalle: "", monto: 100_000, pagoCon: "tatiana" as const, retencion: 13_750, sinIva: true };
    const h = await ejecutar({ k: "gasto_editar", id: "ex-1", version: 4, fecha: "2026-12-06", categoria: "honorarios", detalle: "", monto: 120_000, pagoCon: "tatiana", retencion: 16_500, sinIva: true, antes }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0][1]).toMatchObject({ category: "honorarios", amount_clp: 120_000, retencion_clp: 16_500, sin_iva: true });
    await h.deshacer!();
    expect(llamadas[1][1]).toMatchObject({ amount_clp: 100_000, retencion_clp: 13_750, sin_iva: true });
  });
  it("an expense with no withholding sends sin_iva false and no retencion_clp", async () => {
    const { ctx, llamadas } = fake();
    const antes = { fecha: "2026-12-05", categoria: "software", detalle: "", monto: 5_000, pagoCon: null, retencion: 0, sinIva: false };
    await ejecutar({ k: "gasto_editar", id: "ex-1", version: 4, fecha: "2026-12-05", categoria: "software", detalle: "", monto: 5_000, pagoCon: null, retencion: 0, sinIva: false, antes }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0][1]).toMatchObject({ sin_iva: false });
    expect(llamadas[0][1]).not.toHaveProperty("retencion_clp");
  });
});

describe("Quitar este F29", () => {
  const antesF29 = { source: "f29", vat_debit: 190_000, vat_credit: 114_000, carried_credit: 0, ppm_rate: 0.00125, ppm_amount: 1_250, f29_total: 77_250, paid_on: "2026-12-12", paid_amount: 77_250, notes: "F29 ficticio" };
  it("remove-tax-period at the month's version with the reason; the undo notes the F29 again with the values the command answered", async () => {
    const { ctx, llamadas } = fake({ version: 2, before: antesF29 });
    const h = await ejecutar({ k: "f29_quitar", periodo: "2026-11", motivo: "Lo anoté por error", conPago: true }, ctx, structuredClone(fixtureSnapshot));
    expect(llamadas[0]).toEqual(["/v2/commands/remove-tax-period", expect.objectContaining({ period: "2026-11", expected_version: 1, clear_payment: true, note: "Lo anoté por error" })]);
    expect(h.mensaje).toMatch(/vuelve a «falta anotar»/);
    await h.deshacer!();
    expect(llamadas[1]).toEqual(["/v2/commands/record-tax-period", expect.objectContaining({
      period: "2026-11", expected_version: 2, vat_debit: 190_000, vat_credit: 114_000, carried_credit: 0, ppm_rate: 0.00125, ppm_amount: 1_250, f29_total: 77_250, paid_on: "2026-12-12", paid_amount: 77_250, tax_notes: "F29 ficticio" })]);
  });
  it("a month with no F29 noted cannot be removed", async () => {
    const { ctx } = fake();
    await expect(ejecutar({ k: "f29_quitar", periodo: "2026-03", motivo: "x", conPago: false }, ctx, structuredClone(fixtureSnapshot))).rejects.toThrow(/No encuentro/);
  });
});
