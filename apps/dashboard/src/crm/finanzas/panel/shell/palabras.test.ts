/** The words shared by the sentence before saving and the toast after it (fictional data). */
import { describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ejecutar, type Ctx } from "./acciones";
import { PAGO_EMPRESA, PUSO_SEBASTIAN, SOLO_DIA } from "./palabras";
import { fraseConfirma } from "./yo";

const ctx = (): Ctx => ({ send: vi.fn(async () => ({ transfer_id: "tr-1", version: 1, payment_group: "g1", opportunity_version: 2 })), attach: async () => "doc", attachOc: async () => "oc", removeOc: async () => undefined });

describe("fraseConfirma", () => {
  it("a partner who registers: the other one confirms", () => {
    expect(fraseConfirma({ socio: "tatiana", nombre: "Tatiana Ficticia" }, "adelanto")).toBe("Lo confirma Sebastián desde su sesión: quien lo anota no puede confirmarlo.");
    expect(fraseConfirma({ socio: "sebastian", nombre: "Sebastián Ficticio" }, "devolucion")).toContain("Lo confirma Tatiana desde su sesión");
  });
  it("an administrator is told plainly, and which partner confirms depends on the kind", () => {
    const admin = { socio: null, nombre: "Admin Ficticio" };
    expect(fraseConfirma(admin, "entrega")).toBe("Entraste como Admin Ficticio, que no es uno de los socios, y no puedes confirmarlo. Lo confirma Tatiana desde su sesión.");
    expect(fraseConfirma(admin, "adelanto")).toContain("Lo confirma Sebastián");
    expect(fraseConfirma(admin, "devolucion")).toContain("Lo confirma Sebastián");
  });
});

describe("the toast after saving says what the form said before", () => {
  it("an adelanto: «guardado» (masculine) plus the very sentence about who confirms", async () => {
    const h = await ejecutar({ k: "traspaso", tipo: "adelanto", fecha: "2026-12-10", monto: 1000, registra: "Tatiana Ficticia" }, ctx(), structuredClone(fixtureSnapshot));
    expect(h.mensaje).toBe(`Adelanto de Tatiana guardado. ${fraseConfirma({ socio: "tatiana", nombre: "Tatiana Ficticia" }, "adelanto")}`);
  });
  it("a payment by Sebastián, a payment by the company and a day-only note use the shared sentences", async () => {
    const S = structuredClone(fixtureSnapshot);
    const a = await ejecutar({ k: "pago_pedidos", pedidoIds: ["so-1"], pagadoA: "empresa", fecha: "2026-12-10", monto: 1000, proveedor: "Proveedor Ficticio", registra: "Tatiana Ficticia" }, ctx(), S);
    expect(a.mensaje).toContain(PUSO_SEBASTIAN);
    expect(a.mensaje).toContain("Lo confirma Sebastián");
    const b = await ejecutar({ k: "pago_filas", fecha: "2026-12-10", pagoCon: "tatiana", lineas: [{ subject_kind: "supplier_order", subject_id: "so-1", amount_clp: 1000 }] }, ctx(), S);
    expect(b.mensaje).toContain(PAGO_EMPRESA);
    const c = await ejecutar({ k: "pedido_fecha", pedidos: [{ id: "so-1", version: 2, fecha_supuesta: null, import_estimate_clp: null }], dia: "2027-01-15" }, ctx(), S);
    expect(c.mensaje).toContain(SOLO_DIA);
  });
});
