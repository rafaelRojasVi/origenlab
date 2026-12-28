/**
 * The files of ONE row, in every tab: a chip per file that opens in the shared `DocViewer` (←/→ through the row's files,
 * download), «+ Adjuntar» and «Quitar» (with the reason). Both go through `guardar`, so they show in the snapshot and
 * can be undone. The viewer asks the API for the file by (row, document id): the browser never builds a storage path.
 */
import { useState } from "react";
import { ConfirmDialog, toast } from "../../../ui";
import { docProblem, documentUrl, type DocKind } from "../../nueva/docsApi";
import { DocCell } from "../../nueva/DocCell";
import { DocViewer } from "../../nueva/DocViewer";
import type { FinDocument } from "../../nueva/plataApi";
import { usePanel } from "../shell/store";
import type { Doc, Sujeto } from "../snapshot/types";

/** A snapshot file as the viewer wants it (the API sends only what it needs to list it). */
export const comoFinDocument = (d: Doc): FinDocument => ({ id: d.id, kind: d.kind ?? "otro", filename: d.filename ?? "archivo", content_type: d.content_type ?? "application/pdf", byte_size: 0, attached_at: "", attached_by: "" });

export function Archivos({ titulo, sujeto, docs, tipo = "comprobante", soloVer }: {
  /** What the viewer calls the row («Factura N.º 12», «Entrega del 10 dic»). */
  titulo: string;
  /** The row the files hang on; null when it has no id yet (files can be read, not added). */
  sujeto: Sujeto | null;
  docs: Doc[];
  /** What kind of paper an attached file is (the viewer shows it). */
  tipo?: DocKind;
  /** The row's files are listed but cannot be changed here (a removed row). */
  soloVer?: boolean;
}) {
  const { guardar, guardando } = usePanel();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [quitando, setQuitando] = useState<FinDocument | null>(null);
  const lista = docs.map(comoFinDocument);
  const puede = !!sujeto && !soloVer;
  const adjuntar = (f: File) => {
    const mal = docProblem(f);
    if (mal) { toast(mal, "warn"); return; }
    if (sujeto) void guardar({ k: "adjuntar", sujeto: sujeto.tipo, id: sujeto.id, archivo: f, tipo });
  };
  return (
    <>
      <DocCell docs={lista} onOpen={(d) => setAbierto(d.id)} onAttach={puede ? adjuntar : undefined} disabled={guardando} />
      {abierto && lista.length ? (
        <DocViewer title={titulo} docs={lista} docId={abierto} busy={guardando} onSelect={setAbierto} onClose={() => setAbierto(null)}
          getUrl={(id) => documentUrl(id, sujeto ? { kind: sujeto.tipo, id: sujeto.id } : undefined).then((r) => r.url)}
          onAttach={puede ? adjuntar : undefined} onRemove={puede ? (d) => setQuitando(d) : undefined} />
      ) : null}
      {quitando ? (
        <ConfirmDialog title="Quitar archivo" lines={[quitando.filename, "Queda en el Registro con quién lo quitó y por qué. Se puede devolver con «Deshacer»."]} requireReason reasonMax={500} confirmLabel="Quitar"
          onCancel={() => setQuitando(null)}
          onConfirm={(motivo) => { const d = quitando; setQuitando(null); void guardar({ k: "quitar_archivo", docId: d.id, nombre: d.filename, motivo }); }} />
      ) : null}
    </>
  );
}
