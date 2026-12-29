/** The client's purchase order(s) of ONE sale (case documents): open in the shared viewer, attach, remove with the reason. They live on the case, so they have their own commands. */
import { useState } from "react";
import { fetchCaseDocumentUrl, useMayAttachCaseDocuments } from "../../../caseDocuments";
import { ConfirmDialog, toast } from "../../../ui";
import { docProblem } from "../../nueva/docsApi";
import { DocCell } from "../../nueva/DocCell";
import { DocViewer } from "../../nueva/DocViewer";
import type { FinDocument } from "../../nueva/plataApi";
import { usePanel } from "../shell/store";
import type { OrdenCompra } from "../snapshot/types";

const ctype = (f: string) => (/\.png$/i.test(f) ? "image/png" : /\.jpe?g$/i.test(f) ? "image/jpeg" : "application/pdf");
export const ocComoDoc = (o: OrdenCompra): FinDocument => ({ id: o.id, kind: "orden de compra", filename: o.archivo, content_type: o.content_type ?? ctype(o.archivo), byte_size: 0, attached_at: o.fecha, attached_by: "" });

export function OcArchivos({ casoId, cliente, ocs }: { casoId: string; cliente: string; ocs: OrdenCompra[] }) {
  const { guardar, guardando } = usePanel();
  const puede = useMayAttachCaseDocuments();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [quitando, setQuitando] = useState<FinDocument | null>(null);
  const docs = ocs.map(ocComoDoc);
  const subir = (f: File) => { const mal = docProblem(f); if (mal) toast(mal, "warn"); else void guardar({ k: "oc_adjuntar", casoId, archivo: f }); };
  return (
    <>
      <DocCell docs={docs} onOpen={(d) => setAbierto(d.id)} onAttach={puede ? subir : undefined} disabled={guardando} contexto={`la OC de ${cliente}`} />
      {abierto && docs.length ? <DocViewer title={`OC de ${cliente}`} docs={docs} docId={abierto} busy={guardando} onSelect={setAbierto} onClose={() => setAbierto(null)} getUrl={(id) => fetchCaseDocumentUrl(casoId, id)}
        onAttach={puede ? subir : undefined} onRemove={puede ? (d) => setQuitando(d) : undefined} /> : null}
      {quitando ? <ConfirmDialog title="Quitar la orden de la venta" lines={[quitando.filename, "Queda anotado quién la quitó y por qué. No hay «Deshacer»: para devolverla hay que adjuntar el archivo otra vez."]} requireReason reasonMax={500} confirmLabel="Quitar"
        onCancel={() => setQuitando(null)} onConfirm={(motivo) => { const d = quitando; setQuitando(null); void guardar({ k: "oc_quitar", docId: d.id, nombre: d.filename, motivo }); }} /> : null}
    </>
  );
}
