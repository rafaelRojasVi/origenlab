import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BulkBar } from "./BulkBar";

const bar = (onPay = vi.fn()) => render(<BulkBar n={2} totalClp={1000} today="2026-12-15" busy={false} progress={null} failures={[]} caseChoices={null} assignable={0} onPay={onPay} onAssign={() => {}} onClear={() => {}} />);

describe("BulkBar date", () => {
  it("refuses to pay while the typed day is not a real day, and sends a valid one", () => {
    const onPay = vi.fn(); bar(onPay);
    const box = screen.getByLabelText("Pagado el, para todas");
    fireEvent.change(box, { target: { value: "31-02-2026" } });
    expect(screen.getByRole("button", { name: "Tatiana" })).toBeDisabled();
    fireEvent.change(box, { target: { value: "10-12-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Tatiana" }));
    expect(onPay).toHaveBeenCalledWith("tatiana", "2026-12-10");
  });
  it("a future day also blocks the buttons instead of paying without a date", () => {
    bar();
    fireEvent.change(screen.getByLabelText("Pagado el, para todas"), { target: { value: "20-12-2026" } });
    expect(screen.getByRole("button", { name: "Sebastián" })).toBeDisabled();
  });
});
