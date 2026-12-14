import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionState } from "../../api/authClient";
import { Toaster } from "../ui";
import { AuthSessionContext } from "../../context/AuthSessionContext";
import { clearResourceCache } from "../useResource";
import type { HoyData } from "./financeApi";
import { FinanzasHoyPage } from "./FinanzasHoyPage";

// Every value below is invented; the repository is public.
const NOW = new Date("2026-12-07T15:00:00Z");
const part = (id: string, label: string, amount: number) => ({
  order_id: id, version: 4, label, case_id: "case-" + id, quote_id: null, amount_clp: amount, currency: "CLP", amount_original: amount,
  ordered_on: "2026-12-02", supplier_name: "Proveedor Ficticio", expected_arrival_on: null, received_on: null, notes: null,
});
const series = Array.from({ length: 91 }, (_, day) => ({ day, date: "2026-12-07", balance: day < 10 ? -300_000 : 900_000, confirmed: day < 10 ? -300_000 : 400_000 }));
const DATA: HoyData = {
  today: "2026-12-07",
  sources: [{ key: "sii", connected: true, read_at: "2026-12-07T02:38:00Z" }, { key: "banco", connected: false, read_at: null }, { key: "dhl", connected: false, read_at: null }],
  money: {
    series, cells: [30, 60, 90].map((days) => ({ days, until: "2027-01-06", entra: 2_000_000, sale: 2_300_000, saldo: -300_000 })),
    low: { amount_clp: -300_000, on: "2026-12-07", day: 0, recovers_on: "2026-12-20" }, events: [{ date: "2026-12-10", label: "Cliente Ficticio · factura 5", amount_clp: 900_000, estimated: true, kind: "factura" }],
    meta: { month: "2026-12-01", meta_net: 6_000_000, ganado_net: 3_000_000, facturado_net: 1_000_000, sin_facturar_net: 2_000_000, pct: 50,
      sales: [{ case_id: "g1", label: "Instituto Ficticio · Balanza", net: 3_000_000, facturado_net: 1_000_000 }], ganado_sin_facturar_total_net: 2_500_000, en_negociacion_net: 9_000_000, en_negociacion_count: 3 },
    ganancia: { ganancia_net: 520_000, venta_net: 1_500_000, pct: 35, real_net: 380_000, estimado_net: 140_000,
      rows: [{ case_id: "g1", label: "Instituto Ficticio · Balanza", venta_net: 1_000_000, costo_net: 600_000, ganancia_net: 380_000, kind: "real" },
        { case_id: "g2", label: "Laboratorio Ficticio · Kit", venta_net: 500_000, costo_net: 350_000, ganancia_net: 140_000, kind: "estimado" }],
      sin_costo: [{ case_id: "g3", label: "Cliente Ficticio · Equipo", venta_net: 300_000 }] },
  },
  sebastian: {
    transferir: [{ id: "o1", supplier: "Proveedor Ficticio", ordered_on: "2026-12-02", amount_clp: 1_500_000, overdue_days: 5, source: "pedido_pdf", sin_venta: false,
      parts: [part("o1", "Instituto Ficticio · Balanza", 1_000_000), part("o2", "Laboratorio Ficticio · Kit", 500_000)] }],
    transferir_total: 1_500_000, capital: { amount: 300_000, needed_by: "2026-12-07", low_on: "2026-12-07", recovers_on: null, estimated: true },
  },
  tatiana: {
    giros: [{ folio: 700001, label: "Giro IVA · 2026-10", period: "2026-10-01", amount_clp: 260_000, due_on: "2026-11-20", overdue_days: 17, estimated: false, convenio: null },
      { folio: 700002, label: "Giro IVA · 2026-09", period: "2026-09-01", amount_clp: 500_000, due_on: "2026-10-20", overdue_days: 48, estimated: false, convenio: "300001, 300002" }],
    giros_total: 260_000, giros_convenio_total: 500_000,
    le_deben: [{ kind: "factura", invoice_id: "inv-1", invoice_version: 3, label: "Instituto Ficticio · factura 41", amount_clp: 2_400_000, due_on: "2026-12-30", overdue_days: 0, case_id: "case-o1", source: "sii", falta_factura: false }],
    le_deben_total: 2_400_000, por_emitir_count: 2, next_f29: { date: "2026-12-20", amount_clp: 400_000, estimated: true },
  },
  contador: { controls: 9, findings: [{ rule: "ventas_sin_costo", severity: "grave", title: "No se sabe la ganancia real", why: "1 de 3 ventas no tiene costo.", count: 1, amount_clp: null, route: "ventas", labels: ["Cliente Ficticio"] }], passed: ["Ningún pedido está pagado dos veces"], checked_at: "2026-12-07T02:38:00Z" },
  pending_count: 3,
};

function stub() {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") { posts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> }); return json({ order_id: "o1", version: 5, invoice_version: 4, payment_id: "pay-1" }); }
    if (path === "/v2/workspace/finance/hoy") return json(DATA);
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return posts;
}

/** A fetch whose POSTs wait for the test: `answer(i, ok)` settles the i-th one. Counts the reads of Hoy. */
function stubHeld() {
  const posts: Array<{ path: string; body: Record<string, unknown>; key: string | null; settle: (ok: boolean) => void }> = [];
  let reads = 0;
  let paid = false; // once an order is saved, the server no longer lists the transfer
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (init?.method === "POST") {
      return new Promise<Response>((resolve) => posts.push({
        path, body: JSON.parse(String(init.body)) as Record<string, unknown>, key: new Headers(init.headers).get("Idempotency-Key"),
        settle: (ok) => (paid ||= ok, resolve(ok ? reply({ order_id: "o1", version: 5, invoice_version: 4, payment_id: "pay-1" }) : reply({ detail: "boom" }, 502))),
      }));
    }
    if (path === "/v2/workspace/finance/hoy") { reads += 1; return Promise.resolve(reply(paid ? { ...DATA, pending_count: 2, sebastian: { ...DATA.sebastian, transferir: [], transferir_total: 0 } } : DATA)); }
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return { posts, reads: () => reads };
}

const session = { kind: "signed_in", method: "google_profile", operator: { operatorId: "op", email: "v@example.cl", displayName: "Ventas", role: "admin" }, caseCommandsEnabled: true } as AuthSessionState;
const renderPage = (navigate = vi.fn()) => render(<AuthSessionContext.Provider value={{ session, signOut: async () => true }}><FinanzasHoyPage navigate={navigate} /><Toaster /></AuthSessionContext.Provider>);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); clearResourceCache(); });

describe("Finanzas «Hoy»", () => {
  it("shows the headline of each partner as the sum of the items under it, and the tab count", async () => {
    stub();
    renderPage();
    const seb = await screen.findByRole("article", { name: /Sebastián/ });
    expect(within(seb).getByText("$ 1.500.000", { selector: "p" })).toBeInTheDocument();
    expect(within(seb).getByText("Instituto Ficticio · Balanza")).toBeInTheDocument();
    const tat = screen.getByRole("article", { name: /Tatiana/ });
    expect(within(tat).getByText("$ 260.000", { selector: "p" })).toBeInTheDocument();
    // A factura is owed in full.
    expect(within(tat).getAllByText("$ 2.400.000")).toHaveLength(2); // the «le deben» total and the factura itself
    expect(screen.getByText("tareas")).toBeInTheDocument();
    // The cash panel reads as Sebastián's money put in, not as a loss.
    expect(screen.getByText("¿Cuánto tiene que poner Sebastián y cuándo le vuelve?", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Sebastián tiene que poner ≈ $0,30 M hoy. Vuelve a cero hacia el 20 dic.")).toBeInTheDocument();
    expect(screen.queryByText(/falta plata|Faltan ≈/i)).toBeNull();
    // «Ganancia del mes»: the headline, the real/estimated split in words and the sale with no cost left out.
    const gan = screen.getByRole("region", { name: /Ganancia del mes/ });
    expect(within(gan).getByText("≈ $ 520.000")).toBeInTheDocument();
    expect(within(gan).getByText("(35 % de lo vendido con costo conocido)")).toBeInTheDocument();
    expect(gan).toHaveTextContent("$ 380.000 con costo real · $ 140.000 con costo estimado");
    expect(gan).toHaveTextContent("1 venta sin costo, no entra en la suma.");
    expect(screen.getByText("Banco · sin conectar")).toBeInTheDocument();
    expect(screen.getByText("No se sabe la ganancia real")).toBeInTheDocument();
  });

  it("«Transferir» asks for the payment day (today by default, never future) and marks every order of the item paid", async () => {
    const posts = stub();
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Transferir" }));
    const day = screen.getByLabelText("Fecha de pago");
    expect(day).toHaveValue("2026-12-07");
    fireEvent.change(day, { target: { value: "2026-12-09" } });
    expect(screen.getByRole("button", { name: "Marcar pagado" })).toBeDisabled();
    fireEvent.change(day, { target: { value: "2026-12-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Marcar pagado" }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((p) => p.path)).toEqual(Array(2).fill("/v2/commands/upsert-supplier-order"));
    expect(posts[0].body).toMatchObject({ order_id: "o1", expected_version: 4, paid_on: "2026-12-05", amount_clp: 1_000_000, opportunity_id: "case-o1" });
    expect(posts[1].body).toMatchObject({ order_id: "o2", expected_version: 4, paid_on: "2026-12-05" });
  });

  it("«Cobrar» marks the factura paid at the version it was read at; «Pagar giro» opens the SII in a new tab", async () => {
    const posts = stub();
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Cobrar" }));
    fireEvent.click(screen.getByRole("button", { name: "Marcar cobrada" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].path).toBe("/v2/commands/mark-invoice-paid");
    expect(posts[0].body).toMatchObject({ invoice_id: "inv-1", invoice_version: 3, paid_on: "2026-12-07" });
    const giro = screen.getByRole("link", { name: /Pagar giro/ });
    expect(giro).toHaveAttribute("target", "_blank");
    expect(giro).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("a giro in a convenio de pago has no alarm and no «Pagar giro»; the amount to pay leaves it out", async () => {
    stub();
    renderPage();
    const tat = await screen.findByRole("article", { name: /Tatiana/ });
    expect(within(tat).getByText("En convenio de pago (res. 300001, 300002) · se paga en cuotas en la TGR")).toBeInTheDocument();
    expect(within(tat).getByText("Incluye $ 500.000 en convenio de pago")).toBeInTheDocument();
    expect(within(tat).getAllByRole("link", { name: /Pagar giro/ })).toHaveLength(1);
    expect(within(tat).getAllByText(/Vencido hace/)).toHaveLength(1);
  });

  it("an advance already received is listed apart, asks for the factura and is not in the owed total", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      ...DATA, tatiana: { ...DATA.tatiana, anticipos_recibidos: [{ case_id: "case-o2", label: "Laboratorio Ficticio · Kit", amount_clp: 595_000, received_on: "2026-12-03" }] },
    }), { status: 200, headers: { "Content-Type": "application/json" } }))));
    renderPage();
    const list = await screen.findByTestId("anticipos-recibidos");
    expect(list).toHaveTextContent("Laboratorio Ficticio · Kit");
    expect(list).toHaveTextContent("Emitir factura");
    expect(screen.getByText("Anticipo recibido, falta emitir la factura")).toBeInTheDocument();
    expect(within(screen.getByRole("article", { name: /Tatiana/ })).getAllByText("$ 2.400.000")).toHaveLength(2); // total unchanged
  });

  it("a finding opens the tab that fixes it", async () => {
    stub();
    const navigate = vi.fn();
    renderPage(navigate);
    fireEvent.click(await screen.findByRole("link", { name: "Ver ventas" }));
    expect(navigate).toHaveBeenCalledWith("fin-ventas");
  });

  describe("a pressed button shows its result at once", () => {
    const pressTransfer = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Transferir" }));
      fireEvent.click(screen.getByRole("button", { name: "Marcar pagado" }));
    };

    it("«Marcar pagado» takes the transfer, its total and the count off before the server answers, and does not reload everything", async () => {
      const held = stubHeld();
      renderPage();
      await pressTransfer();
      const seb = screen.getByRole("article", { name: /Sebastián/ });
      expect(within(seb).queryByText("Instituto Ficticio · Balanza")).toBeNull();
      expect(within(seb).getByText("Nada pendiente")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Hoy/ })).toHaveTextContent("Hoy2 tareas"); // the tab's count: 3, less this one
      await waitFor(() => expect(held.posts).toHaveLength(2)); // both orders leave together, not one after the other
      expect(held.reads()).toBe(1); // the first read only: nothing reloaded while the command runs
      held.posts.forEach((p) => p.settle(true));
      await waitFor(() => expect(held.reads()).toBe(2)); // one reload in the background, after the answer
      expect(within(screen.getByRole("article", { name: /Sebastián/ })).queryByText("Instituto Ficticio · Balanza")).toBeNull();
    });

    it("a refused transfer comes back with a plain message, and a second press while it runs sends nothing more", async () => {
      const held = stubHeld();
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: "Transferir" }));
      const confirm = screen.getByRole("button", { name: "Marcar pagado" });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      await waitFor(() => expect(held.posts).toHaveLength(2));
      expect(held.posts).toHaveLength(2); // two orders once, not four
      held.posts.forEach((p) => p.settle(false));
      const seb = screen.getByRole("article", { name: /Sebastián/ });
      expect(await within(seb).findByText("Instituto Ficticio · Balanza")).toBeInTheDocument();
      expect(within(seb).getByText("$ 1.500.000", { selector: "p" })).toBeInTheDocument();
      expect(await screen.findByText("No se pudo guardar. Revisa la conexión y vuelve a intentar.")).toBeInTheDocument();
    });

    it("«Cobrar» takes the factura off at once, and retrying after a dropped answer sends the same Idempotency-Key", async () => {
      const held = stubHeld();
      renderPage();
      const press = async () => {
        fireEvent.click(await screen.findByRole("button", { name: "Cobrar" }));
        fireEvent.click(screen.getByRole("button", { name: "Marcar cobrada" }));
      };
      await press();
      const tat = screen.getByRole("article", { name: /Tatiana/ });
      expect(within(tat).getByText("Nadie le debe una factura abierta.")).toBeInTheDocument();
      await waitFor(() => expect(held.posts).toHaveLength(1));
      held.posts[0].settle(false);
      expect(await within(tat).findByText("Instituto Ficticio · factura 41")).toBeInTheDocument(); // back, to try again
      await press();
      await waitFor(() => expect(held.posts).toHaveLength(2));
      expect(held.posts[1].key).toBe(held.posts[0].key);
    });
  });
});
