/**
 * The drawer of one document (an invoice, a purchase, a sale still to invoice): its fields, where the amounts
 * come from, and the file slot. The dashboard's own `DocViewer` shows signed files from the API; the rows of the
 * snapshot do not carry document ids yet, so the slot says so and «Adjuntar» is disabled.
 */
import type { ReactNode } from "react";
import { Drawer } from "../../../ui";
import { Fuente } from "../kit/Fuente";
import { Adjuntar, SIN_ADJUNTAR } from "./Piezas";

export function DocDrawer({ titulo, subtitulo, campos, fuente, archivo, conArchivo, extra, onClose }: {
  titulo: string;
  subtitulo?: string;
  campos: Array<[string, ReactNode]>;
  fuente: string;
  archivo?: string;
  /** Show the file slot (its button stays disabled until the rows carry document ids). */
  conArchivo?: boolean;
  extra?: ReactNode;
  onClose: () => void;
}) {
  return (
    <Drawer open onClose={onClose} title={titulo} subtitle={subtitulo}>
      <dl className="divide-y divide-line text-[13px]">
        {campos.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-ink-muted">{k}</dt>
            <dd className="min-w-0 text-right tabular-nums text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      {extra}
      <Fuente>{fuente}</Fuente>
      {conArchivo ? (
        <section aria-label="Archivo del papel" className="grid place-items-center gap-2 rounded-lg border border-dashed border-line-strong bg-canvas-sunken p-5 text-center text-[13px] text-ink-muted">
          {archivo ? <p><span className="font-semibold text-ink">{archivo}</span></p>
            : <p><span className="font-semibold text-ink">Este papel todavía no se abre aquí</span><br />{SIN_ADJUNTAR}</p>}
          <Adjuntar etiqueta={archivo ? "Cambiar el archivo" : "Adjuntar el archivo"} variant="secondary" />
        </section>
      ) : null}
    </Drawer>
  );
}
