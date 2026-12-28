/** Small pieces shared by the blocks of a sale's detail: a labelled row with its source, and a button that opens the registrar. */
import type { ReactNode } from "react";
import { Button } from "../../../ui";
import { textoPlano } from "../kit/plano";
import type { RegistrarPreset } from "../snapshot/types";

/** `label` on the left with its `fuente` (plain Spanish) under it, the figure and its badges on the right. */
export function Fila({ label, fuente, children, total, tono }: { label: ReactNode; fuente?: ReactNode; children: ReactNode; total?: boolean; tono?: "t" | "s" }) {
  return (
    <div className={`flex items-start justify-between gap-3 py-2 text-[13px] ${total ? "border-t-2 border-ink font-bold" : "border-t border-line first:border-t-0"} ${tono ? "font-semibold" : ""}`}>
      <dt className="min-w-0">
        {label}
        {fuente ? <span className="block text-xs font-normal text-ink-faint">{typeof fuente === "string" ? textoPlano(fuente) : fuente}</span> : null}
      </dt>
      <dd className="flex flex-none flex-wrap items-center justify-end gap-x-1.5 gap-y-1 text-right tabular-nums">{children}</dd>
    </div>
  );
}

/** A quiet button that opens the registrar already pointed at this sale. */
/** `ayuda` says which invoice or sale the button is about (a screen reader hears it instead of the short label). */
export function AbrirRegistrar({ etiqueta, ayuda, preset, abrir }: { etiqueta: string; ayuda?: string; preset: RegistrarPreset; abrir: (p: RegistrarPreset) => void }) {
  return <Button variant="quiet" aria-label={ayuda} title={ayuda} onClick={() => abrir(preset)}>{etiqueta}</Button>;
}

export const Aviso = ({ children }: { children: ReactNode }) => <div className="mt-2 rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-xs text-ink">{children}</div>;
