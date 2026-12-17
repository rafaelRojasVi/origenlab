import { describe, expect, it } from "vitest";
import type { OcCase } from "../financeApi";
import { filterVentas, ventaRows } from "./ventasCalc";

const oc = (over: Partial<OcCase> = {}): OcCase => ({
  opportunity_id: "c1", title: "Cotización 09871-26 — Cliente Demo", org_name: "Cliente Demo S.A.", closed_on: "2026-12-01", purchase_orders: [], supplier_orders: [],
  steps: [], falta: { step: "pedido", text: "Pedir al proveedor", action: null }, terminada: false, total_con_iva: 119000, ganancia_real: null, cost_kind: null, ...over,
} as OcCase);
const doc = (n: string | null) => ({ document_id: "d1", opportunity_id: "c1", kind: "purchase_order" as const, document_number: n, original_filename: "OC 1.pdf", attached_at: "2026-12-02" });

describe("ventaRows", () => {
  it("joins the OC list with the money by case and names the client first", () => {
    const [r] = ventaRows([oc({ purchase_orders: [doc("2981")] })], [{ case_id: "c1", cobrado: 50000, por_cobrar: 69000 }]);
    expect(r).toMatchObject({ client: "Cliente Demo S.A.", quote: "09871-26", oc: "2981", total: 119000, cobrado: 50000, porCobrar: 69000, falta: "Pedir al proveedor" });
    expect(r.docs[0]).toMatchObject({ id: "d1", kind: "oc", content_type: "application/pdf" });
  });
  it("says «sin número» for a file without number and null when there is no OC; no money row stays «sin dato»", () => {
    expect(ventaRows([oc({ purchase_orders: [doc(null)] })], [])[0]).toMatchObject({ oc: "sin número", cobrado: null, porCobrar: null });
    expect(ventaRows([oc()], [])[0].oc).toBeNull();
  });
  it("filters by chip and search", () => {
    const rows = [
      ...ventaRows([oc()], [{ case_id: "c1", cobrado: 0, por_cobrar: 10 }]),
      ...ventaRows([oc({ opportunity_id: "c2", org_name: "Otro" })], [{ case_id: "c2", cobrado: 10, por_cobrar: 0 }]),
      ...ventaRows([oc({ opportunity_id: "c3", org_name: "Tercero", distributed_on: "2026-12-05" })], [{ case_id: "c3", cobrado: 10, por_cobrar: 0 }]),
    ];
    expect(filterVentas(rows, "cobrar", "").map((r) => r.id)).toEqual(["c1"]);
    expect(filterVentas(rows, "repartir", "").map((r) => r.id)).toEqual(["c2"]);
    expect(filterVentas(rows, "repartidas", "").map((r) => r.id)).toEqual(["c3"]);
    expect(filterVentas(rows, "todas", "terc").map((r) => r.id)).toEqual(["c3"]);
  });
});

describe("«repartir»", () => {
  it("does not treat an unknown balance as zero", () => {
    const rows = ventaRows([oc({ opportunity_id: "known" }), oc({ opportunity_id: "unknown" })], [{ case_id: "known", cobrado: 119000, por_cobrar: 0 }]);
    expect(filterVentas(rows, "repartir", "").map((r) => r.id)).toEqual(["known"]);
  });
});
