/**
 * Usage: `<Fuente>Facturas del SII al 25 dic</Fuente>` under any amount. Plain Spanish a partner can
 * read (no file or table names). Folded: shows «Fuente», the text opens on click.
 */
import type { ReactNode } from "react";
import { Plegable } from "./Plegable";

export function Fuente({ children }: { children: ReactNode }) {
  return (
    <Plegable titulo="Fuente" className="text-[11px]">
      <p className="text-ink-faint">Fuente: {children}</p>
    </Plegable>
  );
}
