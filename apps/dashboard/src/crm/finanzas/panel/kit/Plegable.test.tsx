import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Plegable } from "./Plegable";

describe("Plegable", () => {
  it("keeps closed content out of focus and the accessibility tree, and opens on click", () => {
    render(
      <Plegable titulo="Detalle">
        <a href="#x">Enlace escondido</a>
      </Plegable>,
    );
    const toggle = screen.getByRole("button", { name: /Detalle/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Enlace escondido" })).toBeNull();
    expect(screen.getByText("Enlace escondido")).not.toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Enlace escondido" })).toBeVisible();
  });
});
