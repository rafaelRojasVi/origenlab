import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { AuthSessionState } from "../api/authClient";
import { OperatorApiError, onWriteSucceeded, writesSoFar } from "../api/operatorClient";
import { useAuthSession } from "../context/AuthSessionContext";
import { staleReads, KeepsStale } from "./staleReads";

/**
 * One read, four honest outcomes. `permission` (401/403 from the API) and `unavailable`
 * (404, or the proxy's 403 `path_not_allowed`) are kept apart from a real `error`, so a page
 * never says "no data" when the truth is "you may not see this" or "not enabled here".
 */
export type ResourceState<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "permission"; message: string }
  | { kind: "unavailable"; message: string }
  | { kind: "error"; message: string };

export function classifyError(err: unknown): Exclude<ResourceState<never>, { kind: "loading" } | { kind: "ready" }> {
  if (err instanceof OperatorApiError) {
    const text = err.message || "";
    // A refusal that carries a parsed `code` (QuoteRefusal) has the envelope's message, not its raw body.
    const code = (err as { code?: unknown }).code;
    if (err.status === 404 || (err.status === 403 && (text.includes("path_not_allowed") || code === "path_not_allowed"))) {
      return { kind: "unavailable", message: text };
    }
    if (err.status === 401 || err.status === 403) {
      return { kind: "permission", message: text };
    }
    return { kind: "error", message: text || `HTTP ${err.status}` };
  }
  return { kind: "error", message: err instanceof Error ? err.message : String(err) };
}

/**
 * Page memory: the last answer of each read, so reopening a page shows it at once while the
 * read runs again behind it. Memory only — never written to browser storage, since the answers
 * carry contact details. Kept per signed-in operator, role and profile (a viewer never sees an
 * admin's unmasked answer), only for a module-level loader (an inline closure is a new key every
 * render and simply never hits), and dropped on any failed refresh and whenever the session
 * ends (`AuthGate` calls `clearResourceCache`).
 */
interface Kept { data: unknown; at: number; /** came from a background prefetch: fresh enough for a few seconds */ warm: boolean }
const memory = new WeakMap<object, Map<string, Kept>>();
const WARM_MS = 5000;
const remembered = new Set<object>();
const otherMemories = new Set<() => void>();

// A successful write (any section) drops every remembered answer: no screen may show a number older than the save.
// shortcut: all-or-nothing; per-read invalidation when a write is slow enough to hurt the other sections.
onWriteSucceeded(() => clearResourceCache());

export function clearResourceCache(): void {
  remembered.forEach((load) => memory.delete(load));
  remembered.clear();
  otherMemories.forEach((clear) => clear());
}

/** A page memory kept outside `useResource` (a polling page) is dropped with this one. */
export function onClearResourceCache(clear: () => void): void {
  otherMemories.add(clear);
}

function sessionScope(session: AuthSessionState): string | null {
  if (session.kind !== "signed_in") return null;
  return [session.operator.operatorId, session.operator.role, session.profile?.id ?? ""].join("|");
}

/** Whose page memory this is (operator, role, profile), or null when nobody is signed in. */
export function useMemoryScope(): string | null {
  return sessionScope(useAuthSession().session);
}

function memoryKey(scope: string | null, deps: readonly unknown[]): string | null {
  if (scope === null) return null;
  try {
    return `${scope}#${JSON.stringify(deps)}`;
  } catch {
    return null;
  }
}

function recall(load: object, key: string | null): Kept | undefined {
  return key === null ? undefined : memory.get(load)?.get(key);
}

function remember(load: object, key: string, data: unknown, warm = false): void {
  let byKey = memory.get(load);
  if (!byKey) {
    byKey = new Map();
    memory.set(load, byKey);
    remembered.add(load);
  }
  byKey.set(key, { data, at: Date.now(), warm });
}

/**
 * `deps` re-run the read (e.g. a filter changed); `reload` re-runs it on demand. The third value,
 * `refreshing`, is true while a read runs behind data already on screen — so a page can say
 * «Actualizando…» after a save instead of looking as if nothing happened.
 * Inside <KeepStaleReads> a refresh that fails with a plain error keeps the data on screen and reports itself there.
 */
export function useResource<T>(
  load: () => Promise<T>,
  deps: readonly unknown[] = [],
): [ResourceState<T>, () => void, boolean, (change: (data: T) => T) => void] {
  const key = memoryKey(sessionScope(useAuthSession().session), deps);
  const keepStale = useContext(KeepsStale);
  const id = useId();
  const [state, setState] = useState<ResourceState<T>>(() => {
    const kept = recall(load, key);
    return kept === undefined ? { kind: "loading" } : { kind: "ready", data: kept.data as T };
  });
  const loadRef = useRef(load);
  loadRef.current = load;
  const stateRef = useRef(state);
  stateRef.current = state;
  const [tick, setTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  // Which read is on screen: a reload of the same read keeps it while the new answer comes; a new
  // read (another filter, another session) starts from «loading» so stale rows never show.
  const shownRef = useRef<unknown>(null);
  // When the data on screen was read (for the «no se pudo actualizar» pill).
  const shownAt = useRef(Date.now());

  useEffect(() => {
    let alive = true;
    const loader = loadRef.current;
    const kept = recall(loader, key);
    const identity = [key, ...deps];
    const sameRead =
      Array.isArray(shownRef.current) &&
      (shownRef.current as unknown[]).length === identity.length &&
      (shownRef.current as unknown[]).every((v, i) => Object.is(v, identity[i]));
    shownRef.current = identity;
    const hadData = kept !== undefined || (sameRead && stateRef.current.kind === "ready");
    if (kept !== undefined) shownAt.current = kept.at;
    setState((prev) => {
      if (kept !== undefined) return { kind: "ready", data: kept.data as T };
      return sameRead && prev.kind === "ready" ? prev : { kind: "loading" };
    });
    // A prefetch answered a moment ago (this tab's own hoisted reads): that is this read, do not ask twice.
    if (kept?.warm && tick === 0 && Date.now() - kept.at < WARM_MS) return;
    setRefreshing(true);
    if (keepStale && hadData) staleReads.refreshing(id, true);
    const startedAt = writesSoFar();
    // A read superseded by a newer one (a reload, another filter, the page closed) answers into
    // nothing: neither its rows nor its failure may touch the memory the newer read keeps.
    loader()
      .then((data) => {
        if (!alive) return;
        // A write landed while this read was on its way: its answer may predate the save, so it is shown but not kept.
        if (key !== null && writesSoFar() === startedAt) remember(loader, key, data);
        shownAt.current = Date.now();
        if (keepStale) staleReads.failed(id, null);
        setState({ kind: "ready", data });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const failure = classifyError(err);
        if (keepStale && hadData && failure.kind === "error") {
          staleReads.failed(id, { at: shownAt.current, retry: reload });
          return;
        }
        if (key !== null) memory.get(loader)?.delete(key);
        if (keepStale) staleReads.failed(id, null);
        setState(failure);
      })
      .finally(() => {
        if (!alive) return;
        setRefreshing(false);
        if (keepStale) staleReads.refreshing(id, false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, key, ...deps]);
  useEffect(() => () => staleReads.forget(id), [id]);

  // Apply a write's known effect to the answer on screen at once, before the reload confirms it.
  // A page calls `reload` right after, so a wrong guess lives only until the server answers.
  const patch = useCallback(
    (change: (data: T) => T) => {
      setState((prev) => {
        if (prev.kind !== "ready") return prev;
        const data = change(prev.data);
        if (key !== null) remember(loadRef.current, key, data);
        return { kind: "ready", data };
      });
    },
    [key],
  );
  return [state, reload, refreshing && state.kind === "ready", patch];
}

type Loader = () => Promise<unknown>;

async function prefetchOne(load: Loader, scope: string): Promise<void> {
  const key = memoryKey(scope, []);
  if (key === null || recall(load, key)) return;
  const startedAt = writesSoFar();
  try {
    const data = await load();
    if (writesSoFar() === startedAt) remember(load, key, data, true);
  } catch {
    /* a prefetch that fails is just not there: the page asks again when it opens */
  }
}

/**
 * Start these reads now, at the top of a page, so the blocks below do not wait for their own mount to ask
 * (module-level loaders, no deps). With `idle`, the reads run later, one at a time, only when the browser
 * is idle and the user has not asked to save data: that is warming the other tabs.
 */
export function usePrefetch(loaders: readonly Loader[], idle = false): void {
  const scope = useMemoryScope();
  const list = useRef(loaders);
  list.current = loaders;
  useEffect(() => {
    if (scope === null) return;
    if (!idle) {
      list.current.forEach((l) => void prefetchOne(l, scope));
      return;
    }
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const queue = [...list.current];
    const step = () => {
      const next = queue.shift();
      if (stop || !next) return;
      void prefetchOne(next, scope).then(() => {
        if (!stop) timer = setTimeout(pump, 300);
      });
    };
    const pump = () => {
      const ric = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) ric(step, { timeout: 2000 });
      else step();
    };
    timer = setTimeout(pump, 1000); // let the tab on screen paint first
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [scope, idle]);
}
