/** A tab of the new Finanzas whose screen is not built yet: says so, and points to where its data lives today. */
import type { CrmSection } from "../../crmRoute";
import { crmHash } from "../../crmRoute";
import { EmptyState } from "../../ui";
import { NuevaHeader, type NuevaTab } from "./NuevaHeader";

export function Proximamente({ tab, navigate, what, oldSection }: { tab: NuevaTab; navigate: (s: CrmSection) => void; what: string; oldSection: CrmSection }) {
  return (
    <div className="pb-10">
      <NuevaHeader active={tab} navigate={navigate} />
      <div className="mt-6">
        <EmptyState title={`${what}: todavía no está en la nueva Finanzas`}>
          <p>Mientras tanto, sus datos siguen en la <a className="font-medium text-accent underline underline-offset-2" href={crmHash(oldSection)} onClick={(e) => { e.preventDefault(); navigate(oldSection); }}>vista anterior</a>.</p>
        </EmptyState>
      </div>
    </div>
  );
}
