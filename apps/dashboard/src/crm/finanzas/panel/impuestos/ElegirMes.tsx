/** «+ Anotar el F29 de un mes»: first ask WHICH month (any from the first F29 to the current one), then the form of that month. */
import { useState } from "react";
import { FormField, SelectInput } from "../../../ui";
import { FormSheet } from "../../nueva/FormSheet";
import { mesDe } from "../shell/f29";
import type { FilaMes } from "./mesesView";

export function ElegirMes({ meses, inicial, onClose, onElegir }: { meses: FilaMes[]; inicial: string; onClose: () => void; onElegir: (m: FilaMes) => void }) {
  const [mes, setMes] = useState(inicial);
  const fila = meses.find((m) => m.periodo === mes);
  return (
    <FormSheet title="¿De qué mes es el F29?" onClose={onClose} onSubmit={() => fila && onElegir(fila)} submitLabel="Seguir" canSubmit={!!fila}>
      <FormField label="Mes" htmlFor="f29-mes" hint={fila && !fila.falta ? `Ya hay un F29 anotado de ${mesDe(mes)}: lo que guardes lo reemplaza.` : `Todavía no hay un F29 anotado de ${mesDe(mes)}.`}>
        <SelectInput id="f29-mes" value={mes} onChange={setMes} options={meses.map((m) => ({ value: m.periodo, label: `${mesDe(m.periodo)} · ${m.falta ? "falta anotar" : "ya anotado"}` }))} />
      </FormField>
    </FormSheet>
  );
}
