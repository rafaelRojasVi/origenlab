/** Test-only: the fictional snapshot plus the «Compras y gastos» rows the fixture leaves empty (an order, an SII purchase with no sale, a company expense). */
import type { GastoRow } from "../../nueva/gastosApi";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";

const base: GastoRow = {
  id: "", kind: "caso", date: "2026-12-05", supplier: "Proveedor Ficticio", description: null, currency: "CLP", neto: null, exento: null, iva: null, total: 100000, amount_kind: "real", case: null, paid_by: null, paid_on: null,
  paid: null, estado: "sin_fecha_de_pago", group: "caso", estimado: false, version: 1, source: "manual", refs: { supplier_order_id: null, purchase_document_ids: [], expense_id: null, tax_giro_id: null, transfer_id: null },
  allocated_clp: 0, pending_clp: 0, documents: [],
};

export function snapshotConSalidas(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.salidas.rows = [
    { ...base, id: "r-pedido", supplier: "Proveedor Demo", total: 3000000, estado: "por_pagar", version: 2, case: { id: S.ventas[0].caso_id, title: "Venta uno", org_name: "Cliente Ficticio" }, refs: { ...base.refs, supplier_order_id: "so-1" } },
    { ...base, id: "r-compra", supplier: "Compra Ficticia SpA", total: 238000, version: 3, refs: { ...base.refs, purchase_document_ids: ["pd-1"] } },
    { ...base, id: "r-gasto", kind: "empresa", group: "empresa", supplier: "Gasto Ficticio", total: 50000, version: 4, refs: { ...base.refs, expense_id: "ex-1" } },
  ];
  S.salidas.reviews = [{ order_id: "so-1", purchase_document_id: "pd-1", supplier: "Proveedor Demo", order_total: 3000000, document_total: 238000, folio: 77 }];
  return S;
}
