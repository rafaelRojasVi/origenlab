/**
 * «Buscar teléfono»: organisations without a phone; a phone is saved only with the https page it
 * was read on, and a machine-proposed one is confirmed with a click. Invented data only.
 */
import "@testing-library/jest-dom";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTS, F1, F2, VIEWER, json, renderAs, stubApi } from "../../test/callsApiStub";
import { clearResourceCache } from "../useResource";
import { BuscarTelefonoPage } from "./BuscarTelefonoPage";

const row = (over: Record<string, unknown> = {}) => ({
  finding_id: F1, name: "Instituto Ficticio Sin Teléfono", segment: "agua_ambiente", place: "Comuna Ficticia",
  why: "Laboratorio · ETFA", website: null, proposed_phone: null, proposed_source: null, ...over,
});
const LIST = { total: 2, items: [row(), row({ finding_id: F2, name: "Laboratorio Propuesto Ficticio", proposed_phone: "+56900000009",
                                               proposed_source: "https://ficticio.invalid/contacto" })] };

const LIST_60 = { ...LIST, total: 60 };

beforeEach(() => clearResourceCache());
afterEach(() => vi.unstubAllGlobals());

describe("BuscarTelefonoPage", () => {
  it("«Guardar» exige un enlace https:// y envía el teléfono con su fuente", async () => {
    const calls = stubApi({ "/v2/prospect-calls/no-phone": LIST, "/v2/prospect-calls/queue": { counts: COUNTS, items: [] } },
                          () => json({ ok: true }));
    renderAs(<BuscarTelefonoPage />);
    const first = await screen.findByTestId(`no-phone-${F1}`);
    expect(screen.getByTestId("kpi-sin-telefono")).toHaveTextContent("2.111");
    const guardar = within(first).getByRole("button", { name: "Guardar" });
    fireEvent.change(within(first).getByLabelText("Teléfono"), { target: { value: "+56900000003" } });
    expect(guardar).toBeDisabled();
    fireEvent.change(within(first).getByLabelText("¿Dónde lo leíste? (enlace)"), { target: { value: "http://ficticio.invalid" } });
    expect(guardar).toBeDisabled();
    fireEvent.change(within(first).getByLabelText("¿Dónde lo leíste? (enlace)"), { target: { value: "https://ficticio.invalid/contacto" } });
    expect(guardar).toBeEnabled();
    fireEvent.click(guardar);
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/v2/commands/edit-prospect");
    expect(post.body).toEqual({ finding_id: F1, changes: { phone: "+56900000003", phone_source_url: "https://ficticio.invalid/contacto" } });
    expect(post.key).toBeTruthy();
  });

  it("guarda con la misma clave mientras teléfono y enlace no cambian", async () => {
    const calls = stubApi({ "/v2/prospect-calls/no-phone": LIST, "/v2/prospect-calls/queue": { counts: COUNTS, items: [] } },
                          () => json({ detail: "boom" }, 500));
    renderAs(<BuscarTelefonoPage />);
    const first = await screen.findByTestId(`no-phone-${F1}`);
    fireEvent.change(within(first).getByLabelText("Teléfono"), { target: { value: "+56900000003" } });
    fireEvent.change(within(first).getByLabelText("¿Dónde lo leíste? (enlace)"), { target: { value: "https://ficticio.invalid/a" } });
    const guardar = within(first).getByRole("button", { name: "Guardar" });
    fireEvent.click(guardar);
    await within(first).findByRole("alert");
    fireEvent.click(guardar);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(2));
    fireEvent.change(within(first).getByLabelText("Teléfono"), { target: { value: "+56900000004" } });
    fireEvent.click(guardar);
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(3));
    const [a, b, c] = calls.filter((x) => x.method === "POST").map((x) => x.key);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it("un visor no ve «Confirmar» ni «Guardar»", async () => {
    stubApi({ "/v2/prospect-calls/no-phone": LIST, "/v2/prospect-calls/queue": { counts: COUNTS, items: [] } });
    renderAs(<BuscarTelefonoPage />, VIEWER);
    await screen.findByTestId(`no-phone-${F1}`);
    expect(screen.queryByRole("button", { name: "Confirmar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
  });

  it("un teléfono propuesto se confirma con un clic", async () => {
    const calls = stubApi({ "/v2/prospect-calls/no-phone": LIST, "/v2/prospect-calls/queue": { counts: COUNTS, items: [] } },
                          () => json({ ok: true }));
    renderAs(<BuscarTelefonoPage />);
    const second = await screen.findByTestId(`no-phone-${F2}`);
    expect(within(second).getByText(/propuesto/)).toBeInTheDocument();
    fireEvent.click(within(second).getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({
      finding_id: F2, changes: { phone: "+56900000009", phone_source_url: "https://ficticio.invalid/contacto" } });
    expect(within(screen.getByTestId(`no-phone-${F1}`)).queryByRole("button", { name: "Confirmar" })).toBeNull();
  });

  it("al guardar todas las cargadas sigue «Ver más» si quedan más", async () => {
    stubApi({ "/v2/prospect-calls/no-phone": { total: 60, items: [row()] }, "/v2/prospect-calls/queue": { counts: COUNTS, items: [] } },
            () => json({ ok: true }));
    renderAs(<BuscarTelefonoPage />);
    const first = await screen.findByTestId(`no-phone-${F1}`);
    fireEvent.change(within(first).getByLabelText("Teléfono"), { target: { value: "+56900000003" } });
    fireEvent.change(within(first).getByLabelText("¿Dónde lo leíste? (enlace)"), { target: { value: "https://ficticio.invalid/c" } });
    fireEvent.click(within(first).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(screen.queryByTestId(`no-phone-${F1}`)).toBeNull());
    expect(screen.getByRole("button", { name: "Ver más" })).toBeInTheDocument();
    expect(screen.queryByText("Todas tienen teléfono")).toBeNull();
  });

  it("«Ver más» pide desde donde quedó la lista, descontando las ya guardadas", async () => {
    const calls = stubApi({ "/v2/prospect-calls/no-phone": (u: URL) => u.searchParams.get("offset") === "0" ? LIST_60 : { total: 59, items: [] },
                            "/v2/prospect-calls/queue": { counts: COUNTS, items: [] } }, () => json({ ok: true }));
    renderAs(<BuscarTelefonoPage />);
    const first = await screen.findByTestId(`no-phone-${F1}`);
    fireEvent.change(within(first).getByLabelText("Teléfono"), { target: { value: "+56900000003" } });
    fireEvent.change(within(first).getByLabelText("¿Dónde lo leíste? (enlace)"), { target: { value: "https://ficticio.invalid/c" } });
    fireEvent.click(within(first).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(screen.queryByTestId(`no-phone-${F1}`)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Ver más" }));
    // the saved row left the server's list: the next page starts one row earlier
    await waitFor(() => expect(calls.some((c) => c.path.includes("/no-phone") && c.path.includes("offset=49"))).toBe(true));
  });
});
