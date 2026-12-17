import { refusalOfError } from "../../../api/refusalEnvelope";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "../../ui";
import { plainError } from "./plainError";

/**
 * A button that changes at once: `run` applies its effect to the page, sends the command, and puts the page
 * back if the API refuses; it answers null, or the plain message (shown as a toast unless `inline`). A row with a write in flight cannot be pressed twice.
 */
export function useWrites<T>(data: T | undefined, patch: (change: (d: T) => T) => void, reload: () => void) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(new Set<string>());
  const latest = useRef(data);
  latest.current = data;
  // The optimistic effects in the order they were applied, over the page as it was before the first of them. A refused write
  // leaves only its own entry: the others stay, instead of the whole page going back to a snapshot that predates them.
  const base = useRef<T | undefined>(undefined);
  const effects = useRef<Array<{ key: number; apply: (d: T) => T }>>([]);
  const seq = useRef(0);

  // Reloading or closing the tab while a save is on its way would lose it: let the browser ask first.
  useEffect(() => {
    if (pending.size === 0) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.size]);

  const run = useCallback(async (id: string, optimistic: (d: T) => T, command: () => Promise<unknown>, done: string, opts: { undo?: { label: string; run: () => void }; inline?: boolean; sticky?: boolean } = {}): Promise<string | null> => {
    if (inFlight.current.has(id)) return "Ya se está guardando.";
    if (effects.current.length === 0) base.current = latest.current;
    const mine = { key: ++seq.current, apply: optimistic };
    effects.current.push(mine);
    inFlight.current.add(id);
    setPending(new Set(inFlight.current));
    patch(optimistic);
    try {
      await command();
      if (done) toast(done, "good", opts.undo ? { action: { label: opts.undo.label, onClick: opts.undo.run }, sticky: opts.sticky } : {});  // "": a batch says it once
      reload();
      return null;
    } catch (err) {
      effects.current = effects.current.filter((e) => e.key !== mine.key);
      const from = base.current;
      if (from !== undefined) patch(() => effects.current.reduce<T>((d, e) => e.apply(d), from));
      const text = plainError(err);
      if (!opts.inline) toast(text, "bad");
      // Only when the server answered (its data may have moved): a lost connection must not turn the page into «Failed to fetch».
      if (refusalOfError(err)) reload();
      return text;
    } finally {
      inFlight.current.delete(id);
      if (inFlight.current.size === 0) effects.current = [];
      setPending(new Set(inFlight.current));
    }
  }, [patch, reload]);

  return { run, pending };
}
