/**
 * Usage: `<Fuente>Facturas del SII al 25 dic</Fuente>` under any amount. Plain Spanish a partner can
 * read (no file or table names: a path, a bank id or «(copia local)» in a string is dropped). Folded: shows «Fuente», the text opens on click.
 */
import type { ReactNode } from "react";
import { Plegable } from "./Plegable";
import { textoPlano } from "./plano";

export function Fuente({ children }: { children: ReactNode }) {
  return (
    <Plegable titulo="Fuente" className="text-xs">
      <p className="text-ink-faint">Fuente: {typeof children === "string" ? textoPlano(children) : children}</p>
    </Plegable>
  );
}
