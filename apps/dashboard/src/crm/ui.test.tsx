import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ExternalLink, fmtDate, isSafeExternalHref } from "./ui";

describe("ExternalLink", () => {
  it("renders an https link with noopener noreferrer in a new tab", () => {
    render(<ExternalLink href="https://origenlab.cl/marcas/ika/">Ficha</ExternalLink>);
    const a = screen.getByRole("link", { name: /Ficha/ });
    expect(a).toHaveAttribute("href", "https://origenlab.cl/marcas/ika/");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([
    "javascript:alert(1)",
    " javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "blob:https://origenlab.cl/1234",
    "vbscript:msgbox(1)",
    "file:///etc/hostname",
    "/relative/path",
    "//origenlab.cl/protocol-relative",
    "",
  ])("never renders %j as a link", (href) => {
    render(<ExternalLink href={href}>Abrir</ExternalLink>);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("external-link-refused")).toHaveTextContent("Abrir");
    expect(isSafeExternalHref(href)).toBe(false);
  });
});

describe("Button", () => {
  it("is disabled, says what it is doing and marks itself busy while its write runs", async () => {
    const { Button } = await import("./ui");
    const { rerender } = render(<Button variant="primary">Guardar</Button>);
    const button = screen.getByRole("button", { name: "Guardar" });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy");
    rerender(
      <Button variant="primary" busy busyLabel="Guardando…">
        Guardar
      </Button>,
    );
    const busy = screen.getByRole("button", { name: "Guardando…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy).toHaveAttribute("type", "button");
  });
});

describe("toast", () => {
  it("shows a short line in the Toaster and lets it be dismissed", async () => {
    const { Toaster, toast } = await import("./ui");
    const { act, fireEvent } = await import("@testing-library/react");
    render(<Toaster />);
    act(() => toast("Nota agregada."));
    expect(screen.getByRole("status")).toHaveTextContent("Nota agregada.");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => toast("No se pudo guardar.", "bad"));
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo guardar.");
  });
});

describe("fmtDate", () => {
  it("reads a bare day as that calendar day, in any time zone", () => {
    expect(fmtDate("2026-10-09")).toBe(new Date(2026, 9, 9).toLocaleDateString("es-CL", { day: "2-digit", month: "short", year: "numeric" }));
    expect(fmtDate("2026-10-09")).toMatch(/^09/);
    expect(fmtDate("nope")).toBe("—");
  });
});

describe("layers (Drawer, Modal, ConfirmDialog)", () => {
  it("closes one layer per Escape: a dialog inside a drawer closes alone", async () => {
    const { Drawer, ConfirmDialog } = await import("./ui");
    const { fireEvent } = await import("@testing-library/react");
    const closeDrawer = vi.fn();
    const cancel = vi.fn();
    render(
      <Drawer open onClose={closeDrawer} title="Venta">
        <ConfirmDialog title="Quitar el cobro" lines={["x"]} onCancel={cancel} onConfirm={() => undefined} />
      </Drawer>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(closeDrawer).not.toHaveBeenCalled();
  });

  it("keeps Tab inside an open drawer and gives focus back to the opener", async () => {
    const { Drawer } = await import("./ui");
    const { fireEvent } = await import("@testing-library/react");
    const Probe = ({ open }: { open: boolean }) => (
      <>
        <button type="button">Abrir venta</button>
        <Drawer open={open} onClose={() => undefined} title="Venta"><button type="button">Uno</button><button type="button">Dos</button></Drawer>
      </>
    );
    const { rerender } = render(<Probe open={false} />);
    const opener = screen.getByRole("button", { name: "Abrir venta" });
    opener.focus();
    rerender(<Probe open />);
    const dos = screen.getByRole("button", { name: "Dos" });
    dos.focus();
    fireEvent.keyDown(dos, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cerrar" }));
    fireEvent.keyDown(document.activeElement as Element, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(dos);
    rerender(<Probe open={false} />);
    expect(document.activeElement).toBe(opener);
  });

  it("sends focus from outside the drawer back inside on Tab", async () => {
    const { Drawer } = await import("./ui");
    const { fireEvent } = await import("@testing-library/react");
    render(<><button type="button">Fuera</button><Drawer open onClose={() => undefined} title="Venta"><button type="button">Uno</button></Drawer></>);
    const fuera = screen.getByRole("button", { name: "Fuera" });
    fuera.focus();
    fireEvent.keyDown(fuera, { key: "Tab" });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  });
});
