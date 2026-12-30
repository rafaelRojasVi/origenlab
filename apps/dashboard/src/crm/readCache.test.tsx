import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OperatorApiError, either, fetchJsonGet, installWriteWatch, noteWrite, requestTimeoutMs, writesSoFar } from "../api/operatorClient";
import type { AuthSessionState } from "../api/authClient";
import { AuthSessionContext } from "../context/AuthSessionContext";
import { KeepStaleReads } from "./staleReads";
import { usePrefetch, useResource } from "./useResource";
import { MetaYCobro } from "./finanzas/nueva/MetaYCobro";

// Every value below is invented; the repository is public.
const session: AuthSessionState = {
  kind: "signed_in",
  operator: { operatorId: "op-a", email: "operador@ejemplo.invalid", displayName: "Operador", role: "admin" },
  method: "google_session",
  profile: null,
};
const inSession = (children: ReactNode) => (
  <AuthSessionContext.Provider value={{ session, signOut: async () => true }}>{children}</AuthSessionContext.Provider>
);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** A loader whose answers the test decides, one per call; a stable identity like the module-level fetchers. */
function loaderWithCalls() {
  const calls: Array<ReturnType<typeof deferred<string>>> = [];
  const load = () => { const d = deferred<string>(); calls.push(d); return d.promise; };
  return { load, calls };
}

function Probe({ load }: { load: () => Promise<string> }) {
  const [state, reload] = useResource(load);
  return (
    <div>
      <p data-testid="probe">{state.kind === "ready" ? `ready:${state.data}` : state.kind}</p>
      <button type="button" onClick={reload}>recargar</button>
    </div>
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("one request per read", () => {
  it("shares one GET among concurrent identical reads, each with its own copy", async () => {
    const answer = deferred<unknown>();
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => answer.promise }));
    vi.stubGlobal("fetch", fetchMock);
    const reads = [fetchJsonGet<{ n: number }>("/x"), fetchJsonGet<{ n: number }>("/x"), fetchJsonGet<{ n: number }>("/x")];
    answer.resolve({ n: 1 });
    const [a, b, c] = await Promise.all(reads);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ n: 1 });
    expect(a).not.toBe(b);
    expect(b).not.toBe(c);
    await fetchJsonGet("/x"); // the first one is over: a later read asks again
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("stale-while-revalidate", () => {
  it("paints the last answer at once on the second visit, refreshes behind it, and no spinner", async () => {
    const { load, calls } = loaderWithCalls();
    const first = render(inSession(<Probe load={load} />));
    await act(async () => calls[0].resolve("v1"));
    first.unmount();
    render(inSession(<Probe load={load} />));
    expect(screen.getByTestId("probe")).toHaveTextContent("ready:v1");
    expect(calls).toHaveLength(2);
    await act(async () => calls[1].resolve("v2"));
    expect(screen.getByTestId("probe")).toHaveTextContent("ready:v2");
  });

  it("a successful write drops what was remembered, so the next visit never shows a number older than the save", async () => {
    const { load, calls } = loaderWithCalls();
    const first = render(inSession(<Probe load={load} />));
    await act(async () => calls[0].resolve("v1"));
    first.unmount();
    act(() => noteWrite());
    render(inSession(<Probe load={load} />));
    expect(screen.getByTestId("probe")).toHaveTextContent("loading");
  });

  it("a read that was on its way when a write landed is shown but not remembered", async () => {
    const { load, calls } = loaderWithCalls();
    const first = render(inSession(<Probe load={load} />));
    act(() => noteWrite());
    await act(async () => calls[0].resolve("older"));
    first.unmount();
    render(inSession(<Probe load={load} />));
    expect(screen.getByTestId("probe")).toHaveTextContent("loading");
  });

  it("watches fetch: a write that works invalidates, a GET or a refused write does not", async () => {
    const replies = [{ ok: true }, { ok: true }, { ok: false }];
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(replies.shift())));
    installWriteWatch();
    const { load, calls } = loaderWithCalls();
    const first = render(inSession(<Probe load={load} />));
    await act(async () => calls[0].resolve("v1"));
    first.unmount();
    await window.fetch("/v2/x");
    await window.fetch("/v2/commands/y", { method: "POST" });
    const second = render(inSession(<Probe load={load} />));
    expect(screen.getByTestId("probe")).toHaveTextContent("loading");
    second.unmount();
  });
});

describe("fetch watch: timeout and read-only preview", () => {
  it("a price preview does not count as a write; every request gets a timeout signal", async () => {
    const seen: (AbortSignal | undefined | null)[] = [];
    vi.stubGlobal("fetch", vi.fn((_u: unknown, init?: RequestInit) => { seen.push(init?.signal); return Promise.resolve({ ok: true }); }));
    (window as { __writeWatch?: true }).__writeWatch = undefined;
    installWriteWatch();
    const before = writesSoFar();
    await window.fetch("/v2/quotes/preview", { method: "POST" });
    expect(writesSoFar()).toBe(before);
    await window.fetch("/v2/commands/y", { method: "POST" });
    expect(writesSoFar()).toBe(before + 1);
    expect(seen.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("a browser without AbortSignal.any still joins the caller's signal with the timeout", () => {
    const any = AbortSignal.any;
    (AbortSignal as { any?: unknown }).any = undefined;
    try {
      const caller = new AbortController();
      const limit = new AbortController();
      const both = either(caller.signal, limit.signal);
      expect(both.aborted).toBe(false);
      limit.abort(new DOMException("slow", "TimeoutError"));
      expect((both.reason as DOMException).name).toBe("TimeoutError");
      expect(either(AbortSignal.abort(), new AbortController().signal).aborted).toBe(true);
    } finally {
      AbortSignal.any = any;
    }
  });

  it("limits: reads 30 s, JSON writes 60 s, uploads and PDF/xlsx 180 s", () => {
    expect(requestTimeoutMs("GET", "/v2/x", undefined)).toBe(30_000);
    expect(requestTimeoutMs("POST", "/v2/commands/y", "{}")).toBe(60_000);
    expect(requestTimeoutMs("POST", "/v2/commands/up", new FormData())).toBe(180_000);
    expect(requestTimeoutMs("GET", "/v2/quotes/1/pdf", undefined)).toBe(180_000);
  });
});

describe("a refresh that fails on a money screen", () => {
  it("keeps the old data, says when it is from, and recovers on «reintentar»", async () => {
    const { load, calls } = loaderWithCalls();
    const first = render(inSession(<KeepStaleReads><Probe load={load} /></KeepStaleReads>));
    await act(async () => calls[0].resolve("v1"));
    first.unmount();
    render(inSession(<KeepStaleReads><Probe load={load} /></KeepStaleReads>));
    expect(screen.getByText("actualizando…")).toBeInTheDocument();
    await act(async () => calls[1].reject(new OperatorApiError("caído", 502)));
    expect(screen.getByTestId("probe")).toHaveTextContent("ready:v1");
    expect(screen.getByRole("status")).toHaveTextContent(/No se pudo actualizar · estos datos son de las \d\d:\d\d/);
    fireEvent.click(screen.getByRole("button", { name: "reintentar" }));
    await act(async () => calls[2].resolve("v3"));
    expect(screen.getByTestId("probe")).toHaveTextContent("ready:v3");
    expect(screen.queryByText(/No se pudo actualizar/)).not.toBeInTheDocument();
  });

  it("outside a money screen a failed refresh still replaces the data with the error", async () => {
    const { load, calls } = loaderWithCalls();
    const first = render(inSession(<Probe load={load} />));
    await act(async () => calls[0].resolve("v1"));
    first.unmount();
    render(inSession(<Probe load={load} />));
    await act(async () => calls[1].reject(new OperatorApiError("caído", 502)));
    expect(screen.getByTestId("probe")).toHaveTextContent("error");
  });
});

describe("prefetch and collapsed blocks", () => {
  function Hoisted({ load }: { load: () => Promise<string> }) {
    usePrefetch([load]);
    return null;
  }

  it("a prefetched read is on screen at once and is not asked twice", async () => {
    const { load, calls } = loaderWithCalls();
    render(inSession(<Hoisted load={load} />));
    expect(calls).toHaveLength(1);
    await act(async () => calls[0].resolve("v1"));
    render(inSession(<Probe load={load} />));
    expect(screen.getByTestId("probe")).toHaveTextContent("ready:v1");
    expect(calls).toHaveLength(1);
  });

  it("a collapsed block asks for nothing until it is opened", () => {
    const fetchMock = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(inSession(<MetaYCobro />));
    expect(fetchMock).not.toHaveBeenCalled();
    const details = container.querySelector("details") as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(fetchMock).toHaveBeenCalledTimes(2); // hoy and resumen, once each
  });
});
