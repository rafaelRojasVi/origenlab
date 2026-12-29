import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GLOSARIO, Termino } from "./Glosario";

describe("Glosario", () => {
  it("explains every term of the findings in a sentence", () => {
    for (const id of ["ppm", "f29", "remanente", "giro", "convenio", "din", "utm", "cesion", "factoring", "financiera", "debito", "credito", "neto", "traspaso", "conciliar", "aprox", "por_confirmar", "fecha_supuesta"] as const) {
      expect(GLOSARIO[id].texto.length).toBeGreaterThan(15);
    }
  });

  it("opens with a tap or the keyboard, closes with Escape or a second tap, and the closed text is not in the page", () => {
    render(<p>El <Termino id="ppm" /> se paga cada mes.</p>);
    const t = screen.getByRole("button", { name: "PPM" });
    expect(t).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("note")).toBeNull();
    t.focus();
    fireEvent.click(t); // Enter and Space on a button arrive as a click
    expect(screen.getByRole("note")).toHaveTextContent(/pago a cuenta del impuesto a la renta/);
    expect(t).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(t, { key: "Escape" });
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(t);
    fireEvent.click(t);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("closes when the person taps elsewhere", () => {
    render(<div><Termino id="giro" /><button type="button">otra cosa</button></div>);
    fireEvent.click(screen.getByRole("button", { name: "giro" }));
    expect(screen.getByRole("note")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "otra cosa" }));
    expect(screen.queryByRole("note")).toBeNull();
  });
});
