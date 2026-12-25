/** STUB — the «Papeles» tab of «Finanzas (nuevo)». Owned by its builder: replace the placeholder, keep the export and the `FinShell` frame. */
import { Monto } from "../kit/Monto";
import { FinShell } from "../shell/FinShell";

export function PapelesTab() {
  return (
    <FinShell active="papeles">
      {({ S }) => (
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Papeles: en construcción</h2>
          <p className="mt-2 text-[13px] text-ink-muted">
            Primera factura de venta, total: <Monto clp={S.facturas.ventas[0]?.total_con_iva ?? null} base="con_iva" />
          </p>
        </div>
      )}
    </FinShell>
  );
}
