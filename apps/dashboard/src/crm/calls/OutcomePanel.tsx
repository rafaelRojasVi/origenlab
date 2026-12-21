/**
 * «¿Cómo terminó la llamada?» (canvas `Main.dc.html`): five outcomes; each asks only what the API
 * needs (`LogCallBody`): «Volver a llamar» a date, «No interesa» a reason, «Interesado» the person,
 * their buying role, «Necesidad» and «Quién decide». «Guardar y siguiente» posts `log-call` with an
 * Idempotency-Key that stays the same while the same body is retried (a double tap is one call).
 * Nothing is marked lost and no email is sent.
 */
import { useId, useRef, useState, type ReactNode } from "react";
import { envelopeOfError } from "../../api/refusalEnvelope";
import { logCall, newProspectCommandKey, prospectRefusal } from "../prospects/prospectApi";
import { addDays, santiagoDay } from "../prospects/santiagoDate";
import { Button } from "../ui";
import { BUYER_ROLES, CALL_REASONS, QUALIFICATION_KEYS, QUALIFICATION_VALUES, type QueueItem } from "./callsApi";

type Outcome = "no_contesto" | "volver_llamar" | "numero_malo" | "no_interesa" | "interesado";

const OUTCOMES: { key: Outcome; label: string; note: string }[] = [
  { key: "no_contesto", label: "No contesta", note: "Vuelve a la cola, después de los que nunca se llamaron." },
  { key: "volver_llamar", label: "Volver a llamar", note: "Fecha obligatoria: entra a la cola ese día." },
  { key: "numero_malo", label: "Número malo", note: "La cuenta pasa a «Buscar teléfono»." },
  { key: "no_interesa", label: "No interesa", note: "Se guarda el motivo. No se marca nada como perdido." },
  { key: "interesado", label: "Interesado", note: "Crea el contacto y el caso; aparece en Hoy → «Cotizar»." },
];

const INPUT =
  "h-11 w-full rounded-md border border-line bg-canvas-raised px-3 text-[13px] text-ink placeholder:text-ink-faint " +
  "focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600";

const EMPTY_CONTACT = { name: "", role: "", buyer: "", phone: "", email: "", source: "Lo dio por teléfono" };

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="block space-y-1">
        <span className="block text-xs font-medium text-ink">{label}</span>
        {children}
      </label>
      {hint ? <p className="text-[11px] text-ink-faint">{hint}</p> : null}
    </div>
  );
}

/** A row of radio chips (≥44 px tall): native radios, so arrows and screen readers work. */
function RadioChips({ label, options, value, onChange, required = false }: {
  label: string; options: [string, string][]; value: string; onChange: (v: string) => void; required?: boolean;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} aria-required={required || undefined} className="flex flex-wrap gap-1.5">
      {options.map(([key, text]) => (
        <label key={key} className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-600 ${
          value === key ? "border-brand-700 bg-brand-700 text-white" : "border-line-strong bg-canvas-raised text-ink hover:border-brand-600"}`}>
          <input type="radio" name={name} value={key} checked={value === key} onChange={() => onChange(key)} className="sr-only" />
          {text}
        </label>
      ))}
    </div>
  );
}

export interface LogCallResult {
  organization_id?: string | null;
  opportunity_id?: string | null;
}

export function OutcomePanel({ item, now = new Date(), onSaved }: {
  item: QueueItem;
  now?: Date;
  onSaved: (outcome: Outcome, result: LogCallResult) => void;
}) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [nextAt, setNextAt] = useState("");
  const [reason, setReason] = useState("");
  const [contact, setContact] = useState(EMPTY_CONTACT);
  const [qual, setQual] = useState<Record<string, { valor: string; nota: string }>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<{ organization_id: string; name: string }[] | null>(null);
  const attempt = useRef<{ digest: string; key: string } | null>(null);

  const c = contact;
  const asksQualification = outcome === "volver_llamar" || outcome === "no_interesa" || outcome === "interesado";
  const valid =
    outcome !== null &&
    (outcome !== "volver_llamar" || (nextAt !== "" && new Date(nextAt) > now)) &&
    (outcome !== "no_interesa" || reason !== "") &&
    (outcome !== "interesado" ||
      (c.name.trim() !== "" && c.role.trim() !== "" && c.buyer !== "" && (c.phone.trim() !== "" || c.email.trim() !== "") &&
        c.source.trim() !== "" && Boolean(qual.necesidad?.valor) && Boolean(qual.quien_decide?.valor)));

  function body(organizationId?: string): Record<string, unknown> {
    const o = OUTCOMES.find((x) => x.key === outcome)!;
    const answered = Object.fromEntries(Object.entries(qual).filter(([, v]) => v.valor));
    return {
      finding_id: item.finding_id,
      outcome: o.key,
      body: note.trim() || `Llamada: ${o.label}`,
      // the number dialled: the API confirms or marks bad only this one
      ...(item.phone ? { phone: item.phone } : {}),
      ...(organizationId ? { organization_id: organizationId } : {}),
      ...(o.key === "volver_llamar" ? { call_next_at: new Date(nextAt).toISOString() } : {}),
      ...(o.key === "no_interesa" ? { call_reason: reason } : {}),
      ...(asksQualification && Object.keys(answered).length ? { qualification: answered } : {}),
      ...(o.key === "interesado"
        ? { contact: { person_name: c.name.trim(), role_title: c.role.trim(), buyer_role: c.buyer,
                       phone: c.phone.trim() || null, email: c.email.trim() || null, source_note: c.source.trim() } }
        : {}),
    };
  }

  async function save(organizationId?: string) {
    if (!valid || busy) return;
    const payload = body(organizationId);
    const digest = JSON.stringify(payload);
    if (attempt.current?.digest !== digest) attempt.current = { digest, key: newProspectCommandKey() };
    setBusy(true);
    setError(null);
    try {
      const result = (await logCall(payload, attempt.current.key)) as LogCallResult;
      setCandidates(null);
      onSaved(outcome!, result);
    } catch (err) {
      const env = envelopeOfError(err);
      if (env.code === "organization_ambiguous" && Array.isArray(env.details?.candidates)) {
        setCandidates(env.details.candidates as { organization_id: string; name: string }[]);
      } else {
        const r = prospectRefusal(err);
        setError(r?.code === "contact_blocked" ? "Ese correo está en Bajas; no se registra."
          : r?.status === 422 ? `Revisa los datos: ${r.message}`
          : r?.message ?? "No se pudo guardar. Intenta de nuevo.");
      }
    } finally {
      setBusy(false);
    }
  }

  const today = santiagoDay(now);
  // `datetime-local` speaks the browser's local time: «now» in that form is the earliest call-back.
  const minLocal = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const pastNextAt = nextAt !== "" && new Date(nextAt) <= now;
  const chosen = OUTCOMES.find((o) => o.key === outcome);
  const setQ = (key: string, part: "valor" | "nota", v: string) =>
    setQual((q) => ({ ...q, [key]: { valor: q[key]?.valor ?? "", nota: q[key]?.nota ?? "", [part]: v } }));

  return (
    <section aria-label="¿Cómo terminó la llamada?" className="space-y-4">
      <h3 className="text-[13px] font-semibold text-ink">¿Cómo terminó la llamada?</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {OUTCOMES.map((o) => {
          const on = outcome === o.key;
          const good = o.key === "interesado";
          return (
            <button key={o.key} type="button" aria-pressed={on} onClick={() => { setOutcome(o.key); setError(null); }}
              className={`min-h-11 rounded-md border px-3 text-[13px] font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                on ? (good ? "border-good bg-good text-white" : "border-brand-900 bg-brand-900 text-white")
                  : good ? "border-good/40 bg-good-bg text-good hover:border-good" : "border-line-strong bg-canvas-raised text-ink hover:border-brand-600"}`}>
              {o.label}
            </button>
          );
        })}
      </div>

      {chosen ? (
        <div key={chosen.key} className="crm-card-in space-y-3 rounded-lg border border-line bg-canvas-sunken/40 p-3">
          <p className="text-xs text-ink-muted">{chosen.note}</p>
          {outcome === "volver_llamar" ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-full sm:w-64">
                <Field label="¿Cuándo?">
                  <input type="datetime-local" required value={nextAt} min={minLocal} onChange={(e) => setNextAt(e.target.value)} className={INPUT} />
                </Field>
              </div>
              <Button className="min-h-11" onClick={() => setNextAt(`${addDays(today, 1)}T10:00`)}>Mañana 10:00</Button>
              <Button className="min-h-11" onClick={() => setNextAt(`${addDays(today, 7)}T10:00`)}>En 1 semana</Button>
              {pastNextAt ? <p role="alert" className="w-full text-xs text-bad">Esa hora ya pasó: elige una fecha futura.</p> : null}
            </div>
          ) : null}
          {outcome === "no_interesa" ? <RadioChips label="Motivo" required options={CALL_REASONS} value={reason} onChange={setReason} /> : null}
          {outcome === "interesado" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nombre"><input required className={INPUT} value={c.name} maxLength={200} autoComplete="off" onChange={(e) => setContact({ ...c, name: e.target.value })} /></Field>
              <Field label="Cargo"><input required className={INPUT} value={c.role} maxLength={200} autoComplete="off" onChange={(e) => setContact({ ...c, role: e.target.value })} /></Field>
              <Field label="Rol en la compra">
                <select required className={INPUT} value={c.buyer} onChange={(e) => setContact({ ...c, buyer: e.target.value })}>
                  <option value="">Elige…</option>
                  {BUYER_ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
              <Field label="¿De dónde salió el dato?"><input required className={INPUT} value={c.source} maxLength={300} onChange={(e) => setContact({ ...c, source: e.target.value })} /></Field>
              <Field label="Correo" hint="Correo o teléfono: al menos uno."><input type="email" spellCheck={false} className={INPUT} value={c.email} maxLength={320} autoComplete="off" onChange={(e) => setContact({ ...c, email: e.target.value })} /></Field>
              <Field label="Teléfono"><input type="tel" className={INPUT} value={c.phone} maxLength={60} autoComplete="off" placeholder="+56 9…" onChange={(e) => setContact({ ...c, phone: e.target.value })} /></Field>
            </div>
          ) : null}
          {asksQualification ? (
            <div className="space-y-3">
              <p className="text-xs font-medium text-ink">
                Calificación{outcome === "interesado" ? ": necesidad y quién decide son obligatorias" : " (si hablaste con quien usa o decide)"}
              </p>
              {QUALIFICATION_KEYS.map(([key, label]) => (
                <div key={key} className="grid gap-2 lg:grid-cols-[10rem_auto_minmax(0,1fr)] lg:items-center">
                  <span className="text-xs text-ink-muted">{label}</span>
                  <RadioChips label={label} options={QUALIFICATION_VALUES}
                    required={outcome === "interesado" && (key === "necesidad" || key === "quien_decide")} value={qual[key]?.valor ?? ""} onChange={(v) => setQ(key, "valor", v)} />
                  <input aria-label={`${label}: nota`} placeholder="Nota (opcional)" maxLength={300} className={INPUT}
                    value={qual[key]?.nota ?? ""} onChange={(e) => setQ(key, "nota", e.target.value)} />
                </div>
              ))}
            </div>
          ) : null}
          <Field label="Nota de la llamada" hint="Opcional. Sin nota se guarda el resultado.">
            <textarea value={note} maxLength={8000} rows={2} onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-md border border-line bg-canvas-raised px-3 py-2 text-[13px] text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600" />
          </Field>
        </div>
      ) : null}

      {candidates ? (
        <div role="group" aria-label="¿Cuál de estas instituciones es?" className="space-y-2 rounded-lg border border-warn/30 bg-warn-bg p-3">
          <p className="text-xs font-medium text-warn">¿Cuál de estas instituciones es?</p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((x) => (
              <Button key={x.organization_id} className="min-h-11" onClick={() => void save(x.organization_id)} disabled={busy}>{x.name}</Button>
            ))}
          </div>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-xs text-bad">{error}</p> : null}

      <div className="flex justify-end">
        <Button variant="primary" className="min-h-11 px-5 text-[13px]" disabled={!valid} busy={busy} busyLabel="Guardando…" onClick={() => void save()}>
          Guardar y siguiente
        </Button>
      </div>
    </section>
  );
}
