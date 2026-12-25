/**
 * Usage: `<SplitBar partes={{ tatiana: 100, sebastian: 100, capital: 600, impuestos: 190 }} />`
 * (amounts, any one base). Segment widths are proportional to the amounts; zero segments are left out.
 * It is an image with a text alternative listing every part, plus a legend with the names (never colour
 * alone). Taxes are hatched. Colours: tokens `person-t`, `person-s`, `person-c`, `person-v`.
 */
import { moneyText } from "./Monto";

export type SplitPart = "tatiana" | "sebastian" | "capital" | "impuestos";
const PARTS: Array<{ id: SplitPart; label: string; fill: string }> = [
  { id: "tatiana", label: "Tatiana", fill: "var(--color-person-t)" },
  { id: "sebastian", label: "Sebastián", fill: "var(--color-person-s)" },
  { id: "capital", label: "Capital", fill: "var(--color-person-c)" },
  { id: "impuestos", label: "Impuestos", fill: "repeating-linear-gradient(45deg, var(--color-person-v) 0 2px, var(--color-canvas-raised) 2px 5px)" },
];

export function SplitBar({ partes }: { partes: Partial<Record<SplitPart, number>> }) {
  const shown = PARTS.filter((p) => (partes[p.id] ?? 0) > 0);
  const alt = shown.length ? shown.map((p) => `${p.label} ${moneyText(partes[p.id] ?? 0)}`).join(", ") : "Sin partes";
  return (
    <div>
      <div role="img" aria-label={alt} className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-canvas-sunken">
        {shown.map((p) => (
          <span key={p.id} className="crm-grow-x block h-full" style={{ flexGrow: partes[p.id], flexBasis: 0, background: p.fill }} />
        ))}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-ink-muted">
        {shown.map((p) => (
          <li key={p.id} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full border border-line" style={{ background: p.fill }} />
            {p.label} <span className="tabular-nums text-ink">{moneyText(partes[p.id] ?? 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
