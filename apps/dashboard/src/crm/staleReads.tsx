/**
 * Money screens never pass an old answer off as a fresh one. Inside <KeepStaleReads> a read that
 * fails to refresh keeps the answer on screen and says so (with the time of that answer and a retry);
 * a refresh that works behind data on screen shows a quiet «actualizando…». Both are fixed pills,
 * so nothing on the page moves. Outside it, `useResource` keeps its old behaviour (a failure replaces the data).
 */
import { createContext, useSyncExternalStore, type ReactNode } from "react";

const OptedIn = createContext(false);
export const KeepsStale = OptedIn;

interface Failure { at: number; retry: () => void }
interface Snap { failures: ReadonlyMap<string, Failure>; busy: number }

const failures = new Map<string, Failure>();
const busy = new Set<string>();
const subs = new Set<() => void>();
let snap: Snap = { failures: new Map(), busy: 0 };

function publish(): void {
  snap = { failures: new Map(failures), busy: busy.size };
  subs.forEach((f) => f());
}

/** A read reports itself by id: refreshing behind data, or failed to refresh (`null` = fine). */
export const staleReads = {
  refreshing(id: string, on: boolean): void {
    if (on === busy.has(id)) return;
    if (on) busy.add(id); else busy.delete(id);
    publish();
  },
  failed(id: string, failure: Failure | null): void {
    if (failure) failures.set(id, failure); else if (!failures.delete(id)) return;
    publish();
  },
  forget(id: string): void {
    const had = failures.delete(id) || busy.delete(id);
    if (had) publish();
  },
};

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const current = () => snap;

const clock = (at: number) => new Date(at).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false });

function Pills() {
  const { failures: bad, busy: n } = useSyncExternalStore(subscribe, current);
  const oldest = [...bad.values()].reduce<number | null>((a, f) => (a === null || f.at < a ? f.at : a), null);
  return (
    <div className="pointer-events-none fixed bottom-3 left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-1" aria-live="polite">
      {oldest !== null ? (
        <p role="status" className="pointer-events-auto rounded-full border border-bad/40 bg-bad-bg px-3 py-1.5 text-[12.5px] font-semibold text-bad shadow">
          No se pudo actualizar · estos datos son de las {clock(oldest)} ·{" "}
          <button type="button" className="underline underline-offset-2" onClick={() => bad.forEach((f) => f.retry())}>reintentar</button>
        </p>
      ) : n > 0 ? <p className="rounded-full bg-canvas-raised px-2.5 py-1 text-[11.5px] text-ink-faint shadow">actualizando…</p> : null}
    </div>
  );
}

export function KeepStaleReads({ children }: { children: ReactNode }) {
  return <OptedIn.Provider value={true}>{children}<Pills /></OptedIn.Provider>;
}
