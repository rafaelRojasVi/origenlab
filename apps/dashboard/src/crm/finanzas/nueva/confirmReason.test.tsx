import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "../../ui";

describe("ConfirmDialog with a reason", () => {
  it("takes at most the command's 500 characters, refuses a blank reason, and Esc cancels", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmDialog title="Quitar" lines={["x"]} requireReason reasonMax={500} onCancel={onCancel} onConfirm={onConfirm} />);
    const box = screen.getByLabelText(/Motivo/) as HTMLTextAreaElement;
    expect(box.maxLength).toBe(500);
    fireEvent.change(box, { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Confirmar" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
