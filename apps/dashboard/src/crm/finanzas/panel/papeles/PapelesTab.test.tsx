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

  it("«Marcar emitida» moves the sale to the sales invoices, and «Deshacer» brings it back", () => {
    montar();
    fireEvent.click(chip(/^Por emitir/));
    fireEvent.click(screen.getAllByRole("button", { name: "Marcar emitida" })[0]);
    expect(chip(/^Facturas de venta/)).toHaveTextContent("(3)");
    expect(chip(/^Por emitir/)).toHaveTextContent("(0)");
    expect(screen.getByText("No hay facturas por emitir.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(chip(/^Facturas de venta/)).toHaveTextContent("(2)");
    expect(chip(/^Por emitir/)).toHaveTextContent("(1)");
  });

  it("links a sale invoice to its sale through the tab router", () => {
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getAllByRole("link", { name: "Cliente Ficticio" })[0]);
    expect(window.location.hash).toContain("00000000-0000-4000-8000-000000000001");
  });

  it("opens an invoice in a drawer and keeps the attached file name", () => {
    montar();
    fireEvent.click(within(screen.getAllByRole("table")[0]).getByText("N.º 101"));
    const d = screen.getByRole("dialog");
    expect(within(d).getByText("Todavía no hay archivo de este papel")).toBeInTheDocument();
    const input = within(d).getByLabelText("Adjuntar el archivo", { selector: "input" });
    fireEvent.change(input, { target: { files: [new File(["x"], "factura.pdf", { type: "application/pdf" })] } });
    expect(within(d).getByText("factura.pdf")).toBeInTheDocument();
  });
});
