/** «Registro»: who did what, when and why. Global from the header, or the history of one row. Read-only. */
import { Drawer, fmtDateTime, ResourceGate, Skeleton } from "../../ui";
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

export function RegistroPanel({ subject, title, onClose }: { subject?: { kind: string; id: string }; title?: string; onClose: () => void }) {
  const [state, reload] = useResource(() => fetchRegistro(subject), [subject?.kind, subject?.id]);
  return (
    <Drawer open onClose={onClose} width="wide" title={subject ? "Historial de esta fila" : "Registro"} subtitle={subject ? title : "Todo lo que se hizo en Finanzas, lo más nuevo primero."}>
      <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={6} />} errorTitle="No se pudo cargar el registro">
        {(d) => d.items.length === 0 ? <p className="text-[13px] text-ink-muted">Todavía no hay movimientos.</p> : <ul className="-mx-5 divide-y divide-line">{d.items.map((it, n) => <Item key={`${it.at}-${n}`} it={it} />)}</ul>}
      </ResourceGate>
    </Drawer>
  );
}
