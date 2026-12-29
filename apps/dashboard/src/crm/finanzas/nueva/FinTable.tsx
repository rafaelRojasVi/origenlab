/**
 * The ONE table of the new Finanzas: one-line rows (40 px), a sticky header, an optional sticky totals row,
 * a row that opens its detail with a click or Enter. Every tab (Entregas, Gastos, Facturas…) uses it.
 */
import { useState, type KeyboardEvent, type ReactNode } from "react";

export interface Col<R> {
  key: string;
  label: string;
  align?: "right";
  /** CSS width, e.g. "9rem"; columns without one share what is left. */
  width?: string;
  cell: (row: R) => ReactNode;
  /** The totals row's cell for this column. */
  total?: ReactNode;
}

/** Optional checkboxes: one per row that can be picked, plus «select all shown» in the header. */
export interface Selection<R> { selected: ReadonlySet<string>; canSelect?: (r: R) => boolean; onToggle: (r: R) => void; onToggleAll: () => void }

export function FinTable<R>({ cols, rows, rowKey, onOpen, rowLabel, rowClass, empty, maxHeight = "60vh", label, selection, onRowKey }: {
  selection?: Selection<R>;
  /** A key pressed on a focused row (not inside a control): S / T in Gastos. Return true when handled. */
  onRowKey?: (e: KeyboardEvent<HTMLElement>, r: R) => boolean;
  cols: Col<R>[];
  rows: R[];
  rowKey: (r: R) => string;
  onOpen?: (r: R) => void;
  /** What a screen reader says for a row that opens: «Abrir …». Without it the row is named by its cells. */
  rowLabel?: (r: R) => string;
  rowClass?: (r: R) => string;
  empty: ReactNode;
  maxHeight?: string;
  label: string;
}) {
  // Phone: cards come 30 at a time, so a long list is not one endless column.
  const [cardLimit, setCardLimit] = useState(30);
  if (rows.length === 0) return <div className="rounded-lg border border-line bg-canvas-raised px-4 py-6 text-[13px] text-ink-muted">{empty}</div>;
  const hasTotals = cols.some((c) => c.total !== undefined);
  const pickable = selection ? rows.filter((r) => selection.canSelect?.(r) ?? true) : [];
  const allOn = pickable.length > 0 && pickable.every((r) => selection!.selected.has(rowKey(r)));
  const check = (r: R) => (selection && (selection.canSelect?.(r) ?? true)
    ? <input type="checkbox" aria-label="Elegir esta fila" checked={selection.selected.has(rowKey(r))} onChange={() => selection.onToggle(r)} onClick={(e) => e.stopPropagation()} className="h-4 w-4" /> : null);
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, r: R) => {
    if (e.target === e.currentTarget) {
      // Arrow keys walk the list; Space picks the row; other keys go to the page (S / T).
      const sib = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.key === "ArrowUp" ? e.currentTarget.previousElementSibling : null;
      if (sib instanceof HTMLElement) { e.preventDefault(); sib.focus(); return; }
      if (e.key === " " && selection && (selection.canSelect?.(r) ?? true)) { e.preventDefault(); selection.onToggle(r); return; }
      if (onRowKey?.(e, r)) { e.preventDefault(); return; }
    }
    // Enter opens the row, but not when it came from a button inside it.
    if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); onOpen?.(r); } // preventDefault: else the same Enter «clicks» the drawer's focused close button
  };
  const [head, ...rest] = cols;
  return (
    <>
    {/* Phone: one card per row (first column is its title), 44 px to tap, no sideways scroll. */}
    <ul className="space-y-2 sm:hidden" aria-label={`${label} (tarjetas)`}>
      {rows.slice(0, cardLimit).map((r) => (
        <li key={rowKey(r)} tabIndex={onOpen ? 0 : undefined} aria-label={onOpen ? rowLabel?.(r) : undefined} onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); onOpen?.(r); } }}
          className={`min-h-11 rounded-lg border border-line bg-canvas-raised p-3 ${onOpen ? "cursor-pointer" : ""} ${rowClass?.(r) ?? ""}`}>
          <p className="mb-1.5 flex items-center gap-2 text-[14px] font-semibold text-ink">{check(r)}<span className="min-w-0">{head.cell(r)}</span></p>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-[13px]">
            {rest.map((c) => (<div key={c.key} className="contents"><dt className="text-ink-muted">{c.label}</dt><dd className="min-w-0 text-right tabular-nums [&_*]:max-w-full">{c.cell(r)}</dd></div>))}
          </dl>
        </li>
      ))}
      {rows.length > cardLimit ? <li><button type="button" onClick={() => setCardLimit((n) => n + 30)} className="min-h-11 w-full rounded-lg border border-line text-[13px] font-semibold text-accent">Ver 30 más (quedan {rows.length - cardLimit})</button></li> : null}
      {hasTotals ? <li className="rounded-lg bg-canvas-sunken p-3 text-[13px] font-bold text-ink"><dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">{cols.filter((c) => c.total !== undefined).map((c) => (<div key={c.key} className="contents"><dt>{c.key === head.key ? "" : c.label}</dt><dd className="text-right tabular-nums">{c.total}</dd></div>))}</dl></li> : null}
    </ul>
    <div className="hidden overflow-auto rounded-lg border border-line bg-canvas-raised sm:block" style={{ maxHeight }}>
      <table className="w-full border-separate border-spacing-0 text-[13px]" aria-label={label}>
        <thead>
          <tr>
            {selection ? <th scope="col" className="sticky top-0 z-10 w-9 border-b border-line bg-canvas-sunken px-3 py-2"><input type="checkbox" aria-label="Elegir todas las filas que se ven" checked={allOn} onChange={selection.onToggleAll} className="h-4 w-4" /></th> : null}
            {cols.map((c) => (
              <th key={c.key} scope="col" style={c.width ? { width: c.width } : undefined}
                className={`sticky top-0 z-10 whitespace-nowrap border-b border-line bg-canvas-sunken px-3 py-2 text-[12px] font-semibold text-ink-muted ${c.align === "right" ? "text-right" : "text-left"}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} tabIndex={onOpen ? 0 : undefined} aria-label={onOpen ? rowLabel?.(r) : undefined} aria-keyshortcuts={onOpen ? "Enter" : undefined} onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={(e) => onKey(e, r)}
              className={`h-10 motion-safe:animate-fade-in-up transition-colors hover:bg-canvas-sunken focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 ${onOpen ? "cursor-pointer" : ""} ${rowClass?.(r) ?? ""}`}>
              {selection ? <td className="border-b border-line px-3">{check(r)}</td> : null}
              {cols.map((c) => (
                <td key={c.key} className={`whitespace-nowrap border-b border-line px-3 tabular-nums ${c.align === "right" ? "text-right" : "text-left"}`}>{c.cell(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {hasTotals ? (
          <tfoot>
            <tr>
              {selection ? <td className="sticky bottom-0 border-t border-line-strong bg-canvas-sunken" /> : null}
              {cols.map((c) => (
                <td key={c.key} className={`sticky bottom-0 whitespace-nowrap border-t border-line-strong bg-canvas-sunken px-3 py-2 font-bold tabular-nums text-ink ${c.align === "right" ? "text-right" : "text-left"}`}>{c.total}</td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
    </>
  );
}
