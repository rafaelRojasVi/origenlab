/**
 * «Separar»: split an entrega into lines, each one a purchase (or a retiro). Search, tap a purchase to add it,
 * type the amount of each line; «queda por separar» follows every keystroke. Saving replaces the whole split.
 */
import { useMemo, useState } from "react";
import { FormField, SearchInput, TextInput } from "../../ui";
import { clpTextToInt } from "../../quotes/quoteFormat";
import { FormSheet } from "./FormSheet";
import type { GastoRow } from "./gastosApi";
import { clp, queda } from "./plataCalc";
import type { Transfer } from "./plataApi";
import { defaultAmount, searchRows, targetOf, type DraftLine, type Target } from "./separar";

interface Draft extends DraftLine { text: string }

const TARGET_KIND: Record<string, Target["field"]> = { supplier_order: "supplier_order_id", expense: "expense_id", purchase_document: "purchase_document_id", opportunity: "opportunity_id", case: "opportunity_id", retiro: "is_retiro" };

function initial(t: Transfer): Draft[] {
  return t.allocations.flatMap((a, i) => {
    const field = TARGET_KIND[a.target.kind];
    return field ? [{ key: `${a.id}-${i}`, amount_clp: a.amount_clp, text: String(a.amount_clp), label: a.target.label, target: { field, id: a.target.id ?? "" } }] : [];
  });
}

export function SepararSheet({ transfer, rows, rowsState, busy, error, onClose, onSave }: {
  transfer: Transfer;
  rows: GastoRow[];
  rowsState: "loading" | "ready" | "error";
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (lines: DraftLine[]) => void;
}) {
  const [lines, setLines] = useState<Draft[]>(() => initial(transfer));
  const [q, setQ] = useState("");
  const [withEmpresa, setWithEmpresa] = useState(false);
  const parsed = lines.map((l) => ({ ...l, amount_clp: clpTextToInt(l.text) ?? 0, ok: clpTextToInt(l.text) !== null }));
  const left = queda(transfer.amount_clp, parsed);
  const used = new Set(lines.map((l) => l.target.id));
  const shown = useMemo(
    () => searchRows(rows.filter((r) => (withEmpresa ? r.kind === "caso" || r.kind === "empresa" : r.kind === "caso") && targetOf(r) && !used.has(targetOf(r)!.id)), q).slice(0, 40),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, q, withEmpresa, lines],
  );
  const add = (r: GastoRow) => {
    const target = targetOf(r)!;
    const amount = defaultAmount(Math.max(0, left), r);
    setLines((ls) => [...ls, { key: target.id, amount_clp: amount, text: amount ? String(amount) : "", label: r.description ?? r.supplier ?? "Compra", target }]);
  };
  const addRetiro = () => setLines((ls) => [...ls, { key: `retiro-${ls.length}`, amount_clp: 0, text: String(Math.max(0, left) || ""), label: "Retiro de Tatiana", target: { field: "is_retiro", id: `retiro-${ls.length}` } }]);
  const valid = parsed.every((l) => l.ok) && left >= 0;
  return (
    <FormSheet wide title={`Separar ${clp(transfer.amount_clp)}`} subtitle="Elige en qué compras se fue esta plata." onClose={onClose}
      onSubmit={() => onSave(parsed.map(({ text: _t, ok: _o, ...d }) => d))} busy={busy} canSubmit={valid} submitLabel="Guardar reparto" error={error ?? (left < 0 ? `Pasaste el monto por ${clp(-left)}.` : null)}>
      <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-2 rounded-lg border border-line bg-canvas-sunken px-3 py-2 text-[12px] text-ink-muted" aria-live="polite">
        <span>Entrega<b className="block text-[16px] text-ink">{clp(transfer.amount_clp)}</b></span><span aria-hidden>=</span>
        <span>Ya en gastos<b className="block text-[16px] text-ink">{clp(transfer.amount_clp - left)}</b></span><span aria-hidden>+</span>
        <span>Queda por separar<b className={`block text-[16px] ${left < 0 ? "text-bad" : "text-ink"}`}>{clp(left)}</b></span>
      </div>
      <FormField label="Buscar una compra, un caso o un proveedor" htmlFor="sp-q">
        <SearchInput value={q} onChange={setQ} label="Buscar una compra" placeholder="Proveedor, caso, monto…" className="!h-9 sm:!w-full" />
      </FormField>
      <label className="flex items-center gap-2 text-[12px] text-ink-muted">
        <input type="checkbox" checked={withEmpresa} onChange={(e) => setWithEmpresa(e.target.checked)} />
        Mostrar también gastos que no son de un cliente
      </label>
      <ul className="max-h-64 space-y-1.5 overflow-y-auto" aria-label="Compras para separar">
        {rowsState === "loading" ? <li className="text-[12px] text-ink-muted">Cargando compras…</li> : null}
        {rowsState === "error" ? <li className="text-[12px] text-bad">No se pudieron cargar las compras.</li> : null}
        {rowsState === "ready" && shown.length === 0 ? <li className="text-[12px] text-ink-muted">No hay compras con eso.</li> : null}
        {shown.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => add(r)} className="flex w-full items-center gap-3 rounded-md border border-line bg-canvas-raised px-3 py-1.5 text-left transition-colors hover:border-brand-600 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-ink">{r.description ?? r.supplier}</span>
                <span className="block truncate text-[11px] text-ink-muted">{[r.supplier, r.case?.title, r.date].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-ink-muted">falta {clp(r.pending_clp > 0 ? r.pending_clp : r.total)}</span>
              <span aria-hidden className="text-[18px] text-accent">+</span>
            </button>
          </li>
        ))}
      </ul>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-[13px] font-bold text-ink">Lo que vas a separar</h3>
          <button type="button" onClick={addRetiro} className="text-[12px] text-accent underline underline-offset-2">+ Retiro de Tatiana</button>
        </div>
        {lines.length === 0 ? <p className="text-[12px] text-ink-muted">Toca una compra de la lista para agregarla aquí.</p> : (
          <ul className="space-y-2">
            {lines.map((l, i) => (
              <li key={l.key} className="flex items-start gap-2 motion-safe:animate-fade-in-up">
                <span className="min-w-0 flex-1 pt-1.5 text-[13px] text-ink">{l.label}</span>
                <div className="w-36 shrink-0">
                  <TextInput value={l.text} onChange={(v) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, text: v } : x)))} invalid={!parsed[i].ok} placeholder="Monto" />
                  <p className={`mt-0.5 text-[11px] ${parsed[i].ok ? "text-ink-faint" : "text-bad"}`}>{parsed[i].ok ? clp(parsed[i].amount_clp) : "Pesos enteros"}</p>
                </div>
                <button type="button" aria-label={`Quitar ${l.label}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="h-8 w-8 shrink-0 rounded-md text-ink-muted hover:bg-canvas-sunken hover:text-bad">✕</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </FormSheet>
  );
}
