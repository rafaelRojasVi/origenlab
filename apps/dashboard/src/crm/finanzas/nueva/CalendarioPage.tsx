/** «Calendario» · Finanzas desde cero: the month calendar and the forecast (reused as they are), inside the new header. */
import { useState } from "react";
import type { CrmSection } from "../../crmRoute";
import { FinanzasCalendarioPage } from "../FinanzasCalendarioPage";
import { PendientesHoy } from "./PendientesHoy";
import { NuevaHeader, FIN_ROOT } from "./NuevaHeader";
import { RegistroPanel } from "./RegistroPanel";

export function CalendarioPage({ navigate }: { navigate: (section: CrmSection, id?: string | null) => void }) {
  const [all, setAll] = useState(false);
  return (
    <div className={FIN_ROOT}>
      <NuevaHeader active="calendario" navigate={navigate} onRegistro={() => setAll(true)} />
      {all ? <RegistroPanel onClose={() => setAll(false)} /> : null}
      <h2 className="mt-4 mb-3 text-[22px] font-bold tracking-tight text-ink">Calendario</h2>
      <FinanzasCalendarioPage navigate={navigate} />
      <PendientesHoy navigate={navigate} />
    </div>
  );
}
