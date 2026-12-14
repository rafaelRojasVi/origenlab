/**
 * The ONE table of the new Finanzas: one-line rows (40 px), a sticky header, an optional sticky totals row,
 * a row that opens its detail with a click or Enter. Every tab (Entregas, Gastos, Facturas…) uses it.
 */
import type { KeyboardEvent, ReactNode } from "react";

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

export function FinTable<R>({ cols, rows, rowKey, onOpen, rowClass, empty, maxHeight = "60vh", label }: {
  cols: Col<R>[];
  rows: R[];
  rowKey: (r: R) => string;
  onOpen?: (r: R) => void;
  rowClass?: (r: R) => string;
  empty: ReactNode;
  maxHeight?: string;
  label: string;
}) {
  if (rows.length === 0) return <div className="rounded-lg border border-line bg-canvas-raised px-4 py-6 text-[13px] text-ink-muted">{empty}</div>;
  const hasTotals = cols.some((c) => c.total !== undefined);
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, r: R) => {
    // Enter opens the row, but not when it came from a button inside it.
    if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); onOpen?.(r); } // preventDefault: else the same Enter «clicks» the drawer's focused close button
  };
  const [head, ...rest] = cols;
  return (
    <>
    {/* Phone: one card per row (first column is its title), 44 px to tap, no sideways scroll. */}
    <ul className="space-y-2 sm:hidden" aria-label={`${label} (tarjetas)`}>
      {rows.map((r) => (
        <li key={rowKey(r)} tabIndex={onOpen ? 0 : undefined} onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); onOpen?.(r); } }}
          className={`min-h-11 rounded-lg border border-line bg-canvas-raised p-3 ${onOpen ? "cursor-pointer" : ""} ${rowClass?.(r) ?? ""}`}>
          <p className="mb-1.5 text-[14px] font-semibold text-ink">{head.cell(r)}</p>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-[13px]">
            {rest.map((c) => (<div key={c.key} className="contents"><dt className="text-ink-muted">{c.label}</dt><dd className="min-w-0 text-right tabular-nums [&_*]:max-w-full">{c.cell(r)}</dd></div>))}
          </dl>
        </li>
      ))}
      {hasTotals ? <li className="rounded-lg bg-canvas-sunken p-3 text-[13px] font-bold text-ink"><dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">{cols.filter((c) => c.total !== undefined).map((c) => (<div key={c.key} className="contents"><dt>{c.key === head.key ? "" : c.label}</dt><dd className="text-right tabular-nums">{c.total}</dd></div>))}</dl></li> : null}
    </ul>
    <div className="hidden overflow-auto rounded-lg border border-line bg-canvas-raised sm:block" style={{ maxHeight }}>
      <table className="w-full border-separate border-spacing-0 text-[13px]" aria-label={label}>
        <thead>
          <tr>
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
            <tr key={rowKey(r)} tabIndex={onOpen ? 0 : undefined} onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={(e) => onKey(e, r)}
              className={`h-10 motion-safe:animate-fade-in-up transition-colors hover:bg-canvas-sunken focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 ${onOpen ? "cursor-pointer" : ""} ${rowClass?.(r) ?? ""}`}>
              {cols.map((c) => (
                <td key={c.key} className={`whitespace-nowrap border-b border-line px-3 tabular-nums ${c.align === "right" ? "text-right" : "text-left"}`}>{c.cell(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {hasTotals ? (
          <tfoot>
            <tr>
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
