import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { PanelProvider, usePanel } from "./store";

const wrapper = ({ children }: { children: ReactNode }) => <PanelProvider initial={structuredClone(fixtureSnapshot)}>{children}</PanelProvider>;
const rename = (cliente: string) => (S: typeof fixtureSnapshot) => ({ ...S, ventas: S.ventas.map((v, i) => (i === 0 ? { ...v, cliente } : v)) });

describe("panel store", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn(); // jsdom does not implement it
  });

  it("apply then undo restores a deep-equal snapshot", () => {
    const { result } = renderHook(() => usePanel(), { wrapper });
    act(() => result.current.apply("Cambio de prueba", rename("Otro Cliente Ficticio")));
    expect(result.current.S.ventas[0].cliente).toBe("Otro Cliente Ficticio");
    expect(result.current.canUndo).toBe(true);
    act(() => result.current.undo());
    expect(result.current.S).toEqual(fixtureSnapshot);
    expect(result.current.canUndo).toBe(false);
  });

  it("undoes two applies in reverse order", () => {
    const { result } = renderHook(() => usePanel(), { wrapper });
    act(() => result.current.apply("Uno", rename("Uno")));
    act(() => result.current.apply("Dos", rename("Dos")));
    act(() => result.current.undo());
    expect(result.current.S.ventas[0].cliente).toBe("Uno");
    act(() => result.current.undo());
    expect(result.current.S.ventas[0].cliente).toBe(fixtureSnapshot.ventas[0].cliente);
  });

  it("opens and closes the registrar with a preset", () => {
    const { result } = renderHook(() => usePanel(), { wrapper });
    expect(result.current.registrar).toBeNull();
    act(() => result.current.registrarAbrir({ tipo: "cobro", monto: 1000 }));
    expect(result.current.registrar).toEqual({ tipo: "cobro", monto: 1000 });
    act(() => result.current.registrarCerrar());
    expect(result.current.registrar).toBeNull();
  });

  it("ir changes the address to the tab, with the sale id", () => {
    const { result } = renderHook(() => usePanel(), { wrapper });
    act(() => result.current.ir("ventas", fixtureSnapshot.ventas[1].caso_id));
    expect(window.location.hash).toBe(`#/finanzas-nuevo/ventas/${fixtureSnapshot.ventas[1].caso_id}`);
    act(() => result.current.ir("impuestos"));
    expect(window.location.hash).toBe("#/finanzas-nuevo/impuestos");
  });
});
