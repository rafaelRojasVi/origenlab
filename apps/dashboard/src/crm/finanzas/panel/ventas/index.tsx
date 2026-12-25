/** STUB — the «Ventas» tab of «Finanzas (nuevo)». Owned by its builder: replace the placeholder, keep the export and the `FinShell` frame. */
import { Monto } from "../kit/Monto";
import { FinShell } from "../shell/FinShell";

export function VentasTab({ id }: { id?: string | null }) {
  return (
    <FinShell active="ventas">
      {({ S }) => (
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Ventas: en construcción</h2>
          <p className="mt-2 text-[13px] text-ink-muted">
            Primera venta, cobrado: <Monto clp={S.ventas[0]?.cobrado_total_con_iva ?? null} base="con_iva" />
          </p>
          {id ? <p className="mt-1 text-xs text-ink-faint">Venta abierta por la dirección: {id}</p> : null}
        </div>
      )}
    </FinShell>
  );
}
