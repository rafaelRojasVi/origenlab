/** «Separar» an entrega from its Movimientos row: the current split sheet (search a purchase, type each amount, «queda por separar» follows every keystroke). Saving replaces the split; «Deshacer» puts the old one back. */
import { useResource } from "../../../useResource";
import { fetchSepararCandidatos, type Transfer } from "../../nueva/plataApi";
import { SepararSheet } from "../../nueva/SepararSheet";
import { toLine } from "../../nueva/separar";
import { usePanel } from "../shell/store";
import type { MovimientoSocio } from "../snapshot/types";

/** The few fields the sheet reads of a transfer, from the snapshot's row. */
export const comoTransfer = (t: MovimientoSocio): Transfer =>
  ({ amount_clp: t.monto, allocations: (t.asignaciones ?? []).map((a) => ({ id: a.id, amount_clp: a.monto, note: a.nota, target: { kind: a.destino.tipo, id: a.destino.id, label: a.destino.etiqueta.replace(/^Retiro de Tatiana/, "Adelanto de Tatiana") } })) }) as unknown as Transfer;

export function SepararHoja({ fila, onClose }: { fila: MovimientoSocio; onClose: () => void }) {
  const { guardar, guardando } = usePanel();
  const [cands] = useResource(fetchSepararCandidatos);
  return (
    <SepararSheet transfer={comoTransfer(fila)} rows={cands.kind === "ready" ? cands.data.rows : []} rowsState={cands.kind === "ready" ? "ready" : cands.kind === "loading" ? "loading" : "error"}
      busy={guardando} error={null} retiro="Adelanto de Tatiana" onClose={onClose} onSave={(lines) => void guardar({ k: "separar", id: fila.id, lineas: lines.map(toLine) }, { alTerminar: onClose })} />
  );
}
