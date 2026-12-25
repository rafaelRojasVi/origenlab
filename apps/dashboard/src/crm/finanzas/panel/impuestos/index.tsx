/** STUB — the «Impuestos» tab of «Finanzas (nuevo)». Owned by its builder: replace the placeholder, keep the export and the `FinShell` frame. */
import { Monto } from "../kit/Monto";
import { FinShell } from "../shell/FinShell";

export function ImpuestosTab() {
  return (
    <FinShell active="impuestos">
      {({ S }) => (
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Impuestos: en construcción</h2>
          <p className="mt-2 text-[13px] text-ink-muted">
            Próximo F29, a pagar: <Monto clp={S.impuestos.proximo_f29?.a_pagar ?? null} base="con_iva" />
          </p>
        </div>
      )}
    </FinShell>
  );
}
