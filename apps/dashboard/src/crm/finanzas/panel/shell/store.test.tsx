import "@testing-library/jest-dom/vitest";
import { act, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../../ui";
import { OperatorApiError } from "../../../../api/operatorClient";
import { loadPanelSnapshot } from "../snapshot/loader";
import { fixtureSnapshot } from "../snapshot/fixture";
import type { Ctx } from "./acciones";
import { PanelProvider, cambioDeCifras, usePanel } from "./store";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
const cargar = vi.mocked(loadPanelSnapshot);

/** The snapshot the API would answer after the save: Tatiana's «queda hoy» went up by 1.000. */
const despues = (): typeof fixtureSnapshot => {
  const S = structuredClone(fixtureSnapshot);
  S.socios.tatiana.queda_hoy = { ...S.socios.tatiana.queda_hoy, clp: S.socios.tatiana.queda_hoy.clp + 1000 };
  return S;
};
const accion = { k: "gasto", fecha: "2026-12-10", categoria: "oficina", detalle: "", monto: 1000, pagoCon: "tatiana" } as const;
const ctxCon = (send: Ctx["send"]): Ctx => ({ send, attach: async () => "doc", attachOc: async () => "oc", removeOc: async () => undefined });
const montar = (ctx: Ctx) => renderHook(() => usePanel(), { wrapper: ({ children }: { children: ReactNode }) => <PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={ctx}>{children}<Toaster /></PanelProvider> });

/** Toasts live in module state and pile up across tests: the newest one is the last. */
const ultimo = (role: "status" | "alert") => screen.getAllByRole(role).at(-1)!;

describe("panel store", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn(); // jsdom does not implement it
    cargar.mockReset();
  });

  it("guardar: one command, one reload, then a toast with before → after and «Deshacer»", async () => {
    const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ expense_id: "e1", version: 1 }));
    cargar.mockResolvedValue(despues());
    const { result } = montar(ctxCon(send));
    let ok = false;
    await act(async () => { ok = await result.current.guardar(accion); });
    expect(ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(cargar).toHaveBeenCalledTimes(1);
    expect(result.current.S.socios.tatiana.queda_hoy.clp).toBe(fixtureSnapshot.socios.tatiana.queda_hoy.clp + 1000); // the reload is the truth
    expect(ultimo("status")).toHaveTextContent(/Gasto guardado\. A Tatiana le queda hoy .* → .*\. A Sebastián \(lo que puso menos lo que le volvió\) .*\(igual\)/);
    expect(screen.getAllByRole("button", { name: "Deshacer" }).length).toBeGreaterThan(0);
  });

  it("«Deshacer» sends the inverse command and reloads once more", async () => {
    const send = vi.fn(async (_p: string, _b: Record<string, unknown>) => ({ expense_id: "e1", version: 1 }));
    cargar.mockResolvedValueOnce(despues()).mockResolvedValueOnce(structuredClone(fixtureSnapshot));
    const { result } = montar(ctxCon(send));
    await act(async () => { await result.current.guardar(accion); });
    await act(async () => { screen.getAllByRole("button", { name: "Deshacer" }).at(-1)!.click(); });
    expect(send.mock.calls.map((c) => c[0])).toEqual(["/v2/commands/upsert-expense", "/v2/commands/remove-expense"]);
    expect(cargar).toHaveBeenCalledTimes(2);
    expect(result.current.S).toEqual(fixtureSnapshot);
    expect(ultimo("status")).toHaveTextContent("Deshecho.");
  });

  it("a refused save puts the screen back, shows the dashboard's refusal text and reads the snapshot again", async () => {
    const send = vi.fn(async () => { throw new OperatorApiError(JSON.stringify({ error: { code: "conflict", message: "x", details: { code: "confirmation_by_registrant" } } }), 409); });
    cargar.mockResolvedValue(structuredClone(fixtureSnapshot));
    const { result } = montar(ctxCon(send));
    let ok = true;
    await act(async () => {
      ok = await result.current.guardar({ k: "confirmar", ids: ["m3"] }, { optimista: (S) => ({ ...S, ventas: [] }) });
    });
    expect(ok).toBe(false);
    expect(result.current.S).toEqual(fixtureSnapshot); // the optimistic patch is gone
    expect(ultimo("alert")).toHaveTextContent("No la puedes confirmar tú");
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it("a refusal before any command (no version found) shows its own words, sends nothing and still reads the snapshot again", async () => {
    const send = vi.fn();
    cargar.mockResolvedValue(structuredClone(fixtureSnapshot));
    const { result } = montar(ctxCon(send));
    await act(async () => { await result.current.guardar({ k: "quitar_traspaso", id: "x", motivo: "m" }); });
    expect(send).not.toHaveBeenCalled();
    expect(ultimo("alert")).toHaveTextContent("No encuentro ese movimiento.");
    expect(ultimo("alert")).not.toHaveTextContent("No sabemos");
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it("a lost connection says the outcome is unknown and reads the snapshot, which is the truth (the save may have gone through)", async () => {
    const send = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    cargar.mockResolvedValue(despues());
    const { result } = montar(ctxCon(send));
    let ok = true;
    await act(async () => { ok = await result.current.guardar(accion); });
    expect(ok).toBe(false);
    expect(ultimo("alert")).toHaveTextContent("No sabemos si se guardó: revisa lo que quedó.");
    expect(ultimo("alert")).not.toHaveTextContent("no se cambió nada"); // that would contradict the doubt
    expect(cargar).toHaveBeenCalledTimes(1);
    expect(result.current.S.socios.tatiana.queda_hoy.clp).toBe(fixtureSnapshot.socios.tatiana.queda_hoy.clp + 1000); // what the server holds, not the old screen
  });

  it("a second click while a save is on its way sends nothing", async () => {
    let soltar: (v: Record<string, unknown>) => void = () => undefined;
    const send = vi.fn(() => new Promise<Record<string, unknown>>((res) => { soltar = res; }));
    cargar.mockResolvedValue(despues());
    const { result } = montar(ctxCon(send));
    let primera: Promise<boolean> = Promise.resolve(false);
    let segunda = true;
    await act(async () => {
      primera = result.current.guardar(accion);
      segunda = await result.current.guardar(accion);
    });
    expect(segunda).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { soltar({ expense_id: "e1", version: 1 }); await primera; });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("opens and closes the registrar with a preset", () => {
    const { result } = montar(ctxCon(vi.fn()));
    expect(result.current.registrar).toBeNull();
    act(() => result.current.registrarAbrir({ tipo: "cobro", monto: 1000 }));
    expect(result.current.registrar).toEqual({ tipo: "cobro", monto: 1000 });
    act(() => result.current.registrarCerrar());
    expect(result.current.registrar).toBeNull();
  });

  it("ir changes the address to the tab, with the sale id", () => {
    const { result } = montar(ctxCon(vi.fn()));
    act(() => result.current.ir("ventas", fixtureSnapshot.ventas[1].caso_id));
    expect(window.location.hash).toBe(`#/finanzas-nuevo/ventas/${fixtureSnapshot.ventas[1].caso_id}`);
    act(() => result.current.ir("impuestos"));
    expect(window.location.hash).toBe("#/finanzas-nuevo/impuestos");
  });
});

describe("cambioDeCifras", () => {
  it("says «sin dato» for a headline the API could not give, never 0", () => {
    const S = structuredClone(fixtureSnapshot);
    (S.socios.tatiana.queda_hoy as { clp: number | null }).clp = null;
    expect(cambioDeCifras(S, fixtureSnapshot)).toContain("sin dato →");
  });
});
