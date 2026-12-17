import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./docsApi", () => ({ documentUrl: vi.fn(async (id: string) => ({ url: `https://files.test/${id}`, expires_in: 600, filename: id })) }));
import { DocViewer } from "./DocViewer";

const doc = (id: string, content_type: string) => ({ id, kind: "factura", filename: `${id}.x`, content_type, byte_size: 1, attached_at: "2026-12-01", attached_by: "" });
const docs = [doc("a", "application/pdf"), doc("b", "image/png")];

describe("DocViewer", () => {
  it("shows a PDF in a frame and an image as an image, and steps with the arrows", async () => {
    const onSelect = vi.fn();
    const { rerender } = render(<DocViewer title="Fila" docs={docs} docId="a" onSelect={onSelect} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTitle("a.x").getAttribute("src")).toBe("https://files.test/a"));
    expect((screen.getByRole("button", { name: "Archivo anterior" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Archivo siguiente" }));
    expect(onSelect).toHaveBeenCalledWith("b");
    rerender(<DocViewer title="Fila" docs={docs} docId="b" onSelect={onSelect} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole("img", { name: "b.x" }).getAttribute("src")).toBe("https://files.test/b"));
    expect((screen.getByRole("button", { name: "Archivo siguiente" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("offers remove only when the page can remove", () => {
    const onRemove = vi.fn();
    render(<DocViewer title="Fila" docs={docs} docId="a" onSelect={() => {}} onClose={() => {}} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    expect(onRemove).toHaveBeenCalledWith(docs[0]);
  });
});
