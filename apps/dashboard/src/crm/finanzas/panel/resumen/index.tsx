/**
 * The «Resumen» tab of «Finanzas (nuevo)»: «De quién es la plata» (two partner cards), «Ojo esta semana»,
 * «Por registrar» (proposals derived from the snapshot) and «Ventas abiertas» (one line per sale).
 * Every figure comes from the snapshot; a confirmation changes it through `apply`, so «Deshacer» works.
 */
import { fmtDate } from "../../../ui";
import { FinShell } from "../shell/FinShell";
import { Ojo } from "./Ojo";
import { PorRegistrar } from "./PorRegistrar";
import { Reparto } from "./Reparto";
import { Socios } from "./Socios";
import { VentasAbiertas } from "./VentasAbiertas";

export function ResumenPage() {
  return (
    <FinShell active="resumen">
      {({ S }) => (
        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-[22px] font-bold tracking-tight text-ink">Resumen</h2>
            <p className="text-xs text-ink-muted">Cuentas de los socios desde el {fmtDate(S.socios.desde)}; cada cifra dice si es neto o con IVA y de dónde sale.</p>
          </div>
          <Socios S={S} />
          <Ojo />
          <PorRegistrar />
          <VentasAbiertas />
          <Reparto />
        </div>
      )}
    </FinShell>
  );
}
