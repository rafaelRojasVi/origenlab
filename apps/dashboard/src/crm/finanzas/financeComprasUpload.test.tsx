import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "../ui";
import { clearResourceCache } from "../useResource";
import { FinanzasGastosPage } from "./FinanzasGastosPage";

afterEach(() => {
  vi.unstubAllGlobals();
  clearResourceCache();
});

describe("Gastos: «Subir CSV de compras del SII»", () => {
  it("uploads each file as multipart, says what came in and reloads the list", async () => {
    const uploads: string[] = [];
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, "http://localhost").pathname;
      const json = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } }));
      if (init?.method === "POST") {
        expect(init.body).toBeInstanceOf(FormData);
        uploads.push(path);
        return json({ added: 2, already_on_record: 1, skipped: [{ line: 4, external_ref: "61:76543210-K:7", reason: "nota_de_credito" }] });
      }
      reads += 1;
      return json({ month: "2026-11-01", items: [], total_clp: 0 });
    }));
    render(<><FinanzasGastosPage /><Toaster /></>);
    const input = await screen.findByLabelText("Archivo CSV de compras del SII");
    expect(screen.getByRole("button", { name: "Subir CSV de compras del SII" })).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [new File(["x"], "RCV_COMPRA_REGISTRO_1.csv", { type: "text/csv" })] } });
    expect(await screen.findByText(/2 agregados, 1 ya estaban, 1 omitidos \(notas de crédito\)/)).toBeInTheDocument();
    expect(uploads).toEqual(["/v2/commands/import-sii-purchases"]);
    await waitFor(() => expect(reads).toBeGreaterThan(1));
  });
});
