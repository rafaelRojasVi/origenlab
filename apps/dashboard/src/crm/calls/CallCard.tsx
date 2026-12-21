/**
 * The organisation being called (canvas `Main.dc.html`): its name, segment and place, the phone as a
 * `tel:` link with where it was read (or «verificar» when nobody knows), what we know about it, the
 * last call, and the segment's script.
 */
import { crmHash } from "../crmRoute";
import { callOutcomeLabel } from "../callOutcome";
import { Badge, fmtDateTime } from "../ui";
import { FIT_LABEL, phoneSourceLabel, segmentLabel, type QueueItem } from "./callsApi";
import { scriptFor } from "./callScripts";

/** `mayCall`: sales or admin; a viewer reads the (masked) phone as text, with no `tel:` link. */
export function CallCard({ item, mayCall }: { item: QueueItem; mayCall: boolean }) {
  const source = phoneSourceLabel(item.phone_source);
  const script = scriptFor(item.segment);
  return (
    <article data-testid="call-card" className="space-y-4">
      <header className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[19px] font-semibold tracking-tight text-ink [text-wrap:balance]">{item.name}</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            {segmentLabel(item.segment)}
            {item.place ? `, ${item.place}` : ""}
            {item.organization_id ? (
              <>
                {" · "}
                <a href={crmHash("organizaciones", item.organization_id)} className="font-medium text-accent underline-offset-2 hover:underline">
                  ver cuenta
                </a>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          {mayCall ? <a href={`tel:${item.phone}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-brand-700 px-4 text-[15px] font-semibold tabular-nums text-white transition-[background-color,transform] duration-150 hover:bg-brand-900 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
            <span aria-hidden="true">☎</span>
            Llamar {item.phone}
          </a> : <span className="text-[15px] font-semibold tabular-nums text-ink">{item.phone}</span>}
          <span className={`rounded-full px-2 py-px text-[11px] font-medium ${source.verify ? "bg-warn-bg text-warn" : "bg-good-bg text-good"}`}>
            {source.href ? (
              <>Fuente: <a href={source.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{source.text}</a></>
            ) : (
              `Fuente: ${source.text}`
            )}
          </span>
        </div>
      </header>

      <div className="flex flex-wrap gap-1.5">
        {item.is_lab ? <Badge tone="brand" glyph={false}>Laboratorio</Badge> : null}
        {item.fit ? <Badge tone={item.fit === "alta" ? "good" : "neutral"} glyph={false}>{FIT_LABEL[item.fit]}</Badge> : null}
        {item.reason ? <Badge glyph={false}>{item.reason}</Badge> : null}
        <Badge tone={item.last_call ? "info" : "neutral"} glyph={false}>
          {item.last_call ? `Última llamada: ${callOutcomeLabel(item.last_call.outcome)}, ${fmtDateTime(item.last_call.at)}` : "Nunca contactado"}
        </Badge>
      </div>

      <section aria-label="Guion" className="rounded-lg border border-line bg-canvas-sunken/40 p-3">
        <h3 className="text-xs font-semibold text-ink">Guion · {segmentLabel(item.segment)}</h3>
        <p className="mt-1.5 max-w-[70ch] text-[13px] leading-relaxed text-ink">{script.opening}</p>
        <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-[13px] text-ink-muted">
          {script.questions.map((q) => <li key={q}>{q}</li>)}
        </ol>
        <p className="mt-2 text-xs text-ink-faint">{script.close}</p>
      </section>
    </article>
  );
}
