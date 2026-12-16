import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmarTodas } from "./ConfirmarTodas";
import type { Transfer } from "./plataApi";

const ui = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../../ui", async (orig) => ({ ...(await orig<typeof import("../../ui")>()), toast: ui.toast }));

const t = (id: string, kind: Transfer["kind"], partner: Transfer["partner"], date: string, amount_clp: number) =>
  ({ id, kind, partner, date, amount_clp, version: 1, status: "por_confirmar" } as Transfer);
const rows = [t("a", "retiro", "tatiana", "2026-12-16", 50000), t("b", "entrega", "sebastian", "2026-12-10", 250000)];

describe("ConfirmarTodas", () => {
  it("lists every movement for review and confirms them one by one only after the box is ticked", async () => {
    const confirm = vi.fn(async () => null);
    render(<ConfirmarTodas rows={rows} confirm={confirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar todas (2)" }));
    expect(screen.getByText(/Retiro de Tatiana, .*\$ 50\.000/)).toBeTruthy();
    expect(screen.getByText(/Entrega de Sebastián, .*\$ 250\.000/)).toBeTruthy();
    const go = screen.getByRole("button", { name: "Confirmar 2" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(go);
    await waitFor(() => expect(ui.toast).toHaveBeenCalledWith("2 confirmadas.", "good"));
    expect(confirm.mock.calls.map((c) => (c as unknown as [Transfer])[0].id)).toEqual(["a", "b"]);
  });

  it("keeps going past a refusal and names what was not confirmed", async () => {
    ui.toast.mockClear();
    const confirm = vi.fn(async (x: Transfer) => (x.id === "b" ? "debe confirmarla otra persona" : null));
    render(<ConfirmarTodas rows={rows} confirm={confirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar todas (2)" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar 2" }));
    await waitFor(() => expect(ui.toast).toHaveBeenCalledTimes(1));
    const [text, tone] = ui.toast.mock.calls[0];
    expect(tone).toBe("bad");
    expect(text).toMatch(/^1 confirmada\. No se pudo confirmar: Entrega de Sebastián del .*: debe confirmarla otra persona/);
  });

  it("shows nothing when there is one movement or none (its own row has Confirmar)", () => {
    const { container } = render(<ConfirmarTodas rows={rows.slice(0, 1)} confirm={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });
});
