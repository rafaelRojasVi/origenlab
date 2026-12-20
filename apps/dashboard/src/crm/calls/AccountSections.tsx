/**
 * «Cuenta» on the organisation page (canvas `Cuenta.dc.html`): who holds each buying role, what is
 * still missing, and what the latest qualified call learned. Read from the organisation's authoring
 * view (people with `buyer_roles`, call notes with `qualification`); the calls themselves show in
 * its notes.
 */
import type { NoteRow, OrgPersonRow } from "../authoring/crmAuthoringApi";
import { Section } from "../ui";
import { BUYER_ROLES, QUALIFICATION_KEYS, qualificationValueLabel } from "./callsApi";

export function AccountSections({ people, notes }: { people: OrgPersonRow[]; notes: NoteRow[] }) {
  const current = people.filter((p) => !p.valid_to);
  const holders = (role: string) => current.filter((p) => p.buyer_roles?.includes(role));
  const latest = notes
    .filter((n) => n.note_kind === "llamada" && n.status === "active" && n.is_latest && n.qualification)
    .sort((a, b) => (b.occurred_at ?? b.created_at).localeCompare(a.occurred_at ?? a.created_at))[0];
  return (
    <>
      <Section title="Personas y su rol">
        <ul aria-label="Personas y su rol" className="divide-y divide-line rounded-md border border-line">
          {BUYER_ROLES.map(([role, label]) => {
            const who = holders(role);
            return (
              <li key={role} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                <span className="w-40 shrink-0 text-ink-muted">{label}</span>
                {who.length ? (
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">
                    {who.map((p) => `${p.display_name}${p.role_title ? ` (${p.role_title})` : ""}`).join(", ")}
                  </span>
                ) : (
                  <span className="text-ink-faint">Falta</span>
                )}
              </li>
            );
          })}
        </ul>
        {holders("approver").length === 0 ? <p className="mt-1.5 text-xs text-warn">Falta quién decide la compra.</p> : null}
      </Section>
      <Section title="Calificación">
        {latest ? (
          <ul aria-label="Calificación" className="divide-y divide-line rounded-md border border-line">
            {QUALIFICATION_KEYS.map(([key, label]) => {
              const a = latest.qualification?.[key];
              return (
                <li key={key} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                  <span className="w-40 shrink-0 text-ink-muted">{label}</span>
                  <span className={a ? "font-medium text-ink" : "text-ink-faint"}>
                    {a ? `${qualificationValueLabel(a.valor)}${a.nota ? ` · ${a.nota}` : ""}` : "Sin respuesta"}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-ink-faint">Aún no hay una llamada con calificación.</p>
        )}
      </Section>
    </>
  );
}
