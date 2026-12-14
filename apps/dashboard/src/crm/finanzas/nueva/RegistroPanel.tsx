/** «Registro»: who did what, when and why. Global from the header, or the history of one row. Read-only. */
import { useEffect, useState } from "react";
import { Button, Drawer, fmtDateTime, ResourceGate, Skeleton, toast } from "../../ui";
import { useResource } from "../../useResource";
import { refusalOfError } from "../../../api/refusalEnvelope";
import { DayInput } from "./DayInput";
import { fetchRegistro, type RegistroItem } from "./docsApi";
import { restoreAllocation, restoreDocument, restoreExpense, restoreSupplierOrder } from "./gastosApi";
import { plainError } from "./plainError";

/** The ONE place that turns the API's raw registro values into Spanish, until the API does it. */
const WORDS: Record<string, string> = { empresa: "falta dato", sebastian: "Sebastián", tatiana: "Tatiana", partner_a: "Sebastián", partner_b: "Tatiana", entrega: "Entrega", pago: "Pago", factura: "Factura", boleta: "Boleta", comprobante: "Comprobante", oc: "OC", aduana: "Aduana", otro: "Otro", manual: "A mano", otros: "Otros" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const show = (v: unknown): string => (v === null || v === undefined || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("es-CL") : typeof v === "string" && DAY.test(v) ? v.split("-").reverse().join("-") : typeof v === "boolean" ? (v ? "Sí" : "No") : WORDS[String(v)] ?? String(v));

/** Removals the API cannot undo from here: a removed link (it is decided again with «es la misma compra»). A removed entrega is restored in Mi plata. */
export const cannotUndo = (type: string) => type === "supplier_order_document.unlinked";
/** Removals the Registro can bring back, with the command that does it. */
export const RESTORABLE = new Set(["expense.removed", "finance_document.removed", "purchase_allocation.removed", "supplier_order.removed"]);

/**
 * Restores what an event removed. The Registro does not carry a row's version, and `restore-expense` needs it:
 * shortcut: ask with version 1 and read the real one from the stale answer, once; delete when the registro item has `version`.
 */
export async function restoreFrom(it: RegistroItem): Promise<void> {
  if (it.event_type === "finance_document.removed") await restoreDocument(it.subject.id);
  else if (it.event_type === "purchase_allocation.removed") await restoreAllocation(it.subject.id);
  else {
    const restore = it.event_type === "supplier_order.removed" ? restoreSupplierOrder : restoreExpense;
    try { await restore(it.subject.id, 1); } catch (err) {
      const found = Number(/it is at (\d+)/.exec(refusalOfError(err)?.message ?? "")?.[1]);
      if (refusalOfError(err)?.code === "stale_version" && found > 0) await restore(it.subject.id, found); else throw err;
    }
  }
}

/** Where a registro entry's row lives: a Gastos row (its drawer opens), or the invoices page. */
const rowHref = (s: { kind: string; id: string }): string | null =>
  ["supplier_order", "expense", "purchase_document", "tax_giro"].includes(s.kind) ? `#/finanzas/gastos/${s.id}` : s.kind === "invoice" || s.kind === "invoice_cession" ? "#/finanzas/facturas" : null;

function Item({ it, onRestored }: { it: RegistroItem; onRestored: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | string>("idle");
  const restore = async () => {
    setState("busy");
    try { await restoreFrom(it); setState("done"); toast("Devuelto.", "good"); onRestored(); } catch (err) { setState(plainError(err)); }
  };
  return (
    <li className="px-4 py-2.5 text-[13px]">
      <p><b className="font-semibold text-ink">{it.what}</b>{rowHref(it.subject) ? <> <a href={rowHref(it.subject)!} className="text-[12px] font-medium text-accent underline underline-offset-2">ver la fila</a></> : null} <span className="text-ink-muted">· {it.who} · {fmtDateTime(it.at)}</span></p>
      {RESTORABLE.has(it.event_type) ? (
        <p className="mt-1 text-[12px]">
          {state === "done" ? <span className="text-good">Devuelto.</span> : <button type="button" disabled={state === "busy"} onClick={() => void restore()} className="font-semibold text-accent underline underline-offset-2">Restaurar</button>}
          {state !== "idle" && state !== "busy" && state !== "done" ? <span role="alert" className="ml-2 text-bad">{state}</span> : null}
        </p>
      ) : cannotUndo(it.event_type) ? <p className="mt-0.5 text-[12px] text-ink-faint">No se puede deshacer desde aquí.</p> : it.event_type === "partner_transfer.removed" ? <p className="mt-0.5 text-[12px] text-ink-faint">Se restaura en Mi plata, con «Mostrar quitadas».</p> : null}
      {it.event_type === "row_payment.removed" ? <p className="mt-0.5 text-[12px] text-ink-muted">Para devolver este pago, regístralo otra vez en la fila{rowHref(it.subject) ? " (ver la fila)" : ""}.</p> : null}
      {it.reason ? <p className="mt-0.5 text-ink-muted">Motivo: {it.reason}</p> : null}
      {it.changes.length ? (
        <ul className="mt-1 space-y-0.5 text-[12px] text-ink-muted">
          {it.changes.map((c) => it.event_type.endsWith(".removed") ? <li key={c.field}>{c.label}: <b className="font-semibold text-ink">{show(c.after ?? c.before)}</b> (quitado)</li> : <li key={c.field}>{c.label}: {c.before === null ? <b className="font-semibold text-ink">{show(c.after)}</b> : <>{show(c.before)} → <b className="font-semibold text-ink">{show(c.after)}</b></>}</li>)}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * «Mostrar quitadas»: what was removed and not brought back since, built from the Registro (newest first) because
 * `gastos` does not return removed rows. shortcut: sees only the last `limit` events, until the API has a read of removed rows.
 */
export function stillRemoved(items: RegistroItem[]): RegistroItem[] {
  const newest = new Map<string, string>();
  for (const it of items) if (!newest.has(it.subject.id)) newest.set(it.subject.id, it.event_type);
  const out: RegistroItem[] = [];
  const done = new Set<string>();
  for (const it of items) {
    if (!RESTORABLE.has(it.event_type) || newest.get(it.subject.id) !== it.event_type || done.has(it.subject.id)) continue;
    done.add(it.subject.id); out.push(it);
  }
  return out;
}

export interface RegistroFilter { who: string; what: string; from: string; to: string }
/** Who / what / date range (YYYY-MM-DD, local day of the event); empty means everything. */
export function filterRegistro(items: RegistroItem[], f: RegistroFilter): RegistroItem[] {
  return items.filter((i) => {
    const day = i.at.slice(0, 10);
    return (!f.who || i.who === f.who) && (!f.what || i.what === f.what) && (!f.from || day >= f.from) && (!f.to || day <= f.to);
  });
}
const PAGE = 300;
const field = "h-9 rounded-md border border-line bg-canvas-raised px-2 text-[13px]";

function List({ items, onRestored, total, onMore, loadingMore }: { items: RegistroItem[]; onRestored: () => void; total?: number; onMore?: () => void; loadingMore?: boolean }) {
  const [f, setF] = useState<RegistroFilter>({ who: "", what: "", from: "", to: "" });
  const [shown, setShown] = useState(PAGE);
  const set = (p: Partial<RegistroFilter>) => { setF({ ...f, ...p }); setShown(PAGE); };
  const rows = filterRegistro(items, f);
  const uniq = (g: (i: RegistroItem) => string) => [...new Set(items.map(g))].sort();
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2" role="group" aria-label="Filtrar el registro">
        <label className="text-[12px] text-ink-muted">Quién<select className={`${field} block`} value={f.who} onChange={(e) => set({ who: e.target.value })}><option value="">Todos</option>{uniq((i) => i.who).map((w) => <option key={w}>{w}</option>)}</select></label>
        <label className="text-[12px] text-ink-muted">Qué<select className={`${field} block`} value={f.what} onChange={(e) => set({ what: e.target.value })}><option value="">Todo</option>{uniq((i) => i.what).map((w) => <option key={w}>{w}</option>)}</select></label>
        <label className="text-[12px] text-ink-muted">Desde<DayInput value={f.from} onChange={(v) => set({ from: v })} className="!h-8 !text-[13px]" /></label>
        <label className="text-[12px] text-ink-muted">Hasta<DayInput value={f.to} onChange={(v) => set({ to: v })} className="!h-8 !text-[13px]" /></label>
      </div>
      <p className="mb-1 text-[12px] text-ink-muted" role="status">{rows.length} de {total ?? items.length} movimientos{total !== undefined && total > items.length ? ` (se cargaron ${items.length})` : ""}</p>
      {rows.length === 0 ? <p className="text-[13px] text-ink-muted">No hay movimientos con ese filtro.</p> : <ul className="-mx-5 divide-y divide-line">{rows.slice(0, shown).map((it, n) => <Item key={`${it.at}-${n}`} it={it} onRestored={onRestored} />)}</ul>}
      {rows.length <= shown && onMore ? <div className="mt-3 text-center"><Button variant="secondary" disabled={loadingMore} onClick={onMore}>{loadingMore ? "Cargando…" : `Ver más (${(total ?? 0) - items.length} más antiguos)`}</Button></div> : null}
      {rows.length > shown ? <div className="mt-3 text-center"><Button variant="secondary" onClick={() => setShown(shown + PAGE)}>Mostrar {Math.min(PAGE, rows.length - shown)} más</Button></div> : null}
    </>
  );
}

export function RegistroPanel({ subject, title, onClose, onRestored, removedOnly }: { subject?: { kind: string; id: string }; title?: string; onClose: () => void; onRestored?: () => void; removedOnly?: boolean }) {
  const [state, reload] = useResource(() => fetchRegistro(subject), [subject?.kind, subject?.id]);
  // The API pages the history (`offset`, `total`); the panel asks for the next page and keeps what it has.
  const [more, setMore] = useState<RegistroItem[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const first = state.kind === "ready" ? state.data : null;
  const all = first ? [...first.items, ...more] : [];
  const total = first?.total;
  const hasMore = total !== undefined && all.length < total && (more.length === 0 ? first?.has_more !== false : true);
  const loadMore = async () => {
    setLoadingMore(true); setMoreError(null);
    try { const next = await fetchRegistro(subject, all.length); setMore((m) => [...m, ...next.items]); } catch (err) { setMoreError(plainError(err)); } finally { setLoadingMore(false); }
  };
  // «Quitadas» must see every event, or a row removed long ago would not be found.
  useEffect(() => { if (removedOnly && hasMore && !loadingMore && !moreError) void loadMore(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [removedOnly, hasMore, loadingMore, all.length]);
  return (
    <Drawer open onClose={onClose} width="wide" title={removedOnly ? "Quitadas" : subject ? "Historial de esta fila" : "Registro"} subtitle={removedOnly ? "Gastos y archivos que se quitaron y siguen quitados. «Restaurar» los devuelve." : subject ? title : "Todo lo que se hizo en Finanzas, lo más nuevo primero."}>
      <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={6} />} errorTitle="No se pudo cargar el registro">
        {() => { const items = removedOnly ? stillRemoved(all) : all; return items.length === 0 && !hasMore ? <p className="text-[13px] text-ink-muted">{removedOnly ? "No hay nada quitado." : "Todavía no hay movimientos."}</p> : <><List items={items} total={removedOnly ? undefined : total} onMore={!removedOnly && hasMore ? () => void loadMore() : undefined} loadingMore={loadingMore} onRestored={() => { setMore([]); reload(); onRestored?.(); }} />{moreError ? <p role="alert" className="mt-2 text-[12px] text-bad">{moreError}</p> : null}{removedOnly && loadingMore ? <p role="status" className="mt-2 text-[12px] text-ink-muted">Buscando entre los movimientos más antiguos…</p> : null}</>; }}
      </ResourceGate>
    </Drawer>
  );
}
