import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PorMes } from "./PorMes";

const filas = [{ id: "a", f: "2026-12-20" }, { id: "b", f: "2026-12-02" }, { id: "c", f: "2026-11-15" }];
const dibujo = (rows: typeof filas) => <ul>{rows.map((r) => <li key={r.id}>{r.id}</li>)}</ul>;
const celular = (si: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: si, media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("PorMes", () => {
  it("on a phone opens the newest month, closes the older ones with their count, and a tap opens them", () => {
    celular(true);
    render(<PorMes filas={filas} fecha={(r) => r.f} unidad={["factura", "facturas"]}>{dibujo}</PorMes>);
    expect(screen.getByText("a")).toBeInTheDocument();
    expect(screen.queryByText("c")).not.toBeInTheDocument();
    const nov = screen.getAllByRole("button")[1];
    expect(nov).toHaveTextContent("1 factura");
    fireEvent.click(nov);
    expect(screen.getByText("c")).toBeInTheDocument();
  });
  it("on a phone shows six rows of a month and «Ver más» for the rest", () => {
    celular(true);
    const muchas = Array.from({ length: 9 }, (_, i) => ({ id: `x${i}`, f: "2026-12-01" }));
    render(<PorMes filas={muchas} fecha={(r) => r.f} unidad={["pedido", "pedidos"]}>{dibujo}</PorMes>);
    expect(screen.queryByText("x8")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ver 3 más/ }));
    expect(screen.getByText("x8")).toBeInTheDocument();
  });
  it("from 640 px every row shows, with no month folds", () => {
    celular(false);
    render(<PorMes filas={filas} fecha={(r) => r.f} unidad={["factura", "facturas"]}>{dibujo}</PorMes>);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
