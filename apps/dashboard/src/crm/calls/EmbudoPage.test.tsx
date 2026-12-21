/** «Embudo»: six stages of the 30-day trial, real against goal, from the call log. Invented data only. */
import "@testing-library/jest-dom";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUNNEL, renderAs, stubApi } from "../../test/callsApiStub";
import { clearResourceCache } from "../useResource";
import { EmbudoPage } from "./EmbudoPage";

beforeEach(() => clearResourceCache());
afterEach(() => vi.unstubAllGlobals());

describe("EmbudoPage", () => {
  it("muestra las seis etapas con sus metas", async () => {
    const calls = stubApi({ "/v2/prospect-calls/funnel": FUNNEL });
    renderAs(<EmbudoPage />);
    const stages = await screen.findAllByTestId(/^stage-/);
    expect(stages.map((s) => within(s).getByTestId("goal").textContent)).toEqual(
      ["meta 600", "meta 150", "meta 50", "meta 15", "meta 10", "meta 2"]);
    expect(screen.getByTestId("stage-calls")).toHaveTextContent("Llamadas");
    expect(screen.getByTestId("stage-calls")).toHaveTextContent("4");
    expect(screen.getByText("Ya tiene proveedor")).toBeInTheDocument();
    expect(screen.getByText("Operador Ficticio")).toBeInTheDocument();
    expect(calls[0].path).toContain("days=30");
  });
});
