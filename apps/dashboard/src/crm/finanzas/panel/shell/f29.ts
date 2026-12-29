/** Whether a month's F29 is already filed, as the panel's read says (a row of `impuestos.periodos_f29` with the form's figures or its payment). Used wherever a step must happen BEFORE filing («Pasar a No incluir»). */
import type { PanelSnapshot } from "../snapshot/types";
import { AVISO_NO_INCLUIR } from "./palabras";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const mesDe = (periodo: string): string => `${MESES[Number(periodo.slice(5, 7)) - 1] ?? periodo} ${periodo.slice(0, 4)}`;

export function estadoF29(S: PanelSnapshot, periodo: string): { presentado: boolean; texto: string } {
  const p = S.impuestos.periodos_f29.find((x) => x.periodo === periodo);
  const presentado = !!p && (p.debito !== null || p.pagado_el !== null);
  return { presentado, texto: presentado ? `El F29 de ${mesDe(periodo)} ya figura presentado en Impuestos: marcar «No incluir» ahora no está verificado.` : `El F29 de ${mesDe(periodo)} no figura presentado en Impuestos: todavía se está a tiempo. ${AVISO_NO_INCLUIR}` };
}
