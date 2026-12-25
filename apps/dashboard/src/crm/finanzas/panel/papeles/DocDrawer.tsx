/**
 * The drawer of one document (an invoice, a purchase, a sale still to invoice): its fields, where the amounts
 * come from, and the file slot. The dashboard's own `DocViewer` shows signed files from the API; the panel holds
 * file NAMES only for now, so the slot is a placeholder with «Adjuntar».
 */
import type { ReactNode } from "react";
import { Drawer } from "../../../ui";
import { Fuente } from "../kit/Fuente";
import { Adjuntar } from "./Piezas";

export function DocDrawer({ titulo, subtitulo, campos, fuente, archivo, onAdjuntar, extra, onClose }: {
  titulo: string;
  subtitulo?: string;
  campos: Array<[string, ReactNode]>;
  fuente: string;
  archivo?: string;
  onAdjuntar?: (nombre: string) => void;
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
      {onAdjuntar ? (
        <section aria-label="Archivo del papel" className="grid place-items-center gap-2 rounded-lg border border-dashed border-line-strong bg-canvas-sunken p-5 text-center text-[13px] text-ink-muted">
          {archivo ? <p><span className="font-semibold text-ink">{archivo}</span><br />Archivo anotado; todavía no se guarda el archivo, solo su nombre.</p>
            : <p><span className="font-semibold text-ink">Todavía no hay archivo de este papel</span><br />Adjúntalo para dejarlo anotado.</p>}
          <Adjuntar etiqueta={archivo ? "Cambiar el archivo" : "Adjuntar el archivo"} variant="secondary" onFile={onAdjuntar} />
        </section>
      ) : null}
    </Drawer>
  );
}
