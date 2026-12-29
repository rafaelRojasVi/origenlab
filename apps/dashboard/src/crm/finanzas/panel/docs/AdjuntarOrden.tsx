/** «Adjuntar OC del cliente» / «Adjuntar pedido a proveedor» to a sale, with its number and a note, from the computer or from a case email (the picker the case page uses). «Deshacer» removes it again. */
import { useState } from "react";
import type { OcChoice } from "../../../caseDocuments";
import { OcPicker } from "../../../pages/CaseDocuments";
import { TextInput } from "../../../ui";
import { Campo, Hoja } from "../kit/Hoja";
import { usePanel } from "../shell/store";

export type TipoOrden = "purchase_order" | "supplier_order";
export const QUE_ORDEN: Record<TipoOrden, string> = { purchase_order: "OC del cliente", supplier_order: "pedido a proveedor" };

export function AdjuntarOrden({ casoId, cliente, tipo, onClose }: { casoId: string; cliente: string; tipo: TipoOrden; onClose: () => void }) {
  const { guardar, guardando } = usePanel();
  const [eleccion, setEleccion] = useState<OcChoice | null>(null);
  const [numero, setNumero] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const enviar = () => {
    if (!eleccion) return setError("Elige un archivo del computador o un PDF de un correo del caso.");
    setError(null);
    void guardar({ k: "oc_adjuntar_con", casoId, eleccion, tipo, numero, nota }, { alTerminar: onClose });
  };
  return (
    <Hoja titulo={`Adjuntar ${QUE_ORDEN[tipo]}`} subtitulo={cliente} onClose={onClose} onSubmit={enviar} guardando={guardando} error={error} boton="Adjuntar">
      <OcPicker opportunityId={casoId} onChange={setEleccion} number={numero} onNumber={setNumero} allowNone={false} idPrefix={`adj-${tipo}`} />
      <Campo label="Nota (opcional)" htmlFor="adj-nota" ayuda="Queda en el Registro con tu nombre."><TextInput id="adj-nota" value={nota} onChange={setNota} maxLength={300} /></Campo>
    </Hoja>
  );
}
