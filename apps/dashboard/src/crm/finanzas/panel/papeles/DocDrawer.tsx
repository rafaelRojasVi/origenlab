/**
 * The drawer of one document (an invoice, a purchase, a sale still to invoice): its fields, where the amounts come from, and its
 * files (open, attach, remove, in the shared viewer).
 */
import type { ReactNode } from "react";
import { Drawer } from "../../../ui";
import type { DocKind } from "../../nueva/docsApi";
import { Archivos } from "../docs/Archivos";
import { Fuente } from "../kit/Fuente";
import type { Doc, Sujeto } from "../snapshot/types";

export function DocDrawer({ titulo, subtitulo, campos, fuente, archivos, extra, onClose }: {
  titulo: string;
  subtitulo?: string;
  campos: Array<[string, ReactNode]>;
  fuente: string;
  /** The row's files and the row they hang on; omitted for a sale still to invoice (it has none). */
  archivos?: { sujeto: Sujeto | null; docs: Doc[]; tipo: DocKind };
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
      {archivos ? (
        <section aria-label="Archivos del papel" className="space-y-2 rounded-lg border border-line bg-canvas-sunken p-3 text-[13px]">
          <h3 className="text-xs font-semibold text-ink-muted">Archivos de este papel</h3>
          <Archivos titulo={titulo} sujeto={archivos.sujeto} docs={archivos.docs} tipo={archivos.tipo} />
        </section>
      ) : null}
    </Drawer>
  );
}
