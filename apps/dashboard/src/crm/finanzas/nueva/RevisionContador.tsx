/** «Revisión del contador» (under Impuestos): the fixed controls after each SII read. Moved from the old Hoy. */
import type { CrmSection } from "../../crmRoute";
import { ResourceGate, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceHoy } from "../financeApi";
import { ContadorPanel } from "../HoyContador";

export function RevisionContador({ navigate }: { navigate: (s: CrmSection, id?: string | null) => void }) {
  const [state, reload] = useResource(fetchFinanceHoy);
  return <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={3} />} errorTitle="No se pudo cargar la revisión del contador">{(d) => <ContadorPanel data={d.contador} today={d.today} navigate={navigate} />}</ResourceGate>;
}
