import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../snapshot/fixture";
import { PanelProvider } from "../shell/store";
import { Toaster } from "../../../ui";
import { PapelesTab } from "./index";

beforeEach(() => {
  window.scrollTo = vi.fn();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});
const montar = () => render(<PanelProvider initial={structuredClone(fixtureSnapshot)}><PapelesTab /><Toaster /></PanelProvider>);
const chip = (n: RegExp) => screen.getByRole("button", { name: n });

describe("PapelesTab", () => {
  it("shows the four views with their counts, one table at a time", () => {
    montar();
    expect(chip(/^Facturas de venta/)).toHaveTextContent("(2)");
    expect(chip(/^Facturas de compra/)).toHaveTextContent("(1)");
    expect(chip(/^Por emitir/)).toHaveTextContent("(1)");
    expect(chip(/^Faltan/)).toHaveTextContent("(1)");
    expect(screen.getAllByRole("table", { name: /Facturas de venta/ })).toHaveLength(1);
    fireEvent.click(chip(/^Facturas de compra/));
    expect(screen.getByRole("table", { name: /Facturas de compra/ })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: /Facturas de venta/ })).not.toBeInTheDocument();
  });

  it("«Marcar emitida» is disabled and says why (no command marks an invoice by hand)", () => {
    montar();
    fireEvent.click(chip(/^Por emitir/));
    const b = screen.getAllByRole("button", { name: "Marcar emitida" })[0];
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("title", expect.stringContaining("todavía no guarda nada"));
    expect(chip(/^Por emitir/)).toHaveTextContent("(1)"); // nothing moved
  });

  it("links a sale invoice to its sale through the tab router", () => {
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getAllByRole("link", { name: "Cliente Ficticio" })[0]);
    expect(window.location.hash).toContain("00000000-0000-4000-8000-000000000001");
  });

  it("opens an invoice in a drawer; «Adjuntar» is disabled with its reason", () => {
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getByText("N.º 101"));
    const d = screen.getByRole("dialog");
    expect(within(d).getByText("Este papel todavía no se abre aquí")).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Adjuntar el archivo" })).toBeDisabled();
  });
});
