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

  // Reloading or closing the tab while a save is on its way would lose it: let the browser ask first.
  useEffect(() => {
    if (pending.size === 0) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.size]);

  const run = useCallback(async (id: string, optimistic: (d: T) => T, command: () => Promise<unknown>, done: string, opts: { undo?: { label: string; run: () => void }; inline?: boolean; sticky?: boolean } = {}): Promise<string | null> => {
    if (inFlight.current.has(id)) return "Ya se está guardando.";
    const before = latest.current;
    inFlight.current.add(id);
    setPending(new Set(inFlight.current));
    patch(optimistic);
    try {
      await command();
      toast(done, "good", opts.undo ? { action: { label: opts.undo.label, onClick: opts.undo.run }, sticky: opts.sticky } : {});
      reload();
      return null;
    } catch (err) {
      if (before !== undefined) patch(() => before);
      const text = plainError(err);
      if (!opts.inline) toast(text, "bad");
      // Only when the server answered (its data may have moved): a lost connection must not turn the page into «Failed to fetch».
      if (refusalOfError(err)) reload();
      return text;
    } finally {
      inFlight.current.delete(id);
      setPending(new Set(inFlight.current));
    }
  }, [patch, reload]);

  return { run, pending };
}
