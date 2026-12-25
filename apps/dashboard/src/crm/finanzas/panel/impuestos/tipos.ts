/** Fields the data carries on the tax blocks that the snapshot type does not name (all optional). */
import type { Impuestos } from "../snapshot/types";

export type F29 = NonNullable<Impuestos["proximo_f29"]> & { debito_nota?: string; panel_actual?: number; panel_nota?: string };
export type Giro = Impuestos["giros"][number] & { total_fuente?: string };
export type PeriodoF29 = Impuestos["periodos_f29"][number];
export type Convenio = Impuestos["convenios"][number];
