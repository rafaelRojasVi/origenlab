import { useEffect, useRef, useState } from "react";

/** The width of an element, kept current with a ResizeObserver (a fixed fallback where there is none, e.g. in tests). */
export function useWidth<T extends HTMLElement>(fallback = 520): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setWidth(Math.max(280, Math.floor(el.clientWidth)));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
