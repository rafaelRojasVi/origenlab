/** STUB — the «Resumen» tab of «Finanzas (nuevo)». Owned by its builder: replace the placeholder, keep the export and the `FinShell` frame. */
import { Monto } from "../kit/Monto";
import { FinShell } from "../shell/FinShell";

export function ResumenPage() {
  return (
    <FinShell active="resumen">
      {({ S }) => (
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Resumen: en construcción</h2>
          <p className="mt-2 text-[13px] text-ink-muted">
            Tatiana, lo que queda hoy: <Monto clp={S.socios.tatiana.queda_hoy.clp} base="neto" />
          </p>
        </div>
      )}
    </FinShell>
  );
}
