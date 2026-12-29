import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RevisionPlegable, SECCION_NUEVA } from "./RevisionPlegable";

const fetchHoy = vi.hoisted(() => vi.fn());
vi.mock("../../financeApi", async (orig) => ({ ...(await orig<object>()), fetchFinanceHoy: fetchHoy }));
afterEach(cleanup);

describe("RevisionPlegable", () => {
  it("maps each old section to a tab of the new Finanzas", () => {
    expect(SECCION_NUEVA).toEqual({ "fin-casos": "fn-ventas", "fin-iva": "fn-impuestos", "fin-calendario": "fn-movimientos" });
  });
  it("reads nothing until it is opened, and its buttons land on the new tabs", async () => {
    window.scrollTo = vi.fn();
    fetchHoy.mockResolvedValue({ today: "2026-12-29", contador: { checked_at: null, controls: 1, passed: [], findings: [{ rule: "r", severity: "grave", route: "ventas", title: "Algo", why: "porque", labels: [], count: 1, amount_clp: null }] } });
    const { container } = render(<RevisionPlegable />);
    expect(fetchHoy).not.toHaveBeenCalled();
    const d = container.querySelector("details")!;
    d.open = true;
    fireEvent(d, new Event("toggle"));
    fireEvent.click(await screen.findByRole("link", { name: "Ver ventas" }));
    await waitFor(() => expect(window.location.hash).toBe("#/finanzas-nuevo/ventas"));
  });
});
