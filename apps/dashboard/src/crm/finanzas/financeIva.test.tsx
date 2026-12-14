import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearResourceCache } from "../useResource";
import { Toaster } from "../ui";
import type { IvaData, IvaMonth, VentasData } from "./financeApi";
import { FinanzasContabilidadPage } from "./FinanzasContabilidadPage";
import { ivaHeadline } from "./ivaHeadline";

// Every value below is invented; the repository is public.
const month = (period: string, over: Partial<IvaMonth> = {}): IvaMonth => ({
  period, vat_debit: 0, vat_credit: 0, difference: 0, carried_credit: 0, to_pay: 0, leftover_credit: 0,
  due_on: `${period.slice(0, 4)}-${String(Number(period.slice(5)) + 1).padStart(2, "0")}-20`,
  status: "a_favor", recorded: null, official: null, ...over,
});

const DATA: IvaData = {
  today: "2026-12-04",
  months: [
    month("2026-10", { vat_debit: 19000, vat_credit: 100000, difference: -81000, leftover_credit: 81000 }),
    month("2026-11", { vat_debit: 190000, vat_credit: 19000, difference: 171000, carried_credit: 81000, to_pay: 90000,
      status: "por_pagar", due_on: "2026-12-20",
      recorded: { vat_debit: null, vat_credit: null, carried_credit: null, ppm_rate: 0.0025, ppm_amount: 2500, f29_total: null,
        paid_on: null, paid_amount: null, source: "estimado", notes: null, version: 3 } }),
    month("2026-12", { vat_debit: 38000, vat_credit: 0, difference: 38000, to_pay: 38000, status: "por_pagar", due_on: "2027-01-20" }),
  ],
  giros: [],
};

const GIROS: IvaData["giros"] = [
  { id: "g1", folio: 900501, period: "2026-10", form: 29, issued_on: "2026-11-02", due_on: "2026-11-20", balance: 123456, overdue: true },
  { id: "g2", folio: 900502, period: "2026-11", form: 29, issued_on: "2026-12-02", due_on: "2026-12-20", balance: 80000, overdue: false },
];

const clp = (n: number) => `$ ${n.toLocaleString("es-CL")}`;

const VENTAS: VentasData = {
  today: "2026-12-04", days: 90,
  items: [{
    case_id: "0b6c1e2a-0000-4000-8000-000000000001", title: "Balanza", org_name: "Instituto Ficticio", closed_on: "2026-11-20",
    sale: { neto: 1_000_000, iva: 190_000, total: 1_190_000 },
    cost: { kind: "estimado", neto: 450_000, iva: 0, total: 450_000, lines: [] },
    iva_a_pagar_venta: 190_000, renta: { rate: null, reserva: 0 }, ganancia_real: 550_000, split_pct: 0.5,
    sebastian: { capital: 450_000, capital_puesto: 450_000, mitad: 275_000, total: 725_000 }, tatiana: { mitad: 275_000 },
    cobrado: 0, por_cobrar: 1_190_000, timeline: [], warnings: [], won_amount: { quoted_net: null, oc_net: null, case_version: null },
  }],
};

function stub(data: IvaData = DATA) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, "http://localhost").pathname;
    const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return json({ version: 4 });
    }
    if (path === "/v2/workspace/finance/ventas") return json(VENTAS);
    return path === "/v2/workspace/finance/iva" ? json(data) : Promise.resolve(new Response("{}", { status: 404 }));
  }));
  return posts;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearResourceCache();
});

describe("ivaHeadline", () => {
  it("says what to pay and when, or how much IVA is in favour", () => {
    const h = ivaHeadline(DATA.months, DATA.today, clp);
    expect(h.current).toBe("Este mes: pagar $ 38.000 al SII antes del 20 de enero.");
    expect(h.pending.map((p) => p.text)).toEqual(["IVA de noviembre: $ 90.000, vence el 20 de diciembre."]);
    const favour = ivaHeadline([month("2026-12", { leftover_credit: 5000 })], "2026-12-04", clp);
    expect(favour.current).toBe("Quedan $ 5.000 de IVA a favor.");
  });

  it("marks an earlier unpaid month past its day as overdue", () => {
    const old = month("2026-09", { to_pay: 10, status: "vencido", due_on: "2026-10-20" });
    expect(ivaHeadline([old, month("2026-12")], "2026-12-04", clp).pending[0]).toMatchObject({ overdue: true });
  });
});

describe("«Contabilidad › IVA del mes»", () => {
  it("shows a row per month, the current one highlighted, the headline and the plain-Spanish line", async () => {
    stub();
    render(<FinanzasContabilidadPage navigate={() => undefined} />);
    expect(await screen.findByTestId("iva-headline")).toHaveTextContent("Este mes: pagar $ 38.000 al SII antes del 20 de enero.");
    expect(screen.getByText(/El IVA no es ganancia: se cobra al cliente y se paga al SII/)).toBeInTheDocument();
    const rows = within(screen.getByRole("region", { name: "IVA del mes" })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toHaveAttribute("aria-current", "date");
    expect(within(rows[1]).getByText("Por pagar")).toBeInTheDocument();
    expect(within(rows[0]).getByText("A favor")).toBeInTheDocument();
  });

  it("lists the giros vigentes with folio, real balance and due date, the overdue one flagged", async () => {
    stub({ ...DATA, giros: GIROS });
    render(<FinanzasContabilidadPage navigate={() => undefined} />);
    const list = await screen.findByTestId("giros-vigentes");
    const rows = within(list).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("900501");
    expect(rows[0]).toHaveTextContent("$ 123.456");
    expect(rows[0]).toHaveTextContent("vencido");
    expect(rows[1]).toHaveTextContent("$ 80.000");
    expect(rows[1]).not.toHaveTextContent("vencido");
  });

  it("shows no giros block when the SII has none on record", async () => {
    stub();
    render(<FinanzasContabilidadPage navigate={() => undefined} />);
    await screen.findByTestId("iva-headline");
    expect(screen.queryByTestId("giros-vigentes")).not.toBeInTheDocument();
  });

  it("«Registrar F29» sends the month's version, only the fields typed, and the percent as a rate", async () => {
    const posts = stub();
    render(<><FinanzasContabilidadPage navigate={() => undefined} /><Toaster /></>);
    fireEvent.click(await screen.findByRole("button", { name: "Registrar F29 de noviembre" }));
    expect(await screen.findByLabelText(/PPM \(%\)/)).toHaveValue("0.25");
    fireEvent.change(screen.getByLabelText(/Total F29/), { target: { value: "92500" } });
    fireEvent.change(screen.getByLabelText(/Pagado el/), { target: { value: "2026-12-18" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar F29" }));
    expect(await screen.findByText(/Indica el día y el monto pagado/)).toBeInTheDocument();
    expect(posts).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/Monto pagado/), { target: { value: "92500" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar F29" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].path).toBe("/v2/commands/record-tax-period");
    expect(posts[0].body).toMatchObject({ period: "2026-11", expected_version: 3, ppm_rate: 0.0025, ppm_amount: 2500,
      f29_total: 92500, paid_on: "2026-12-18", paid_amount: 92500 });
  });
});

describe("«Registrar F29» rate", () => {
  it("refuses a PPM rate that is not a number instead of saving it as empty", async () => {
    const posts = stub();
    render(<><FinanzasContabilidadPage navigate={() => undefined} /><Toaster /></>);
    fireEvent.click(await screen.findByRole("button", { name: "Registrar F29 de noviembre" }));
    fireEvent.change(await screen.findByLabelText(/PPM \(%\)/), { target: { value: "0,25 %" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar F29" }));
    expect(await screen.findByText(/tasa PPM.*número/i)).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });
});

describe("«Ventas» below «IVA del mes»", () => {
  it("lists each won sale with its profit, the split and a «costo estimado» badge", async () => {
    stub();
    render(<FinanzasContabilidadPage navigate={() => {}} />);
    const row = (await screen.findByText("Instituto Ficticio")).closest("tr")!;
    expect(within(row).getByText(/\$\s*550\.000/)).toBeInTheDocument();
    expect(within(row).getByText(/\$\s*725\.000/)).toBeInTheDocument();
    expect(within(row).getByText("costo estimado")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Instituto Ficticio" })).toHaveAttribute("href", "#/finanzas/venta/0b6c1e2a-0000-4000-8000-000000000001");
  });
});
