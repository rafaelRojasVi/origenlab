import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { ComoPersona } from "../shell/personaPrueba";
import { loadPanelSnapshot } from "../snapshot/loader";
import { PanelProvider } from "../shell/store";
import { Toaster } from "../../../ui";
import { PapelesTab } from "./index";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));

beforeEach(() => {
  window.scrollTo = vi.fn();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});
const montar = () => render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><PapelesTab /><Toaster /></PanelProvider>);
const chip = (n: RegExp) => screen.getByRole("button", { name: n });

describe("PapelesTab", () => {
  it("shows the four views with their counts, one table at a time", () => {
    montar();
    expect(chip(/^Facturas de venta/)).toHaveTextContent("(2)");
    expect(chip(/^Facturas de compra/)).toHaveTextContent("(1)");
    expect(chip(/^Por emitir/)).toHaveTextContent("(1)");
    expect(chip(/^Faltan/)).toHaveTextContent("(4)"); // the missing cost, plus a client OC missing on three sales
    expect(screen.getAllByRole("table", { name: /Facturas de venta/ })).toHaveLength(1);
    fireEvent.click(chip(/^Facturas de compra/));
    expect(screen.getByRole("table", { name: /Facturas de compra/ })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: /Facturas de venta/ })).not.toBeInTheDocument();
  });

  it("on a phone the paid invoices fold under «Ya pagadas o anuladas», the open ones stay in the list; on a desktop nothing folds", () => {
    const S = structuredClone(fixtureSnapshot);
    const paga = S.facturas.ventas.find((f) => f.saldo <= 0 && f.pagado > 0 && !f.cedida);
    const abierta = S.facturas.ventas.find((f) => f.saldo > 0);
    if (!paga || !abierta) throw new Error("fixture needs a paid and an open invoice");
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 639px"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
    render(<PanelProvider initial={S}><PapelesTab /></PanelProvider>);
    expect(screen.getByText(/^Ya pagadas o anuladas \(\d+\)/)).toBeInTheDocument();
    cleanup();
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
    render(<PanelProvider initial={S}><PapelesTab /></PanelProvider>);
    expect(screen.queryByText(/^Ya pagadas o anuladas/)).toBeNull();
  });

  it("«Por emitir» has no fake «Marcar emitida»: it says how an invoice enters and offers the real SII upload", () => {
    montar();
    fireEvent.click(chip(/^Por emitir/));
    expect(screen.queryByRole("button", { name: "Marcar emitida" })).toBeNull();
    expect(screen.getByRole("button", { name: "Subir CSV de ventas del SII" })).toBeEnabled();
    expect(screen.getByText(/Una factura se emite en el sitio del SII/)).toBeInTheDocument();
    expect(chip(/^Por emitir/)).toHaveTextContent("(1)"); // nothing moved
  });

  it("«No incluir» is a note on what to do on the SII's site, not a button; the purchases view uploads the SII file for real", () => {
    montar();
    fireEvent.click(chip(/^Facturas de compra/));
    expect(screen.queryByRole("button", { name: /No incluir/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Subir CSV de compras del SII" })).toBeEnabled();
  });

  it("links a sale invoice to its sale through the tab router", () => {
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getAllByRole("link", { name: "Cliente Ficticio" })[0]);
    expect(window.location.hash).toContain("00000000-0000-4000-8000-000000000001");
  });

  it("opens an invoice in a drawer with its files: they open, and a file can be attached", () => {
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getByText("N.º 101"));
    const d = screen.getByRole("dialog");
    expect(within(d).getByRole("region", { name: "Archivos del papel" })).toBeInTheDocument();
    expect(within(within(d).getByRole("region", { name: "Archivos del papel" })).getByRole("button", { name: /^(?!Adjuntar).*factura/i })).toBeInTheDocument(); // the file chip (the drawer has other buttons about the invoice now)
    expect(within(d).getByRole("region", { name: "Cobros anotados de la factura 101" })).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: /^Adjuntar archivo/ })).toBeEnabled();
    expect(screen.queryByText("Este papel todavía no se abre aquí")).toBeNull();
  });

  it("a file opens in the shared viewer, which asks the API by the row it hangs on (never by a path)", async () => {
    const pedidos: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { pedidos.push(String(u)); return new Response(JSON.stringify({ url: "http://127.0.0.1:1/f.pdf", expires_in: 60, filename: "d3.pdf" }), { status: 200, headers: { "Content-Type": "application/json" } }); }));
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getAllByRole("button", { name: /^(?!Adjuntar).*factura/i })[0]);
    expect(await screen.findByRole("dialog")).toHaveTextContent("d3.pdf");
    await waitFor(() => expect(pedidos.some((u) => /finance-documents\/d3\/url\?subject_kind=invoice&subject_id=inv-1/.test(u))).toBe(true));
    vi.unstubAllGlobals();
  });

  it("«Otros papeles» lists the supplier orders with their papers", () => {
    montar();
    expect(chip(/^Otros papeles/)).toHaveTextContent("(1)");
    fireEvent.click(chip(/^Otros papeles/));
    const t = screen.getByRole("table", { name: /Pedidos a proveedor y sus papeles/ });
    expect(within(t).getByText(/Proveedor Demo — pedido 7-26/)).toBeInTheDocument();
    expect(within(t).getByRole("button", { name: /aduana/i })).toBeInTheDocument();
  });

  it("attaching a file to a row sends it to that row; removing one asks for a reason and takes the file off with it", async () => {
    const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({}));
    const attach = vi.fn(async () => "doc-new");
    vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(fixtureSnapshot));
    render(<ComoPersona><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={{ send, attach, attachOc: async () => "o", removeOc: async () => undefined }}><PapelesTab /><Toaster /></PanelProvider></ComoPersona>);
    const tabla = screen.getAllByRole("table")[0];
    const pick = tabla.querySelector<HTMLInputElement>('input[type="file"]')!;
    const archivo = new File(["x"], "nuevo.pdf", { type: "application/pdf" });
    fireEvent.change(pick, { target: { files: [archivo] } });
    await waitFor(() => expect(attach).toHaveBeenCalledWith("invoice", expect.stringMatching(/^inv-/), archivo, "factura"));
    fireEvent.click(within(tabla).getAllByRole("button", { name: /^(?!Adjuntar).*factura/i })[0]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ url: "http://127.0.0.1:1/f.pdf", expires_in: 60, filename: "d3.pdf" }), { status: 200, headers: { "Content-Type": "application/json" } })));
    fireEvent.click(await screen.findByRole("button", { name: "Quitar" }));
    fireEvent.change(await screen.findByLabelText(/Motivo/), { target: { value: "Era de otra venta" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Entiendo las consecuencias/ }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Quitar" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/remove-finance-document", expect.objectContaining({ document_id: "d3", note: "Era de otra venta" })));
    vi.unstubAllGlobals();
  });

  it("orders the chips by use and, on a phone, shows the first ones with a clear «Más (n)» for the rest", () => {
    montar();
    const nombres = within(screen.getByRole("group", { name: "Qué papeles ver" })).getAllByRole("button").map((b) => b.textContent ?? "").filter((t) => /\(\d+\)|Importaciones/.test(t));
    expect(nombres[0]).toMatch(/^Facturas de venta/); // the most used first
    expect(nombres.findIndex((t) => /^Faltan/.test(t))).toBeLessThan(nombres.findIndex((t) => /^Importaciones/.test(t)));
    const mas = screen.getByRole("button", { name: /^Más \(\d+\)$/ });
    expect(mas).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(mas);
    expect(screen.getByRole("button", { name: "Menos" })).toHaveAttribute("aria-expanded", "true");
  });

  it("the open view stays visible on a phone even when it is one of the «Más»", () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Más (5)" }));
    fireEvent.click(chip(/^Importaciones/));
    fireEvent.click(screen.getByRole("button", { name: "Menos" }));
    expect(chip(/^Importaciones/)).toHaveAttribute("aria-pressed", "true");
    expect(chip(/^Importaciones/).className).not.toMatch(/\bhidden\b/);
  });
});
