import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocViewer } from "./DocViewer";
import { OperatorApiError } from "../../../api/operatorClient";
import { Papeles } from "./VentaFicha";
import type { OcCase } from "../financeApi";

const doc = (n: string) => ({ document_id: `d-${n}`, original_filename: `${n}.pdf`, attached_at: "2026-12-01T10:00:00Z", document_number: n });
const sale = (po: unknown[]) => ({ opportunity_id: "c1", title: "Venta de prueba", org_name: "Cliente Ficticio", purchase_orders: po, supplier_orders: [] }) as unknown as OcCase;
afterEach(() => vi.unstubAllGlobals());

function stub() {
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = u.includes("facturas-venta") ? { period: null, rows: [{ id: "i1", case: { id: "c1" }, documents: [{ id: "f1", kind: "factura", filename: "factura-1.pdf", content_type: "application/pdf", byte_size: 1, attached_at: "2026-12-02T10:00:00Z", attached_by: "x" }] }], totals: {} }
      : u.includes("/gastos") ? { rows: [] } : {};
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
  }));
}

describe("Papeles", () => {
  it("lists the OC and the sales invoice, and names what is missing", async () => {
    stub();
    render(<Papeles c={sale([doc("1146")])} onChanged={() => {}} />);
    expect(await screen.findByText("factura-1.pdf")).toBeInTheDocument();
    expect(screen.getByText("1146.pdf")).toBeInTheDocument();
    expect(screen.getByText("Falta el pedido al proveedor")).toBeInTheDocument();
    fireEvent.click(screen.getByText("1146.pdf"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
  it("says «Falta la OC del cliente» with an attach button when there is none", async () => {
    stub();
    render(<Papeles c={sale([])} onChanged={() => {}} />);
    expect(screen.getByText("Falta la OC del cliente")).toBeInTheDocument();
  });
});

describe("Papeles: registered but without its file", () => {
  it("names the invoice and the supplier order that exist without a PDF instead of calling them missing", async () => {
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const body = u.includes("facturas-venta") ? { period: null, rows: [{ id: "i9", folio: 4321, case: { id: "c1" }, documents: [] }], totals: {} } : u.includes("/gastos") ? { rows: [] } : {};
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    const c = { ...sale([]), steps: [{ key: "pedido", label: "Pedido al proveedor", state: "hecho", note: "Pedido a Proveedor Ficticio", date: "2026-12-14" }] } as unknown as OcCase;
    render(<Papeles c={c} onChanged={() => {}} />);
    expect(await screen.findByText("Factura 4321 registrada, falta su PDF")).toBeInTheDocument();
    expect(screen.getByText("Pedido registrado, falta su archivo")).toBeInTheDocument();
    expect(screen.queryByText("Falta la factura de venta")).toBeNull();
    expect(screen.queryByText("Falta el pedido al proveedor")).toBeNull();
  });
});

describe("Papeles: the supplier order's own files", () => {
  it("lists the OC and proforma attached to the supplier order under «Pedido al proveedor», its invoice under purchases", async () => {
    const fd = (id: string, kind: string, filename: string) => ({ id, kind, filename, content_type: "application/pdf", byte_size: 1, attached_at: "2026-12-08T10:00:00Z", attached_by: "x" });
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const u = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const body = u.includes("facturas-venta") ? { period: null, rows: [], totals: {} }
        : u.includes("/gastos") ? { rows: [{ id: "g1", case: { id: "c1" }, refs: { supplier_order_id: "so1", purchase_document_ids: [] },
            documents: [fd("p1", "oc", "orden-ficticia.pdf"), fd("p2", "otro", "proforma-ficticia.pdf"), fd("p3", "factura", "factura-proveedor.pdf")] }] } : {};
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
    }));
    render(<Papeles c={sale([])} onChanged={() => {}} />);
    const pedido = (await screen.findByText("orden-ficticia.pdf")).closest("div")!;
    expect(pedido.querySelector("h4")?.textContent).toBe("Pedido al proveedor");
    expect(pedido.textContent).toContain("proforma-ficticia.pdf");
    expect(pedido.textContent).not.toContain("factura-proveedor.pdf");
    expect(screen.queryByText("Falta el pedido al proveedor")).toBeNull();
    expect(screen.getByText("factura-proveedor.pdf").closest("div")!.querySelector("h4")?.textContent).toBe("Facturas de compra y comprobantes");
  });
});

describe("DocViewer failure text", () => {
  const docs = [{ id: "a", kind: "oc", filename: "a.pdf", content_type: "application/pdf", byte_size: 0, attached_at: "2026-12-01", attached_by: "" }];
  const show = (err: unknown) => render(<DocViewer title="t" docs={docs} docId="a" onSelect={() => {}} onClose={() => {}} getUrl={() => Promise.reject(err)} />);
  it("says the file is not in storage on a 503", async () => {
    show(new OperatorApiError("x", 503));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/no está en el almacenamiento/));
  });
  it("says it is the connection when there is no answer", async () => {
    show(new TypeError("Failed to fetch"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/revisa tu conexión/));
  });
});
