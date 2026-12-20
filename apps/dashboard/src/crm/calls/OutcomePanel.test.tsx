/**
 * «¿Cómo terminó la llamada?»: five outcomes; each one asks what the API needs before «Guardar y
 * siguiente» (a date, a reason, or contact + necesidad + quién decide), then posts `log-call` with
 * an Idempotency-Key. Invented data only.
 */
import "@testing-library/jest-dom";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTS, F1, F2, FUNNEL, ORG, json, queueItem, renderAs, stubApi } from "../../test/callsApiStub";
import { clearResourceCache } from "../useResource";
import { LlamadasPage } from "./LlamadasPage";
import { OutcomePanel } from "./OutcomePanel";

const NOW = new Date("2026-12-20T14:00:00Z");
const QUEUE = { counts: COUNTS, items: [queueItem(), queueItem({ finding_id: F2, name: "Laboratorio Siguiente Ficticio" })] };
const save = () => screen.getByRole("button", { name: "Guardar y siguiente" });

beforeEach(() => clearResourceCache());
afterEach(() => vi.unstubAllGlobals());

function renderPanel(onSaved = vi.fn()) {
  renderAs(<OutcomePanel item={queueItem()} now={NOW} onSaved={onSaved} />);
  return onSaved;
}

describe("OutcomePanel", () => {
  it("tiene cinco resultados y nada se guarda sin elegir uno", () => {
    stubApi({});
    renderPanel();
    for (const name of ["No contesta", "Volver a llamar", "Número malo", "No interesa", "Interesado"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(save()).toBeDisabled();
  });

  it("marca como obligatorio lo que el resultado exige, y nada más", () => {
    stubApi({});
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Interesado" }));
    for (const label of ["Nombre", "Cargo", "Rol en la compra", "¿De dónde salió el dato?"]) expect(screen.getByLabelText(label)).toBeRequired();
    expect(screen.getByLabelText("Correo")).not.toBeRequired();  // correo o teléfono: al menos uno
    expect(screen.getByLabelText("Teléfono")).not.toBeRequired();
    expect(screen.getByRole("radiogroup", { name: "Necesidad" })).toHaveAttribute("aria-required", "true");
    expect(screen.getByRole("radiogroup", { name: "Quién decide" })).toHaveAttribute("aria-required", "true");
    expect(screen.getByRole("radiogroup", { name: "Plazo" })).not.toHaveAttribute("aria-required");
    fireEvent.click(screen.getByRole("button", { name: "Volver a llamar" }));
    expect(screen.getByLabelText("¿Cuándo?")).toBeRequired();
    expect(screen.getByRole("radiogroup", { name: "Necesidad" })).not.toHaveAttribute("aria-required");
    fireEvent.click(screen.getByRole("button", { name: "No interesa" }));
    expect(screen.getByRole("radiogroup", { name: "Motivo" })).toHaveAttribute("aria-required", "true");
  });

  it("«Volver a llamar» pide fecha", () => {
    stubApi({});
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Volver a llamar" }));
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("¿Cuándo?"), { target: { value: "2026-12-22T10:00" } });
    expect(save()).toBeEnabled();
  });

  it("«Volver a llamar» no acepta una hora que ya pasó", () => {
    stubApi({});
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Volver a llamar" }));
    fireEvent.change(screen.getByLabelText("¿Cuándo?"), { target: { value: "2026-12-19T10:00" } });
    expect(save()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Esa hora ya pasó");
  });

  it("reintentar tras un error usa la misma clave; otro cuerpo, otra clave", async () => {
    const calls = stubApi({}, () => json({ detail: "boom" }, 500));
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "No contesta" }));
    fireEvent.click(save());
    await screen.findByRole("alert");
    fireEvent.click(save());
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(2));
    fireEvent.change(screen.getByLabelText("Nota de la llamada"), { target: { value: "Sonó ocupado" } });
    fireEvent.click(save());
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(3));
    const [a, b, c] = calls.filter((x) => x.method === "POST").map((x) => x.key);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it("«No interesa» pide motivo", () => {
    stubApi({});
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "No interesa" }));
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Ya tiene proveedor" }));
    expect(save()).toBeEnabled();
  });

  it("«Interesado» pide contacto, necesidad y quién decide, y envía el rol de compra", async () => {
    const calls = stubApi({}, () => json({ organization_id: ORG, opportunity_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }));
    const onSaved = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Interesado" }));
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Persona Ficticia" } });
    fireEvent.change(screen.getByLabelText("Cargo"), { target: { value: "Jefa de laboratorio" } });
    fireEvent.change(screen.getByLabelText("Correo"), { target: { value: "persona@ficticio.invalid" } });
    fireEvent.change(screen.getByLabelText("Rol en la compra"), { target: { value: "technical" } });
    expect(save()).toBeDisabled();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Necesidad" })).getByRole("radio", { name: "Sí" }));
    expect(save()).toBeDisabled();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Quién decide" })).getByRole("radio", { name: "No sé" }));
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/v2/prospect-findings/log-call");
    expect(post.key).toBeTruthy();
    expect(post.body).toMatchObject({
      finding_id: F1, outcome: "interesado",
      contact: { person_name: "Persona Ficticia", role_title: "Jefa de laboratorio", buyer_role: "technical",
                 email: "persona@ficticio.invalid" },
      qualification: { necesidad: { valor: "si", nota: "" }, quien_decide: { valor: "nose", nota: "" } },
    });
  });

  it("con dos instituciones posibles, pide elegir y reenvía con la elegida", async () => {
    let n = 0;
    const calls = stubApi({}, () => (n++ === 0
      ? json({ error: { code: "conflict", message: "x", details: { code: "organization_ambiguous", message: "¿Cuál de estas instituciones es?",
                                                                    candidates: [{ organization_id: ORG, name: "Instituto Ficticio Uno" }] } } }, 409)
      : json({ organization_id: ORG })));
    const onSaved = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "No contesta" }));
    fireEvent.click(save());
    fireEvent.click(await screen.findByRole("button", { name: "Instituto Ficticio Uno" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls.filter((c) => c.method === "POST")[1].body).toMatchObject({ organization_id: ORG, outcome: "no_contesto" });
  });

  it("un correo en Bajas se dice en español", async () => {
    stubApi({}, () => json({ detail: { code: "contact_blocked", message: "Ese correo está en Bajas; no se registra." } }, 409));
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Número malo" }));
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("Ese correo está en Bajas");
  });
});

describe("Guardar y siguiente en la página", () => {
  it("guarda con el resultado y pasa a la siguiente", async () => {
    const calls = stubApi({ "/v2/prospect-calls/queue": QUEUE, "/v2/prospect-calls/funnel": FUNNEL }, () => json({ organization_id: ORG }));
    renderAs(<LlamadasPage now={NOW} />);
    await screen.findByTestId("call-card");
    fireEvent.click(screen.getByRole("button", { name: "No contesta" }));
    fireEvent.click(save());
    await waitFor(() => expect(within(screen.getByTestId("call-card")).getByRole("heading", { name: "Laboratorio Siguiente Ficticio" })).toBeInTheDocument());
    const post = calls.find((c) => c.method === "POST")!;
    // the number dialled travels with the call: only it is confirmed or marked bad
    expect(post.body).toMatchObject({ finding_id: F1, outcome: "no_contesto", phone: "+56900000001" });
    expect(post.key).toBeTruthy();
    // «Llamadas hoy» is read again from the API, not counted locally
    await waitFor(() => expect(calls.filter((c) => c.path.startsWith("/v2/prospect-calls/funnel"))).toHaveLength(2));
  });
});
