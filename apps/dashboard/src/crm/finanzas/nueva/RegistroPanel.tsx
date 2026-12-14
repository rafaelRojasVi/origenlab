/** «Registro»: who did what, when and why. Global from the header, or the history of one row. Read-only. */
import { useState } from "react";
import { Button, Drawer, fmtDateTime, ResourceGate, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchRegistro, type RegistroItem } from "./docsApi";

/** The ONE place that turns the API's raw registro values into Spanish, until the API does it. */
const WORDS: Record<string, string> = { empresa: "falta dato", sebastian: "Sebastián", tatiana: "Tatiana", partner_a: "Sebastián", partner_b: "Tatiana", entrega: "Entrega", pago: "Pago", factura: "Factura", boleta: "Boleta", comprobante: "Comprobante", oc: "OC", aduana: "Aduana", otro: "Otro", manual: "A mano", otros: "Otros" };
export const show = (v: unknown): string => (v === null || v === undefined || v === "" ? "—" : typeof v === "number" ? v.toLocaleString("es-CL") : typeof v === "boolean" ? (v ? "Sí" : "No") : WORDS[String(v)] ?? String(v));

/** Removals the API cannot undo: there is no restore command for them (restoring a removed entrega exists, in Mi plata). */
export const cannotUndo = (type: string) => /\.(removed|unlinked)$/.test(type) && type !== "partner_transfer.removed";

function Item({ it }: { it: RegistroItem }) {
  return (
    <li className="px-4 py-2.5 text-[13px]">
      <p><b className="font-semibold text-ink">{it.what}</b> <span className="text-ink-muted">· {it.who} · {fmtDateTime(it.at)}</span></p>
      {cannotUndo(it.event_type) ? <p className="mt-0.5 text-[12px] text-ink-faint">No se puede deshacer desde aquí.</p> : it.event_type === "partner_transfer.removed" ? <p className="mt-0.5 text-[12px] text-ink-faint">Se restaura en Mi plata, con «Mostrar quitadas».</p> : null}
      {it.reason ? <p className="mt-0.5 text-ink-muted">Motivo: {it.reason}</p> : null}
      {it.changes.length ? (
        <ul className="mt-1 space-y-0.5 text-[12px] text-ink-muted">
          {it.changes.map((c) => <li key={c.field}>{c.label}: {c.before === null ? <b className="font-semibold text-ink">{show(c.after)}</b> : <>{show(c.before)} → <b className="font-semibold text-ink">{show(c.after)}</b></>}</li>)}
        </ul>
      ) : null}
    </li>
  );
}

export interface RegistroFilter { who: string; what: string; from: string; to: string }
/** Who / what / date range (YYYY-MM-DD, local day of the event); empty means everything. */
export function filterRegistro(items: RegistroItem[], f: RegistroFilter): RegistroItem[] {
  return items.filter((i) => {
    const day = i.at.slice(0, 10);
    return (!f.who || i.who === f.who) && (!f.what || i.what === f.what) && (!f.from || day >= f.from) && (!f.to || day <= f.to);
  });
}
const PAGE = 50;
const field = "h-9 rounded-md border border-line bg-canvas-raised px-2 text-[13px]";

function List({ items }: { items: RegistroItem[] }) {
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
        <label className="text-[12px] text-ink-muted">Desde<input type="date" className={`${field} block`} value={f.from} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="text-[12px] text-ink-muted">Hasta<input type="date" className={`${field} block`} value={f.to} onChange={(e) => set({ to: e.target.value })} /></label>
      </div>
      <p className="mb-1 text-[12px] text-ink-muted" role="status">{rows.length} de {items.length} movimientos</p>
      {rows.length === 0 ? <p className="text-[13px] text-ink-muted">No hay movimientos con ese filtro.</p> : <ul className="-mx-5 divide-y divide-line">{rows.slice(0, shown).map((it, n) => <Item key={`${it.at}-${n}`} it={it} />)}</ul>}
      {rows.length > shown ? <div className="mt-3 text-center"><Button variant="secondary" onClick={() => setShown(shown + PAGE)}>Mostrar {Math.min(PAGE, rows.length - shown)} más</Button></div> : null}
    </>
  );
}

export function RegistroPanel({ subject, title, onClose }: { subject?: { kind: string; id: string }; title?: string; onClose: () => void }) {
  const [state, reload] = useResource(() => fetchRegistro(subject), [subject?.kind, subject?.id]);
  return (
    <Drawer open onClose={onClose} width="wide" title={subject ? "Historial de esta fila" : "Registro"} subtitle={subject ? title : "Todo lo que se hizo en Finanzas, lo más nuevo primero."}>
      <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={6} />} errorTitle="No se pudo cargar el registro">
        {(d) => d.items.length === 0 ? <p className="text-[13px] text-ink-muted">Todavía no hay movimientos.</p> : <List items={d.items} />}
      </ResourceGate>
    </Drawer>
  );
}
