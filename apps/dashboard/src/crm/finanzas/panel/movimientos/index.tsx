/** STUB — the «Movimientos» tab of «Finanzas (nuevo)». Owned by its builder: replace the placeholder, keep the export and the `FinShell` frame. */
import { Monto } from "../kit/Monto";
import { FinShell } from "../shell/FinShell";

export function MovimientosTab() {
  return (
    <FinShell active="movimientos">
      {({ S }) => (
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Movimientos: en construcción</h2>
          <p className="mt-2 text-[13px] text-ink-muted">
            Saldo de caja en la base: <Monto clp={S.movimientos.resumen.saldo_caja_en_la_base} base="con_iva" />
          </p>
        </div>
      )}
    </FinShell>
  );
}
