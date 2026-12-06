/** The tabs every Finanzas page shows at the top: Resumen · Cobrar · Pagar · Calendario · Contabilidad · OCs. */
import { crmHash, type CrmSection } from "../crmRoute";

type Navigate = (section: CrmSection, id?: string | null) => void;
type FinanzasTab = "fin-resumen" | "fin-cobrar" | "fin-pagar" | "fin-calendario" | "fin-contabilidad" | "fin-ocs";

const TABS: Array<{ id: FinanzasTab; label: string }> = [
  { id: "fin-resumen", label: "Resumen" },
  { id: "fin-cobrar", label: "Cobrar" },
  { id: "fin-pagar", label: "Pagar" },
  { id: "fin-calendario", label: "Calendario" },
  { id: "fin-contabilidad", label: "Contabilidad" },
  { id: "fin-ocs", label: "OCs" },
];

export function FinanzasTabs({ active, navigate }: { active: FinanzasTab; navigate: Navigate }) {
  return (
    <nav className="inline-flex gap-0.5 rounded-lg bg-sunken p-0.5" aria-label="Pestañas de Finanzas">
      {TABS.map((t) => (
        <a
          key={t.id}
          href={crmHash(t.id)}
          onClick={(e) => { e.preventDefault(); navigate(t.id); }}
          aria-current={active === t.id ? "page" : undefined}
          className={[
            "inline-flex h-8 items-center rounded-md px-3.5 text-[13px] font-semibold transition-colors",
            active === t.id
              ? "bg-raised text-ink shadow-sm"
              : "text-ink-muted hover:text-ink",
          ].join(" ")}
        >
          {t.label}
        </a>
      ))}
    </nav>
  );
}
