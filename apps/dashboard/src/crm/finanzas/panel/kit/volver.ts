/** Where a sale's drawer was opened from, so closing it goes back there (Resumen stays Resumen). Remembers the last route that was not a sale's own address. */
const DETALLE = /^#\/[^/]+\/ventas\/[^/]+$/;
let previa: string | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("hashchange", (e) => {
    const antes = e.oldURL.includes("#") ? e.oldURL.slice(e.oldURL.indexOf("#")) : "";
    if (antes && !DETALLE.test(antes)) previa = antes;
  });
}

/** The route to go back to when a sale closes: the one it was opened from, or `lista` (opened by a link or a reload). */
export const rutaAlCerrarVenta = (lista: string): string => (previa && previa !== window.location.hash ? previa : lista);
