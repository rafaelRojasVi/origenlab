import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FinTable } from "./FinTable";

describe("FinTable keyboard", () => {
  it("a row is a tab stop and Enter opens it; Enter from a button inside it does not", () => {
    const onOpen = vi.fn();
    render(<FinTable label="Prueba" cols={[{ key: "a", label: "A", cell: (r: { id: string }) => <button type="button">{r.id}</button> }]} rows={[{ id: "x" }]} rowKey={(r) => r.id} onOpen={onOpen} empty="Nada" />);
    const row = screen.getAllByRole("row")[1];
    expect(row.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getAllByRole("button", { name: "x" })[0], { key: "Enter", bubbles: true });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe("FinTable selection and keys", () => {
  const rows = [{ id: "a" }, { id: "b" }];
  const cols = [{ key: "a", label: "A", cell: (r: { id: string }) => r.id }];
  it("«select all shown» picks every pickable row; Space picks the focused one; arrows walk; S reaches the page", () => {
    const onToggleAll = vi.fn(); const onToggle = vi.fn(); const onRowKey = vi.fn(() => true);
    render(<FinTable label="Prueba" cols={cols} rows={rows} rowKey={(r) => r.id} onOpen={() => {}} onRowKey={onRowKey} empty="Nada" selection={{ selected: new Set(["a"]), onToggle, onToggleAll }} />);
    fireEvent.click(screen.getByLabelText("Elegir todas las filas que se ven"));
    expect(onToggleAll).toHaveBeenCalled();
    const [, r1, r2] = screen.getAllByRole("row");
    r1.focus(); fireEvent.keyDown(r1, { key: "ArrowDown" });
    expect(document.activeElement).toBe(r2);
    fireEvent.keyDown(r2, { key: " " });
    expect(onToggle).toHaveBeenCalledWith(rows[1]);
    fireEvent.keyDown(r2, { key: "s" });
    expect(onRowKey).toHaveBeenCalled();
  });
});

describe("FinTable row name", () => {
  it("a row that opens is named «Abrir …» when the screen says so", () => {
    render(<FinTable label="Prueba" cols={[{ key: "a", label: "A", cell: (r: { id: string }) => r.id }]} rows={[{ id: "x" }]} rowKey={(r) => r.id} onOpen={() => {}} rowLabel={(r) => `Abrir la venta ${r.id}`} empty="Nada" />);
    expect(screen.getByRole("row", { name: "Abrir la venta x" }).getAttribute("tabindex")).toBe("0");
  });
});
