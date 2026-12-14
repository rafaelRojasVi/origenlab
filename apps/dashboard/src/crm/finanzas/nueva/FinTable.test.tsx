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
