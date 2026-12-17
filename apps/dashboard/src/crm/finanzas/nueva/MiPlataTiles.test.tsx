import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Equation } from "./MiPlataTiles";
import type { MiPlata } from "./plataApi";

const page = (over: Partial<MiPlata> = {}): MiPlata => ({
  figures: { entregado: 0, separado: 0, por_separar: 0, te_volvio: 0 },
  por_confirmar: { entregas: { count: 0, clp: 0 }, pagos: { count: 0, clp: 0 } },
  transfers: [], ...over,
} as unknown as MiPlata);

describe("Equation", () => {
  it("shows the API's confirmed-only Entregado as it comes, without recomputing", () => {
    render(<Equation data={page({ figures: { entregado: 500000, separado: 200000, por_separar: 300000, te_volvio: 0 } as MiPlata["figures"], transfers: [{ direction: "in", status: "confirmada" }] as MiPlata["transfers"] })} />);
    expect(screen.getByText("$ 500.000")).toBeTruthy();
    expect(screen.getByText("todo confirmado")).toBeTruthy();
  });
  it("says there are no entregas yet instead of «todo confirmado»", () => {
    render(<Equation data={page()} />);
    expect(screen.getByText("todavía no hay entregas")).toBeTruthy();
    expect(screen.queryByText("todo confirmado")).toBeNull();
  });
});
