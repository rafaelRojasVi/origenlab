import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../useResource";
import type { CalendarioData, CalendarMovement, QuienHaceQueData } from "./financeApi";
import { FinanzasCalendarioPage } from "./FinanzasCalendarioPage";
import { FinanzasOcsPage } from "./FinanzasOcsPage";

// Every value below is invented; the repository is public.
const CASE = "0b6c1e2a-0000-4000-8000-0000000000aa";
const item = (over: object) => ({ kind: "transferir", label: "Proveedor Ficticio", detail: "Instituto Ficticio · Balanza", amount_clp: 400_000,
  date: "2026-12-10", overdue: false, estimated: false, case_id: CASE, ...over });

const BLOCK: QuienHaceQueData = {
  today: "2026-12-06",
  sebastian: {
    transferir: [item({ date: "2026-12-01", overdue: true }), item({ label: "Otro Proveedor Ficticio", amount_clp: 100_000, detail: "sin caso", case_id: null })] as never,
    transferir_total: 500_000, transferir_desde: "2026-12-01",
    capital: { amount: 500_000, needed_by: "2026-12-08", low_on: "2026-12-08", recovers_on: "2027-01-15" },
    te_vuelve: [item({ kind: "te_vuelve", label: "Instituto Ficticio · factura 101", amount_clp: 900_000, date: "2027-01-15" })] as never,
  },
  tatiana: {
    emitir_factura: [item({ kind: "emitir_factura", label: "Instituto Ficticio · Sonicador", amount_clp: 1_190_000, date: "2026-12-12", estimated: true })] as never,
    iva: [item({ kind: "iva", label: "IVA al SII · período 2026-11", amount_clp: 90_000, date: "2026-12-20", case_id: null })] as never,
    cobrar: [],
  },
};
const EMPTY: QuienHaceQueData = {
  today: "2026-12-06",
  sebastian: { transferir: [], transferir_total: 0, transferir_desde: null, capital: { amount: 0, needed_by: null, low_on: null, recovers_on: null }, te_vuelve: [] },
  tatiana: { emitir_factura: [], iva: [], cobrar: [] },
};

const mv = (over: Partial<CalendarMovement>): CalendarMovement => ({ date: "2026-12-10", amount_clp: 400_000, direction: "sale", kind: "pedido_proveedor",
  label: "Proveedor Ficticio · pedido a proveedor", case_id: null, estimated: false, overdue: false, ...over });
const CAL: CalendarioData = {
  today: "2026-12-06", horizon_days: 120, costs_without_coverage: 0,
  totals: { entra: 1_190_000, sale: 490_000, entra_atrasado: 0, sale_atrasado: 0, iva: 90_000 },
  movements: [
    mv({}),
    mv({ date: "2026-12-12", amount_clp: 1_190_000, direction: "entra", kind: "factura", estimated: true, label: "Instituto Ficticio · Sonicador" }),
    mv({ date: "2026-12-20", amount_clp: 90_000, kind: "iva", label: "IVA al SII · período 2026-11" }),
  ],
};

function stub(block: QuienHaceQueData = BLOCK) {
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (path === "/v2/workspace/finance/quien-hace-que") return json(block);
    if (path === "/v2/workspace/finance/calendario") return json(CAL);
    if (path === "/v2/workspace/finance/ocs") return json({ items: [] });
    return Promise.resolve(new Response("{}", { status: 404 }));
  }));
}

afterEach(() => { vi.unstubAllGlobals(); clearResourceCache(); });

describe("«Quién hace qué»", () => {
  it("shows what Sebastián transfers and what Tatiana does, overdue flagged, on any Finanzas tab", async () => {
    stub();
    render(<FinanzasOcsPage navigate={() => {}} />);
    const block = await screen.findByRole("region", { name: "Quién hace qué" });
    expect(within(block).getByText("Transferir $ 500.000 desde el 1 dic (vencido)")).toBeInTheDocument();
    expect(within(block).getByText("1 atrasado")).toBeInTheDocument();
    expect(within(block).getByText(/Capital a reponer ~\$ 500\.000, te vuelve hacia el 15 ene/)).toBeInTheDocument();
    expect(within(block).getByText("Emitir factura")).toBeInTheDocument();
    expect(within(block).getByText("Pagar IVA / giros")).toBeInTheDocument();
    expect(within(block).getByText(/Atrasado desde el 1 dic/)).toBeInTheDocument();
  });

  it("links a line to the page where it is acted on", async () => {
    stub();
    const navigate = vi.fn();
    render(<FinanzasOcsPage navigate={navigate} />);
    fireEvent.click(await screen.findByRole("link", { name: "IVA al SII · período 2026-11" }));
    expect(navigate).toHaveBeenCalledWith("fin-contabilidad", undefined);
    fireEvent.click(screen.getByRole("link", { name: "Instituto Ficticio · Sonicador" }));
    expect(navigate).toHaveBeenCalledWith("oportunidades", CASE);
  });

  it("says «Nada pendiente» in an empty column", async () => {
    stub(EMPTY);
    render(<FinanzasOcsPage navigate={() => {}} />);
    const block = await screen.findByRole("region", { name: "Quién hace qué" });
    expect(within(block).getAllByText("Nada pendiente")).toHaveLength(2);
  });

  it("degrades to one line when the read fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 500 }))));
    render(<FinanzasOcsPage navigate={() => {}} />);
    expect(await screen.findByText("No se pudo cargar «Quién hace qué».")).toBeInTheDocument();
  });
});

describe("«Calendario» month view", () => {
  it("shows the month strip and chips with who acts, estimated ones marked", async () => {
    stub();
    render(<FinanzasCalendarioPage navigate={() => {}} />);
    const strip = await screen.findByLabelText("Resumen de diciembre de 2026");
    expect(within(strip).getByText("Saldo del mes").nextSibling).toHaveTextContent("$ 700.000"); // 1.190.000 - 400.000 - 90.000
    expect(within(strip).getByText("IVA al SII").nextSibling).toHaveTextContent("$ 90.000");
    expect(screen.getByLabelText("Mes")).toHaveTextContent("Seba transfiere");
  });

  it("opens a day's movements and moves between months", async () => {
    stub();
    render(<FinanzasCalendarioPage navigate={() => {}} />);
    const grid = await screen.findByLabelText("Mes");
    fireEvent.click(within(grid).getByRole("button", { name: /^12 dic: 1 movimiento/ }));
    const detail = screen.getByLabelText("Movimientos del 12 dic");
    expect(within(detail).getByText("Instituto Ficticio · Sonicador")).toBeInTheDocument();
    expect(within(grid).getByText("~ Tati emite, cliente paga")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mes siguiente" }));
    expect(screen.getByText("enero de 2027")).toBeInTheDocument();
    expect(screen.queryByLabelText("Movimientos del 12 dic")).toBeNull();
    // The week list follows the month too: December's movements are gone from January's list.
    expect(within(screen.getByLabelText("Lista por semana")).queryByText("Instituto Ficticio · Sonicador")).toBeNull();
  });
});
