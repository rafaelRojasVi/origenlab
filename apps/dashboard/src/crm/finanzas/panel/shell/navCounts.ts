/** What the navigation badges of «Finanzas (nuevo)» count, read from the panel's own store (nothing before the snapshot loads). */
import { useMemo } from "react";
import type { TabCounts } from "../../../nav";
import { diffDays } from "../calendario/calendarioModel";
import { proximoImpuesto } from "../impuestos/proximo";
import { contar } from "../papeles/papelesView";
import { propuestas } from "../resumen/resumenView";
import type { PanelSnapshot } from "../snapshot/types";
import { usePanelStore } from "./store";

export const DIAS_IMPUESTO = 14;

export function contarPestanas(S: PanelSnapshot | null, ocultas: ReadonlySet<string>): TabCounts {
  if (!S) return {};
  return {
    "fn-resumen": propuestas(S, ocultas).length,
    "fn-papeles": contar(S).faltan,
    "fn-impuestos": proximoImpuesto(S).filter((x) => diffDays(S.calendario.hoy, x.fecha) <= DIAS_IMPUESTO).length,
  };
}

export function useNavCounts(): TabCounts {
  const { S, ocultas } = usePanelStore();
  return useMemo(() => contarPestanas(S, ocultas), [S, ocultas]);
}
