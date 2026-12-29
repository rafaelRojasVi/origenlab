/** The IVA chart's data: the F29 months of the snapshot plus the open month (estimated) unless its F29 is already typed. `null` = no figure for that month. */
import type { Clp, PanelSnapshot } from "../snapshot/types";

export interface PuntoIva { periodo: string; debito: Clp | null; credito: Clp | null; estimado: boolean }

export function serieIva(S: PanelSnapshot): PuntoIva[] {
  const out: PuntoIva[] = S.impuestos.periodos_f29.map((p) => ({ periodo: p.periodo, debito: p.debito, credito: p.credito, estimado: false }));
  const f = S.impuestos.proximo_f29;
  if (f && !out.some((x) => x.periodo === f.periodo)) out.push({ periodo: f.periodo, debito: f.debito + (f.guia_sin_factura_debito ?? 0), credito: f.credito, estimado: true });
  return out;
}
