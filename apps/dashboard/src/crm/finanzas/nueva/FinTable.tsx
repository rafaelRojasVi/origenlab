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
    if (e.key === "Enter" && e.target === e.currentTarget) onOpen?.(r);
  };
  return (
    <div className="overflow-auto rounded-lg border border-line bg-canvas-raised" style={{ maxHeight }}>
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
  );
}
