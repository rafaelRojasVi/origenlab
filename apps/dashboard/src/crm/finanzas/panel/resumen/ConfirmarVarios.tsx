/** «Confirmar N entregas…»: the ONE label and the ONE question (Resumen and Movimientos share them): what each row is, how much, with or without receipt, and who confirms; asked once. */
import { ConfirmDialog } from "../../../ui";
import { moneyText } from "../kit/Monto";
import type { MovimientoSocio } from "../snapshot/types";
import { dia, quienConfirma, textoTraspaso } from "./resumenView";

const PLURAL: Record<string, string> = { entrega: "entregas", devolucion: "devoluciones", adelanto: "adelantos" };
const UNO: Record<string, string> = { entrega: "entrega", devolucion: "devolución", adelanto: "adelanto" };

/** «3 entregas», «1 devolución y 2 adelantos»: only the kinds that are there, in the order of the word list. */
export function cuantos(filas: Pick<MovimientoSocio, "tipo">[]): string {
  const partes = ["entrega", "devolucion", "adelanto"].map((t) => [t, filas.filter((f) => f.tipo === t).length] as const).filter(([, n]) => n > 0)
    .map(([t, n]) => `${n} ${n === 1 ? UNO[t] : PLURAL[t]}`);
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0] ?? "0 movimientos";
}
/** The button's text: «Confirmar 5 entregas y 2 devoluciones». */
export const etiquetaConfirmar = (filas: Pick<MovimientoSocio, "tipo">[]): string => `Confirmar ${cuantos(filas)}`;

export function ConfirmarVarios({ filas, onConfirm, onCancel }: { filas: MovimientoSocio[]; onConfirm: () => void; onCancel: () => void }) {
  const total = filas.reduce((a, x) => a + x.monto, 0);
  return (
    <ConfirmDialog title={etiquetaConfirmar(filas)} confirmLabel={etiquetaConfirmar(filas)} onCancel={onCancel} onConfirm={onConfirm}
      lines={["Confirmas que la plata llegó (o salió) como dice cada fila. No se puede deshacer desde aquí: para corregir un monto se edita la fila y vuelve a quedar por confirmar.",
        ...filas.map((x) => `${dia(x.fecha)} · ${textoTraspaso(x)} de ${moneyText(x.monto)} (pesos, sin IVA) · ${x.comprobante ? "con comprobante" : "SIN comprobante"} · la confirma ${quienConfirma(x)}${x.notas ? ` · ${x.notas.slice(0, 60)}${x.notas.length > 60 ? "…" : ""}` : ""}`),
        `Total: ${moneyText(total)}; ${filas.filter((x) => !x.comprobante).length} sin comprobante.`]} />
  );
}
