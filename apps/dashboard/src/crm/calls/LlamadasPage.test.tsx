/**
 * «Llamadas»: the KPI row from the queue counters and today's calls, the queue with its reason,
 * the selected organisation's card (phone as `tel:`, its source or «verificar»). Invented data only.
 */
import "@testing-library/jest-dom";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTS, F2, FUNNEL, VIEWER, queueItem, renderAs, stubApi } from "../../test/callsApiStub";
import { clearResourceCache } from "../useResource";
import { LlamadasPage } from "./LlamadasPage";

const NOW = new Date("2026-12-20T14:00:00Z");
const QUEUE = {
  counts: COUNTS,
  items: [
    queueItem(),
    queueItem({ finding_id: F2, name: "Laboratorio Clínico Ficticio", segment: "clinico", phone: "+56900000002",
                phone_source: "sin_fuente", phone_verified: false, reason: "Volver a llamar hoy" }),
  ],
};

beforeEach(() => clearResourceCache());
afterEach(() => vi.unstubAllGlobals());

describe("LlamadasPage", () => {
  it("muestra los KPI, la cola con su motivo y la tarjeta de la primera", async () => {
    stubApi({ "/v2/prospect-calls/queue": QUEUE, "/v2/prospect-calls/funnel": FUNNEL });
    renderAs(<LlamadasPage now={NOW} />);
    const kpis = await screen.findByTestId("calls-kpis");
    expect(within(kpis).getByTestId("kpi-hoy")).toHaveTextContent(/Llamadas hoy\s*3\s*\/\s*30/);
    expect(within(kpis).getByTestId("kpi-vencidas")).toHaveTextContent("2");
    expect(within(kpis).getByTestId("kpi-llamables")).toHaveTextContent("734");
    expect(within(kpis).getByTestId("kpi-sin-telefono")).toHaveTextContent("2.111");
    const queue = screen.getByRole("list", { name: "Cola de llamadas" });
    expect(within(queue).getByText("Volver a llamar hoy")).toBeInTheDocument();
    const card = screen.getByTestId("call-card");
    expect(within(card).getByRole("heading", { name: "Instituto Ficticio de Aguas" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Llamar/ })).toHaveAttribute("href", "tel:+56900000001");
    expect(within(card).getByText(/Fuente: Registro Ficticio/)).toBeInTheDocument();
  });

  it("al elegir otra, muestra su tarjeta; sin fuente dice «verificar»", async () => {
    stubApi({ "/v2/prospect-calls/queue": QUEUE, "/v2/prospect-calls/funnel": FUNNEL });
    renderAs(<LlamadasPage now={NOW} />);
    fireEvent.click(await screen.findByRole("button", { name: /Laboratorio Clínico Ficticio/ }));
    const card = screen.getByTestId("call-card");
    expect(within(card).getByRole("heading", { name: "Laboratorio Clínico Ficticio" })).toBeInTheDocument();
    expect(within(card).getByText(/verificar/)).toBeInTheDocument();
    expect(within(card).getByText(/Guion · Clínico/)).toBeInTheDocument();
  });

  it("cuenta solo tus llamadas de hoy", async () => {
    const calls = stubApi({ "/v2/prospect-calls/queue": QUEUE, "/v2/prospect-calls/funnel": FUNNEL });
    renderAs(<LlamadasPage now={NOW} />);
    // FUNNEL has 7 calls today: 3 are yours (op-sales), 4 someone else's.
    expect(await screen.findByTestId("kpi-hoy")).toHaveTextContent(/3\s*\/\s*30/);
    expect(calls.some((c) => c.path.includes("/funnel") && c.path.includes("days=0"))).toBe(true);
  });

  it("un visor ve la cola sin llamar ni registrar", async () => {
    stubApi({ "/v2/prospect-calls/queue": QUEUE, "/v2/prospect-calls/funnel": FUNNEL });
    renderAs(<LlamadasPage now={NOW} />, VIEWER);
    const card = await screen.findByTestId("call-card");
    expect(within(card).queryByRole("link", { name: /Llamar/ })).toBeNull();
    expect(within(card).getByText("+56900000001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar y siguiente" })).toBeNull();
    expect(screen.getByText("Solo ventas o administración registran llamadas.")).toBeInTheDocument();
  });

  it("filtra por segmento", async () => {
    const calls = stubApi({ "/v2/prospect-calls/queue": QUEUE, "/v2/prospect-calls/funnel": FUNNEL });
    renderAs(<LlamadasPage now={NOW} />);
    fireEvent.click(await screen.findByRole("button", { name: "Clínico" }));
    await vi.waitFor(() => expect(calls.some((c) => c.path.includes("segment=clinico"))).toBe(true));
  });
});
