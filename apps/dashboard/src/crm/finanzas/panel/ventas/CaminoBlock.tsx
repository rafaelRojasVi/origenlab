/**
 * «Camino de la venta» (the seven steps with their dates) and «IVA de esta venta»: the two things the previous Finanzas showed on a sale and the
 * snapshot does not carry. They are read from the previous endpoints (`finance/ocs`, `finance/venta`), once, when the sale opens; nothing here
 * adds or subtracts money (the IVA sentence is the API's own figures). A failed read says so in one line and hides nothing else.
 */
import { Panel } from "../../../ui";
import { useResource } from "../../../useResource";
import { fetchFinanceOcs, fetchFinanceVenta } from "../../financeApi";
import { ivaLine } from "../../ventaFicha";
import { PipelineVertical } from "../../VentaPipeline";
import { moneyText } from "../kit/Monto";

export function CaminoBlock({ casoId }: { casoId: string }) {
  const [ocs] = useResource(fetchFinanceOcs);
  const [ficha] = useResource(() => fetchFinanceVenta(casoId), [casoId]);
  const caso = ocs.kind === "ready" ? ocs.data.items.find((x) => x.opportunity_id === casoId) : undefined;
  const cargando = ocs.kind === "loading" || ficha.kind === "loading";
  return (
    <Panel title="Camino de la venta e IVA de esta venta" bodyClassName="px-3 pb-3">
      {caso ? <div className="pt-3"><PipelineVertical steps={caso.steps} /></div> : <p className="pt-2 text-xs text-ink-muted" role="status">{cargando ? "Leyendo el camino de la venta…" : "No se pudo leer el camino de la venta: se lee del sistema anterior."}</p>}
      {ficha.kind === "ready" ? <p className="mt-3 border-t border-line pt-2 text-[13px]" data-testid="venta-iva">{ivaLine(ficha.data, moneyText)}</p> : null}
      <p className="mt-1 text-xs text-ink-faint">El IVA no es ganancia: va al SII.</p>
    </Panel>
  );
}
