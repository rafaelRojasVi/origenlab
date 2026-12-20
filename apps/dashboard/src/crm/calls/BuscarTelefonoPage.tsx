/**
 * «Buscar teléfono» (canvas `BuscarTelefono.dc.html`): organisations without a phone, labs and best
 * fit first. A phone is kept only with the https page it was read on (Ley 21.719: the origin of each
 * datum); a phone a search proposed is confirmed with one click. Both go through `edit-prospect`
 * with `phone` + `phone_source_url`; the organisation then enters the «Llamadas» queue.
 */
import { useMemo, useRef, useState } from "react";
import { useMayRunCaseCommands } from "../caseCommands";
import { crmHash } from "../crmRoute";
import { CountUp } from "../marketing/charts";
import { usePresence } from "../motion";
import { editProspect, newProspectCommandKey, prospectRefusal } from "../prospects/prospectApi";
import { Button, buttonClass, EmptyState, ExternalLink, PageHeader, ResourceGate, Skeleton, toast } from "../ui";
import { useResource } from "../useResource";
import { QUEUE_PAGE, fetchCallQueue, fetchNoPhone, phoneSourceLabel, segmentLabel, type NoPhoneItem } from "./callsApi";

const INPUT =
  "h-11 w-full rounded-md border border-line bg-canvas-raised px-3 text-[13px] text-ink placeholder:text-ink-faint " +
  "focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600";
const HTTPS = /^https:\/\/\S+\.\S+/i;

export function BuscarTelefonoPage() {
  const [list, reload] = useResource(() => fetchNoPhone(0), []);
  const [counts] = useResource(() => fetchCallQueue(null, 0, 1), []);
  const c = counts.kind === "ready" ? counts.data.counts : null;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Buscar teléfono"
        subtitle="Laboratorios sin teléfono. Solo se guarda un número leído en su web o en un registro oficial, con el enlace."
        actions={<a href={crmHash("llamadas")} className={`${buttonClass()} min-h-11`}>← Llamadas</a>}
      />
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div data-testid="kpi-sin-telefono" className="crm-rise rounded-lg border border-line bg-canvas-raised px-4 py-3">
          <dt className="text-xs text-ink-muted">Sin teléfono</dt>
          <dd className="mt-1 text-2xl font-semibold tracking-tight text-ink">{c ? <CountUp value={c.sin_telefono} /> : "…"}</dd>
        </div>
        <div className="crm-rise rounded-lg border border-line bg-canvas-raised px-4 py-3" style={{ ["--i" as string]: 1 }}>
          <dt className="text-xs text-ink-muted">Encaje alta</dt>
          <dd className="mt-1 text-2xl font-semibold tracking-tight text-ink">{c ? <CountUp value={c.sin_telefono_alta} /> : "…"}</dd>
        </div>
        <p className="col-span-2 self-center text-xs text-ink-muted">
          La búsqueda automática deja aquí teléfonos «propuestos»: quien llama los confirma con un clic.
        </p>
      </dl>
      <ResourceGate state={list} reload={reload} skeleton={<Skeleton rows={8} />} errorTitle="No se pudo leer la lista">
        {(data) => <Rows total={data.total} first={data.items} />}
      </ResourceGate>
      <p className="text-[11px] text-ink-faint">
        Al guardar, el laboratorio entra a la cola de Llamadas. Sin enlace no se guarda (Ley 21.719: origen de cada dato).
      </p>
    </div>
  );
}

function Rows({ total, first }: { total: number; first: NoPhoneItem[] }) {
  const [more, setMore] = useState<NoPhoneItem[]>([]);
  // Where the next page starts in the server's list, and how many rows it still holds: a saved row
  // leaves that list, so both move back by one (else «Ver más» would skip a row per save).
  const [offset, setOffset] = useState(QUEUE_PAGE);
  const [left, setLeft] = useState(total);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const items = useMemo(() => [...first, ...more].filter((i) => !done.has(i.finding_id)), [first, more, done]);
  const rows = usePresence(items, (i) => i.finding_id);

  async function loadMore() {
    setLoading(true);
    try {
      const page = await fetchNoPhone(offset);
      setMore((m) => [...m, ...page.items]);
      setOffset((o) => o + QUEUE_PAGE);
    } catch {
      toast("No se pudo leer más. Intenta de nuevo.", "bad");
    } finally {
      setLoading(false);
    }
  }

  if (rows.length === 0 && offset >= left) return <EmptyState title="Todas tienen teléfono">Las nuevas aparecerán aquí al cargarse.</EmptyState>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-canvas-raised">
      <table className="w-full min-w-[60rem] text-left text-xs">
        <thead className="border-b border-line text-[11px] text-ink-faint">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Laboratorio</th>
            <th scope="col" className="px-3 py-2 font-medium">Lugar</th>
            <th scope="col" className="px-3 py-2 font-medium">Por qué</th>
            <th scope="col" className="px-3 py-2 font-medium">Buscar</th>
            <th scope="col" className="px-3 py-2 font-medium">Teléfono encontrado</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ item, key, leaving }, i) => (
            <tr key={key} data-testid={`no-phone-${key}`} className={leaving ? "crm-row-out" : "crm-rise"} style={{ ["--i" as string]: Math.min(i, 12) }}>
              <td className="px-3 py-2.5 align-top">
                <p className="font-medium text-ink">{item.name}</p>
                <p className="text-[11px] text-ink-muted">{segmentLabel(item.segment)}</p>
              </td>
              <td className="px-3 py-2.5 align-top text-ink-muted">{item.place ?? "Sin comuna"}</td>
              <td className="px-3 py-2.5 align-top text-ink-muted">{item.why}</td>
              <td className="px-3 py-2.5 align-top">
                <span className="flex flex-col gap-1">
                  <ExternalLink href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name} ${item.place ?? ""}`.trim())}`}>Google Maps</ExternalLink>
                  {item.website && /^https?:\/\//i.test(item.website) ? <ExternalLink href={item.website}>Web</ExternalLink> : null}
                </span>
              </td>
              <td className="px-3 py-2.5 align-top">
                <PhoneForm item={item} onSaved={() => {
                  setDone((d) => new Set(d).add(item.finding_id));
                  setOffset((o) => o - 1);
                  setLeft((n) => n - 1);
                }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {offset < left ? (
        <div className="border-t border-line p-2">
          <Button className="min-h-11 w-full" busy={loading} busyLabel="Leyendo…" onClick={() => void loadMore()}>Ver más</Button>
        </div>
      ) : null}
    </div>
  );
}

function PhoneForm({ item, onSaved }: { item: NoPhoneItem; onSaved: () => void }) {
  const mayWrite = useMayRunCaseCommands();
  // The same phone and page retried (a failed save, a double tap) keep one Idempotency-Key.
  const attempt = useRef<{ digest: string; key: string } | null>(null);
  const [phone, setPhone] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(changes: { phone: string; phone_source_url: string }) {
    setBusy(true);
    setError(null);
    try {
      const digest = JSON.stringify(changes);
      if (attempt.current?.digest !== digest) attempt.current = { digest, key: newProspectCommandKey() };
      await editProspect({ finding_id: item.finding_id, changes }, attempt.current.key);
      toast(`${item.name} entra a la cola de Llamadas.`);
      onSaved();
    } catch (err) {
      setError(prospectRefusal(err)?.message ?? "No se pudo guardar. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  const proposed = item.proposed_phone;
  if (!mayWrite) {
    // A viewer reads (the API masks the number) and never writes.
    return proposed ? <span className="tabular-nums text-ink-muted">{proposed} · propuesto</span> : <span className="text-ink-faint">Sin teléfono</span>;
  }
  const proposedUrl = item.proposed_source && HTTPS.test(item.proposed_source) ? item.proposed_source : null;
  return (
    <div className="space-y-2">
      {proposed ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold tabular-nums text-ink">{proposed}</span>
          <span className="rounded-full bg-warn-bg px-2 py-px text-[11px] text-warn">
            propuesto · {item.proposed_source ? phoneSourceLabel(item.proposed_source).text : "sin fuente"}
          </span>
          <Button variant="primary" className="min-h-11" busy={busy} disabled={!proposedUrl}
            title={proposedUrl ? undefined : "Sin enlace de origen: escríbelo abajo"}
            onClick={() => proposedUrl && void send({ phone: proposed, phone_source_url: proposedUrl })}>Confirmar</Button>
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-end">
        <label className="block space-y-1">
          <span className="block text-[11px] font-medium text-ink">Teléfono</span>
          <input type="tel" autoComplete="off" className={INPUT} value={phone} maxLength={60} placeholder="+56 …" onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="block text-[11px] font-medium text-ink">¿Dónde lo leíste? (enlace)</span>
          <input type="url" spellCheck={false} autoComplete="off" className={INPUT} value={url} maxLength={2000} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <Button className="min-h-11" busy={busy} disabled={!phone.trim() || !HTTPS.test(url.trim())}
          onClick={() => void send({ phone: phone.trim(), phone_source_url: url.trim() })}>Guardar</Button>
      </div>
      {error ? <p role="alert" className="text-[11px] text-bad">{error}</p> : null}
    </div>
  );
}
