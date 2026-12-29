import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../shell/acciones";
import { ComoPersona } from "../shell/personaPrueba";
import { PanelProvider } from "../shell/store";
import { fixtureSnapshot } from "../snapshot/fixture";
import { loadPanelSnapshot } from "../snapshot/loader";
import { EnvioHoja } from "./EnvioAjustes";

vi.mock("../snapshot/loader", () => ({ loadPanelSnapshot: vi.fn() }));
beforeEach(() => vi.mocked(loadPanelSnapshot).mockResolvedValue(structuredClone(fixtureSnapshot)));

const pedidos = [{ id: "o1", version: 2, fecha_supuesta: null, import_estimate_clp: null }];
const montar = (send: Ctx["send"], estimacionInicial: number | null) =>
  render(<ComoPersona><PanelProvider initial={structuredClone(fixtureSnapshot)} ctx={{ send, attach: async () => "d", attachOc: async () => "o", removeOc: async () => undefined }}>
    <EnvioHoja titulo="Envío ficticio" pedidos={pedidos} modos={["estimacion"]} estimacionInicial={estimacionInicial} onClose={() => undefined} /></PanelProvider></ComoPersona>);

describe("EnvioHoja", () => {
  it("the estimate on screen came from the quotes: typing the same number still saves it as the person's own", async () => {
    const send = vi.fn(async () => ({}));
    montar(send, 700000);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("/v2/commands/set-import-estimate", expect.objectContaining({ order_id: "o1", import_estimate_clp: 700000 })));
  });

  it("with nothing typed and no stored estimate it says nothing changed and sends nothing", () => {
    const send = vi.fn(async () => ({}));
    montar(send, null);
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(screen.getByRole("alert")).toHaveTextContent("No cambiaste nada.");
    expect(send).not.toHaveBeenCalled();
  });
});
