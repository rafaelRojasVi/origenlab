import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../../../useLeave";

export const COUNT_UP_MS = 450;

/**
 * Usage: `const shown = useCountUp(value)`: on the first render `shown === value`; when `value` later
 * changes, `shown` runs from the old number to the new one in 450 ms (ease-out). With
 * `prefers-reduced-motion` it jumps at once. Used by `<Monto contar />`.
 */
export function useCountUp(value: number, ms: number = COUNT_UP_MS): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (from.current === value) return;
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      from.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const origin = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const v = Math.round(origin + (value - origin) * (1 - (1 - t) ** 3));
      from.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}
