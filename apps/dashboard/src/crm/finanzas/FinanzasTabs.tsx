/** The head of every Finanzas page: the title and its four tabs, Hoy · Ventas · Impuestos · Movimientos. */
import type { KeyboardEvent } from "react";
import { crmHash, type CrmSection } from "../crmRoute";

type Navigate = (section: CrmSection, id?: string | null) => void;
export type FinanzasTab = "fin-hoy" | "fin-ventas" | "fin-impuestos" | "fin-movimientos";

const TABS: Array<{ id: FinanzasTab; label: string }> = [
  { id: "fin-hoy", label: "Hoy" },
  { id: "fin-ventas", label: "Ventas" },
  { id: "fin-impuestos", label: "Impuestos" },
  { id: "fin-movimientos", label: "Movimientos" },
];

export function FinanzasTabs({ active, navigate, count }: { active: FinanzasTab; navigate: Navigate; count?: number }) {
  // Arrow keys move between tabs, as in the mockup; the links stay real links.
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    // From the focused link, not the open page: Tab may have moved focus to another tab.
    const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("a")];
    const from = links.indexOf((e.target as HTMLElement).closest("a") as HTMLAnchorElement);
    if (from < 0) return;
    const to = (from + (e.key === "ArrowRight" ? 1 : links.length - 1)) % links.length;
    links[to].focus();
    navigate(TABS[to].id);
  };
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-line max-lg:hidden" aria-label="Pestañas de Finanzas" onKeyDown={onKey}>
      {TABS.map((t) => (
        <a
          key={t.id}
          href={crmHash(t.id)}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            navigate(t.id);
          }}
          aria-current={active === t.id ? "page" : undefined}
          className={[
            "-mb-px inline-flex min-h-11 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 text-[14px] font-semibold transition-colors",
            "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600",
            active === t.id ? "border-accent text-accent-strong" : "border-transparent text-ink-muted hover:text-ink",
          ].join(" ")}
        >
          {t.label}
          {t.id === "fin-hoy" && count ? (
            <span className="min-w-5 rounded-full border border-line-strong bg-canvas-sunken px-1.5 text-center text-[11px] font-medium leading-[18px] text-ink">
              {count}
              <span className="sr-only"> tareas</span>
            </span>
          ) : null}
        </a>
      ))}
    </nav>
  );
}

/** `refreshing`: a read is running behind the data on screen; its note has a fixed place, so nothing moves when it shows. */
export function FinanzasHeader({ active, navigate, count, refreshing = false }: { active: FinanzasTab; navigate: Navigate; count?: number; refreshing?: boolean }) {
  return (
    <header className="flex flex-col gap-3">
      <div>
        <div className="flex items-baseline gap-3">
          <h1 className="text-[22px] font-bold leading-tight tracking-tight text-ink">Finanzas</h1>
          <span role="status" className="min-w-[5.5rem] text-[11.5px] text-ink-muted">{refreshing ? "Actualizando…" : ""}</span>
        </div>
        <p className="mt-1 text-[13px] text-ink-muted">Qué hacer hoy, de dónde viene cada número y dónde está cada venta.</p>
      </div>
      <FinanzasTabs active={active} navigate={navigate} count={count} />
    </header>
  );
}
