/** «Meta del mes y cobro» (under Ventas): the month's goal chart and the collection indicators. Moved from the old Hoy and Movimientos. */
import { ResourceGate, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceHoy, fetchFinanceResumen } from "../financeApi";
import { IndicadoresSection } from "../FinanzasIndicadores";
import { GoalPanel } from "../HoyMoney";

export function MetaYCobro() {
  const [hoy, reloadHoy] = useResource(fetchFinanceHoy);
  const [res, reloadRes] = useResource(fetchFinanceResumen);
  return (
    <details className="mt-4 rounded-lg border border-line bg-canvas-raised">
      <summary className="cursor-pointer px-4 py-3 text-[14px] font-semibold text-ink">Meta del mes y cobro</summary>
      <div className="grid gap-4 border-t border-line p-4">
        <ResourceGate state={hoy} reload={reloadHoy} skeleton={<Skeleton rows={3} />} errorTitle="No se pudo cargar la meta">{(d) => <GoalPanel money={d.money} />}</ResourceGate>
        <ResourceGate state={res} reload={reloadRes} skeleton={<Skeleton rows={2} />} errorTitle="No se pudieron cargar los indicadores del mes">{(d) => <IndicadoresSection data={d.indicadores} />}</ResourceGate>
      </div>
    </details>
  );
}
