import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Editable } from "./Editable";

function abrir(onSave = vi.fn()) {
  render(<table><tbody><tr><td><Editable kind="fecha" valor="2026-12-10" texto="10 dic" ariaLabel="Fecha 10 dic: cambiar" titulo="Cambiar la fecha" hoy="2026-12-28" onSave={onSave} /></td></tr></tbody></table>);
  fireEvent.click(screen.getByRole("button", { name: "Fecha 10 dic: cambiar" }));
  return { onSave, campo: screen.getByRole("textbox") as HTMLInputElement };
}

describe("«Fecha: cambiar» in the cell", () => {
  it("takes focus when it opens, Enter saves and Escape cancels", () => {
    const { onSave, campo } = abrir();
    expect(document.activeElement).toBe(campo);
    fireEvent.change(campo, { target: { value: "11-12-2026" } });
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(onSave).toHaveBeenCalledWith("2026-12-11");
  });
  it("Escape closes the editor without saving, and the cell button gets focus back", async () => {
    const { onSave, campo } = abrir();
    fireEvent.change(campo, { target: { value: "12-12-2026" } });
    fireEvent.keyDown(campo, { key: "Escape" });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fecha 10 dic: cambiar" }));
  });
});
