/**
 * «Hoy»: what the open cases ask of an operator today, read from the pipeline cards. Pure — every
 * list here is computed in the browser from data the cards already carry, and nothing is stored.
 *
 * - **Te toca responder**: the client wrote after OrigenLab's last email on the case, and nobody has
 *   scheduled a task on the case since («No requiere respuesta», «En pausa»): a task set after the
 *   client's email is the operator's answer to it. A newer email from the client brings it back.
 * - **Seguimientos**: one list, coloured like a traffic light by the 3 · 7 · 10 · 15-day rhythm
 *   counted from OrigenLab's last touch (the quote, or a later email it sent — never a note):
 *   green from day 3 (correo corto), yellow from day 7 (llamada), yellow from day 10 (WhatsApp),
 *   red from day 15 (último correo). From day 45 the row suggests closing the case. A case whose
 *   «Seguimiento …» task (a reminder from «Recordarme…») is due today shows that day,
 *   whatever the count, and the task counts as done once OrigenLab writes on the thread on or after
 *   its day (no «Hecho» needed). A reminder for a later day keeps the case off the list until then.
 *   A case with any other open task is already planned and is left out, and so is an undecided
 *   case whose stage is only the historical import's trace («Decidir casos»).
 * - **Vencidas**: open tasks (not follow-ups, which carry their own red rhythm) at least 3 days
 *   overdue — one's own from day 3, anyone's from day 7 (owner decision 2026-10-10: a task
 *   nobody did for a week is everyone's), most overdue first. They leave «Otras tareas».
 * - **Otras tareas**: the open `crm.task` rows due by the end of today that are not follow-ups
 *   («Retomar: …», a call), overdue first.
 * - **Instituciones por confirmar**: the machine-proposed institutions of open cases.
 */
import type { HomeFilter } from "../api/authClient";
import { useAuthSession } from "../context/AuthSessionContext";
import { anyCallTouch, callTouch, conversation, lastTouch } from "./caseDisplay";
import type { OpenTask, OpportunityCardData } from "./crmTypes";
import { isMaskedAddress } from "./redaction";
import { localDaysBetween, pausedUntil, stageBasis, startOfLocalDay } from "./stage";

export type { HomeFilter } from "../api/authClient";

/** Hoy's only tender signal: one line per tender (open, not yet awarded) that closes tomorrow. */
export function tenderClosingLines<T extends { id: string; title: string }>(closing: readonly T[] | undefined): { id: string; text: string }[] {
  return (closing ?? []).map((t) => ({ id: t.id, text: `Licitación cierra mañana: ${t.title}` }));
}

/** Stages where no quote has been sent yet — the operator must still quote. */
const PRE_QUOTE_STAGES = new Set(["lead", "qualifying", "qualified"]);

const DAY_MS = 86_400_000;
const CLOSED = new Set(["won", "lost", "abandoned"]);

export function isOpenCase(card: OpportunityCardData): boolean {
  return !card.closed_at && !CLOSED.has(card.stage);
}

/** The end of `now`'s day in the browser's zone. */
export function endOfDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
}

export interface DueTask {
  card: OpportunityCardData;
  task: OpenTask;
  /** Whole days past due; 0 for today. */
  overdueDays: number;
}

/** «Seguimiento de 01239-26»: the task «Decidir casos» and «+1 semana» write for a follow-up. */
export function isFollowUpTask(task: OpenTask): boolean {
  return /^\s*seguimiento\b/i.test(task.title);
}

function dueToday(task: OpenTask, now: Date): number | null {
  const due = Date.parse(task.due_at);
  if (Number.isNaN(due) || due > endOfDay(now).getTime()) return null;
  return Math.max(0, localDaysBetween(due, now));
}

/**
 * Keeps every task, except an overdue one while the case's pause is still ahead: a task left from
 * before the pause is not due (owner 2026-11-19: cases paused until December showed «Seguimiento ·
 * hoy» from an October reminder). A task due today or later — someone called and set Friday —
 * still counts. The one pause rule for Hoy's lists (`tasksDue`, `overdueTasks`, `followUpsDue`)
 * and the próximo contacto (`nextContact`).
 */
export function livePauseFilter(card: OpportunityCardData, now: Date): (t: OpenTask) => boolean {
  if (pausedUntil(card, now) === null) return () => true;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return (t) => Date.parse(t.due_at) >= startOfToday;
}

/**
 * Open tasks due by tonight that are not follow-ups — those live in «Seguimientos». A paused case's
 * tasks from before its pause are not due (`livePauseFilter`); `overdueTasks` reads this list.
 */
export function tasksDue(cards: OpportunityCardData[], now: Date): DueTask[] {
  const out: DueTask[] = [];
  for (const card of cards) {
    if (!isOpenCase(card)) continue;
    const live = livePauseFilter(card, now);
    for (const task of card.open_tasks ?? []) {
      if (isFollowUpTask(task) || !live(task)) continue;
      const overdueDays = dueToday(task, now);
      if (overdueDays !== null) out.push({ card, task, overdueDays });
    }
  }
  return out.sort((a, b) => a.task.due_at.localeCompare(b.task.due_at));
}

/** Days overdue from which a task is «Vencida» for its owner, and from which it is for everyone. */
export const OVERDUE_OWN_DAYS = 3;
export const OVERDUE_ALL_DAYS = 7;

export interface OverdueTask extends DueTask {
  /** The task belongs to someone else and reached the week: shown to every profile. */
  escalated: boolean;
}

/**
 * Open non-follow-up tasks overdue by `OVERDUE_OWN_DAYS` or more that are `me`'s, plus anyone's
 * overdue by `OVERDUE_ALL_DAYS` or more. `me` is the profile's display name as the API labels
 * task owners; without one (an older session) only the escalated ones show. Most overdue first.
 */
export function overdueTasks(cards: OpportunityCardData[], now: Date, me: string | null): OverdueTask[] {
  const out: OverdueTask[] = [];
  for (const due of tasksDue(cards, now)) {
    if (due.overdueDays < OVERDUE_OWN_DAYS) continue;
    const mine = me !== null && due.task.owner === me;
    const escalated = due.overdueDays >= OVERDUE_ALL_DAYS;
    if (!mine && !escalated) continue;
    out.push({ ...due, escalated: escalated && !mine });
  }
  return out.sort((a, b) => b.overdueDays - a.overdueDays || a.task.due_at.localeCompare(b.task.due_at));
}

export interface Reply {
  card: OpportunityCardData;
  at: string;
  url: string | null;
  /** Other open cases whose newest client email is this same email (one Gmail thread, several quotes). */
  others: OpportunityCardData[];
}

export function repliesToAnswer(cards: OpportunityCardData[], now: Date): Reply[] {
  const out: Reply[] = [];
  for (const card of cards) {
    if (!isOpenCase(card) && !wroteAfterWinning(card)) continue;
    const conv = conversation(card, now);
    if (conv.kind !== "replied" || !conv.at) continue;
    // On a won case a task is refused, so «Atendido» leaves a note instead; on an open case only a
    // task answers («No requiere respuesta»): an internal note must never hide a client's email.
    if (answeredByTask(card, conv.at, now) || (wroteAfterWinning(card) && notedAfter(card, conv.at))) continue;
    // One email answering several cases (they share a thread) is one row naming them all.
    const same = conv.url ? out.find((r) => r.url === conv.url && r.at === conv.at) : undefined;
    if (same) same.others.push(card);
    else out.push({ card, at: conv.at, url: conv.url, others: [] });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * A won case is not over for the client: the payment, the delivery date, the invoice all arrive
 * on its thread. An email sent after the case was marked won is a reply to answer; one sent before
 * was already read when the case was won. A lost case's client writing back is a new request.
 */
export function wroteAfterWinning(card: OpportunityCardData): boolean {
  const inbound = card.last_contact?.inbound?.at ?? null;
  return card.stage === "won" && !!card.closed_at && !!inbound && Date.parse(inbound) > Date.parse(card.closed_at);
}

/**
 * The operator wrote a note on the case after the client's email at `at`: «Atendido» on a won
 * case, where a task is refused. The note is the answer the list needs; the next email from the
 * client puts the case back. `repliesToAnswer` consults it for won cases only.
 */
export function notedAfter(card: OpportunityCardData, at: string): boolean {
  const note = card.last_note?.created_at ?? null;
  return !!note && Date.parse(note) > Date.parse(at);
}

/**
 * The operator already decided what the client's email at `at` needs («gracias, le aviso» needs
 * nothing): a task on the case was scheduled after it. An older API sends no `created_at`; then a
 * case «En pausa» counts as decided.
 */
function answeredByTask(card: OpportunityCardData, at: string, now: Date): boolean {
  const open = card.open_tasks ?? [];
  if (open.some((t) => t.created_at && Date.parse(t.created_at) > Date.parse(at))) return true;
  return open.every((t) => !t.created_at) && pausedUntil(card, now) !== null;
}

export type Rhythm = "primero" | "segundo" | "tercero" | "cuarto";

/** The traffic light: green → yellow → yellow → red. Four steps, 3 · 7 · 10 · 15 days. */
export const RHYTHM: { key: Rhythm; label: string; from: number; hint: string; tone: "good" | "warn" | "bad" }[] = [
  { key: "primero",  label: "Primer seguimiento",   from: 3,  hint: "correo corto",                      tone: "good" },
  { key: "segundo",  label: "Segundo seguimiento",  from: 7,  hint: "llamada",                            tone: "warn" },
  { key: "tercero",  label: "Tercer seguimiento",   from: 10, hint: "WhatsApp",                           tone: "warn" },
  { key: "cuarto",   label: "Cuarto seguimiento",   from: 15, hint: "último correo con fecha límite",     tone: "bad"  },
];

/** Day count from which a silent case shows «cerrar con motivo» — only a suggestion, never auto-close. */
export const CLOSE_DAYS = 45;

export interface FollowUp {
  card: OpportunityCardData;
  /** Days since OrigenLab's last touch: the quote, or a later email it sent. */
  days: number;
  rhythm: Rhythm;
  /** The last touch was a follow-up email (or a call that reached the client), not the quote itself. */
  byEmail: boolean;
  /** The «Seguimiento …» task due today that put the case here, if one did. */
  task: DueTask | null;
  /**
   * Days since our last touch of any kind — the quote, our email, or any logged call (a voicemail
   * too): Hoy's «N d sin toque». `days` keeps the rhythm, where only a call that reached the client
   * counts.
   */
  touchDays: number;
  /** When that last touch was, or null when the case has none. */
  touchAt: string | null;
  /** Follow-ups OrigenLab already sent (`followUpsSent`); null from an older API, when the step falls back to the days. */
  sent: number | null;
  /** The closing email (step 4) went out with no answer: the case is not chased again — after
   *  `CLOSE_AFTER_DAYS` Hoy says to close it «Perdida · Sin respuesta». */
  close: boolean;
}

/** Who a follow-up goes to: the client our last email went to (`to_ref`), else the case's CRM person, else its address. */
function personKey(card: OpportunityCardData): string | null {
  const ref = card.last_contact?.outbound?.to_ref;
  if (ref) return `to:${ref}`;
  if (card.contact?.person_id) return `person:${card.contact.person_id}`;
  const addr = card.contact?.address?.trim().toLowerCase();
  return addr && !isMaskedAddress(addr) ? `addr:${addr}` : null;
}

/** Days the client gets to answer the closing email (step 4) before Hoy says to close the case (owner 2026-11-16). */
export const CLOSE_AFTER_DAYS = 14;

/**
 * How many follow-ups OrigenLab sent since the quote went out — or since the client last wrote,
 * which restarts the count: our emails on the case's threads after that moment, plus a call that
 * reached the client. This, not the days since the last email, is the rhythm's step (owner
 * 2026-11-23: four unanswered follow-ups showed «Seguimiento 1 de 3» because each one restarted
 * the day count). Null when the API does not send the case's emails (`sent_times`).
 */
export function followUpsSent(card: OpportunityCardData): number | null {
  const times = card.last_contact?.outbound?.sent_times;
  if (!times) return null;
  const sent = card.latest_revision?.sent_at ?? null;
  const inbound = card.last_contact?.inbound?.at ?? null;
  // The quote's own email is the sent moment itself (a minute of slack, as `lastTouch`).
  let from = sent ? Date.parse(sent) + 60_000 : Number.NEGATIVE_INFINITY;
  if (inbound && !Number.isNaN(Date.parse(inbound))) from = Math.max(from, Date.parse(inbound));
  let n = times.filter((t) => Date.parse(t) > from).length;
  const call = callTouch(card);
  if (call && Date.parse(call) > from) n += 1;
  return n;
}

/** The rhythm step for a number of follow-ups sent: the next one (1 to 4; the 4th is the closing email). */
export function stepForSent(sent: number): 1 | 2 | 3 | 4 {
  return Math.min(4, sent + 1) as 1 | 2 | 3 | 4;
}

/** «Seguimiento 2 de 3», «Último correo», or «Cerrar · sin respuesta» once the closing email had no answer. */
export function followUpStepLabel(step: 1 | 2 | 3 | 4, close = false): string {
  if (close) return "Cerrar · sin respuesta";
  return step < 4 ? `Seguimiento ${step} de 3` : "Último correo";
}

/**
 * `young`: also the cases touched less than three days ago (their first follow-up is still ahead) —
 * for projecting the next step, never for today's list.
 */
export function followUpsDue(cards: OpportunityCardData[], now: Date, { young = false }: { young?: boolean } = {}): FollowUp[] {
  const out: FollowUp[] = [];
  for (const card of cards) {
    if (!isOpenCase(card)) continue;
    const open = card.open_tasks ?? [];
    // OrigenLab's last touch after the quote: an email on the thread — a note is a reminder, not a
    // touch. One clock with the board's status line (`lastTouch`).
    const touch = lastTouch(card);
    // A call that reached the client is a touch too (owner ruling 2026-11-08): last contact is the
    // later of our last email and that call.
    const email = ourLastTouch(card);
    // The client's closing reply («gracias, te aviso», mail rule R18) restarts the rhythm, but only an
    // email (or a call) of ours marks a follow-up task done.
    const clock = touch.by === "settled" ? later(touch.at, email) : email;
    // A follow-up task is done once OrigenLab writes on the case on or after its day: nobody has
    // to press «Hecho» — the email the sync captures is the proof.
    // While the pause is ahead, an overdue reminder from before it is not due (`livePauseFilter`).
    const pausedAhead = pausedUntil(card, now) !== null;
    const live = livePauseFilter(card, now);
    const pending = open.filter((t) => !(isFollowUpTask(t) && followUpMet(t, email)) && live(t));
    // A case «Decidir casos» scheduled is decided, even if its stage still reads historical.
    const decided = open.some(isFollowUpTask);
    let task: DueTask | null = null;
    for (const t of [...pending].sort((a, b) => a.due_at.localeCompare(b.due_at))) {
      const overdueDays = isFollowUpTask(t) ? dueToday(t, now) : null;
      if (overdueDays !== null) {
        task = { card, task: t, overdueDays };
        break;
      }
    }
    // A paused case has no rhythm follow-up until its pause comes back.
    if (!task && pausedAhead) continue;
    if (!task && (pending.length > 0 || (!decided && stageBasis(card, now) === "historical_import"))) continue;
    const sent = card.latest_revision?.sent_at ?? null;
    if (!sent && !task) continue;
    if (!task && conversation(card, now).kind === "replied") continue;
    const byEmail = clock !== null;
    const touchAt = byEmail ? (clock as string) : sent;
    // Local calendar days (`localDaysBetween`), as Seguimiento and the board count them.
    const days = touchAt ? Math.max(0, localDaysBetween(Date.parse(touchAt), now)) : 0;
    // Day 3 first — a quote that went out today is not chased today — unless the operator asked
    // to be reminded today: a reminder they set is shown on its day.
    if (!task && days < RHYTHM[0].from && !young) continue;
    const sentCount = followUpsSent(card);
    // After the closing email nobody chases again: the case waits for an answer, then Hoy says to close it.
    const close = sentCount !== null && sentCount >= 4;
    if (!task && close && days < CLOSE_AFTER_DAYS && !young) continue;
    const rhythm = RHYTHM[(sentCount === null ? stepForDays(days) : stepForSent(sentCount)) - 1].key;
    const anyTouch = later(touchAt, anyCallTouch(card));
    const touchDays = anyTouch ? Math.max(0, localDaysBetween(Date.parse(anyTouch), now)) : days;
    out.push({ card, days, rhythm, byEmail, task, touchDays, touchAt: anyTouch, sent: sentCount, close });
  }
  return out.sort((a, b) => b.days - a.days);
}

// `callTouch` lives in caseDisplay.ts (stage.ts needs it for Silenciosas); re-exported here.
export { CALL_TOUCH_OUTCOMES, callTouch } from "./caseDisplay";

function later(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** OrigenLab's last touch after the quote that can meet a follow-up: our email, or a call that reached the client. */
export function ourLastTouch(card: OpportunityCardData): string | null {
  const touch = lastTouch(card);
  return later(touch.by === "us" ? touch.at : null, callTouch(card));
}

/**
 * A «Seguimiento …» task is met once OrigenLab touched the case on or after its day — and after the
 * reminder was set: the call logged with «Llamé» that sets «otra vez hoy (en 2 h)» is the reason for
 * the reminder, not the touch that meets it.
 */
function followUpMet(task: OpenTask, touch: string | null): boolean {
  if (touch === null) return false;
  const at = Date.parse(touch);
  if (task.created_at && at <= Date.parse(task.created_at)) return false;
  return at >= startOfLocalDay(Date.parse(task.due_at)).getTime();
}

/** The case's «Seguimiento …» reminders still pending, earliest first: one already met is done. */
export function pendingFollowUpTasks(card: OpportunityCardData): OpenTask[] {
  const touch = ourLastTouch(card);
  return (card.open_tasks ?? [])
    .filter((t) => isFollowUpTask(t) && !followUpMet(t, touch))
    .sort((a, b) => a.due_at.localeCompare(b.due_at));
}

/**
 * The rhythm step for a number of days since OrigenLab's last touch: 4 from `RHYTHM[3].from`
 * (15), 3 from `RHYTHM[2].from` (10), 2 from `RHYTHM[1].from` (7), else 1. Only for an older API
 * without the case's emails; otherwise the step is the follow-ups sent (`stepForSent`).
 */
export function stepForDays(days: number): 1 | 2 | 3 | 4 {
  return days >= RHYTHM[3].from ? 4 : days >= RHYTHM[2].from ? 3 : days >= RHYTHM[1].from ? 2 : 1;
}

/** The rhythm step a follow-up is on: the follow-ups already sent plus one (`stepForSent`). */
export function followUpStep(f: FollowUp): 1 | 2 | 3 | 4 {
  return (RHYTHM.findIndex((r) => r.key === f.rhythm) + 1) as 1 | 2 | 3 | 4;
}

export interface OrgToConfirm {
  organization_id: string;
  name: string;
  version: number | null;
  cases: OpportunityCardData[];
}

export function organizationsToConfirm(cards: OpportunityCardData[]): OrgToConfirm[] {
  const byId = new Map<string, OrgToConfirm>();
  for (const card of cards) {
    const org = card.organization;
    if (!isOpenCase(card) || !org || org.confirmation !== "machine_proposed") continue;
    const entry = byId.get(org.organization_id) ?? {
      organization_id: org.organization_id,
      name: org.name ?? "Sin nombre",
      version: typeof org.version === "number" ? org.version : null,
      cases: [],
    };
    entry.cases.push(card);
    byId.set(org.organization_id, entry);
  }
  return [...byId.values()].sort((a, b) => b.cases.length - a.cases.length || a.name.localeCompare(b.name, "es"));
}

export function historicalCount(cards: OpportunityCardData[], now: Date = new Date()): number {
  return cards.filter((c) => stageBasis(c, now) === "historical_import").length;
}

/* ────────────────────────────────────────────────────────── «Para ti» queue ── */

/** A follow-up stays on «Hoy» from day 3 until OrigenLab touches the case — an email or a call that
 *  reached the client restarts the clock — or shows when the operator's reminder is due today (or
 *  overdue). Owner 2026-11-13: showing it only on the exact day 3, 7, 10 or 15 hid every case nobody
 *  acted on that day (or whose day fell on a weekend) until the next step, and after day 15 for good. */
export function isFollowUpDueToday(f: FollowUp): boolean {
  if (f.task !== null) return true;
  if (f.close) return f.days >= CLOSE_AFTER_DAYS;
  return f.days >= RHYTHM[0].from;
}

/** Nobody chases a client on the weekend: a step that would fall on Saturday or Sunday waits for Monday. */
export function nextBusinessDay(d: Date): Date {
  const out = new Date(d);
  while (out.getDay() === 0 || out.getDay() === 6) out.setDate(out.getDate() + 1);
  return out;
}

export interface RhythmNext {
  /** The local day (00:00) of the follow-up: today when it is due, else the next step's day. */
  day: Date;
  /** The rhythm step on that day (1 from day 3 … 4 from day 15). */
  step: 1 | 2 | 3 | 4;
  /** Due today (Hoy lists it now), not a projection. */
  dueToday: boolean;
  /** Days since OrigenLab's last touch, as `FollowUp.days`. */
  days: number;
  /** The closing email had no answer: the day is when to close the case (`FollowUp.close`). */
  close: boolean;
}

/**
 * The follow-up rhythm's next day for one case: today when `followUpsDue` has it due (Hoy's
 * «Seguimientos»), else the day of the next step (3 · 7 · 10 · 15 days from our last touch; a
 * weekend day waits for Monday). Null when the case has no rhythm (no quote out, a reply to
 * answer, a pause ahead, another task planned) or is past the last step. Hoy's agenda and the
 * próximo contacto (`nextContact`) both read it, so Seguimiento never says «Sin fecha» for a case
 * Hoy and the Pipeline date (QA 2026-11-22).
 */
export function rhythmNext(card: OpportunityCardData, now: Date): RhythmNext | null {
  const f = followUpsDue([card], now, { young: true })[0];
  if (!f) return null;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (isFollowUpDueToday(f)) return { day: startOfToday, step: followUpStep(f), dueToday: true, days: f.days, close: f.close };
  const inDays = (n: number) => nextBusinessDay(new Date(startOfToday.getFullYear(), startOfToday.getMonth(), startOfToday.getDate() + n));
  if (f.close) return { day: inDays(CLOSE_AFTER_DAYS - f.days), step: 4, dueToday: false, days: f.days, close: true };
  // The next follow-up is due 3 days after our last touch; its step is the follow-ups sent so far.
  if (f.sent !== null) return { day: inDays(RHYTHM[0].from - f.days), step: followUpStep(f), dueToday: false, days: f.days, close: false };
  const next = RHYTHM.findIndex((r) => r.from > f.days);
  if (next < 0) return null;
  return { day: inDays(RHYTHM[next].from - f.days), step: (next + 1) as 1 | 2 | 3 | 4, dueToday: false, days: f.days, close: false };
}

/** A pre-quote open case with no sent quote: the operator must still write the quotation. */
export interface CotizarQueueItem {
  kind: "cotizar";
  opportunity_id: string;
  card: OpportunityCardData;
  /** Milliseconds since the first known contact (inbound email or case creation). */
  waitMs: number;
}
export interface ReplyQueueItem {
  kind: "reply";
  opportunity_id: string;
  card: OpportunityCardData;
  reply: Reply;
  /** Milliseconds since the client wrote; larger = waited longer. */
  waitMs: number;
}
export interface TaskQueueItem {
  kind: "task";
  opportunity_id: string;
  card: OpportunityCardData;
  due: DueTask | OverdueTask;
  waitMs: number;
}
export interface FollowUpQueueItem {
  kind: "followup";
  opportunity_id: string;
  card: OpportunityCardData;
  followUp: FollowUp;
  waitMs: number;
  /** Other cases due today for the same person: one message covers them all. */
  others: OpportunityCardData[];
}
/** An item in the unified «Para ti» queue; one per opportunity. */
export type QueueItem = CotizarQueueItem | ReplyQueueItem | TaskQueueItem | FollowUpQueueItem;

/**
 * Nothing sent yet: the case has no quote revision, or its newest is a draft (or in review) still
 * being written in the Cotizador. Such a case stays «por cotizar» until a quote goes out.
 */
export function awaitsQuote(card: OpportunityCardData): boolean {
  const r = card.latest_revision;
  return r === null || (r.origin === "authored" && (r.status === "draft" || r.status === "in_review"));
}

/**
 * «Cotizar»: an open case with no quote sent yet (pre-quote, or a first quote still in the
 * Cotizador), not paused and not blocked. Hoy's Cotizar section and the Pipeline's «Por cotizar»
 * view both read this.
 */
export function isCotizarCase(card: OpportunityCardData, now: Date): boolean {
  if (!isOpenCase(card)) return false;
  // A first quote still in the Cotizador is «Cotizar» at any stage: finishing it is the job.
  if (!PRE_QUOTE_STAGES.has(card.stage) && card.latest_revision === null) return false;
  if (!awaitsQuote(card)) return false;
  if (pausedUntil(card, now) !== null) return false;
  return !card.attention.some((a) => a.blocking);
}

/**
 * ONE merged list of what the operator needs to act on today, deduplicated by `opportunity_id`.
 * Priority per case: cotizar > reply > overdue task > due task > follow-up due today; shown in the
 * order Cotizar · Responder · Llamar (follow-ups) · Tareas.
 * Order (owner, 2026-10-15): oldest wait first in every section — the case that has been
 * waiting the longest is at the top within its section.
 * Forwarded requests are excluded: they have no case yet and are appended in `TodayBody`.
 */
export function buildParaTiQueue(items: OpportunityCardData[], now: Date, me: string | null): QueueItem[] {
  const queue = new Map<string, QueueItem>();

  // 0. Cotizar — open pre-quote cases with no sent quote, not paused, not blocked.
  //    Cotizar takes priority over Responder: a new request that still needs a quote goes here.
  for (const card of items) {
    if (!isCotizarCase(card, now)) continue;
    const id = card.opportunity_id;
    const startAt = card.last_contact?.inbound?.at ?? card.created_at ?? null;
    const waitMs = startAt ? Math.max(0, now.getTime() - Date.parse(startAt)) : 0;
    queue.set(id, { kind: "cotizar", opportunity_id: id, card, waitMs });
  }

  // 1. Replies — a client is waiting. One email that answers several cases is one row: the other
  // cases it names («También en…») take no row of their own below.
  const answered = new Set<string>();
  for (const reply of repliesToAnswer(items, now)) {
    const id = reply.card.opportunity_id;
    if (queue.has(id)) continue; // cotizar takes priority
    for (const other of reply.others) answered.add(other.opportunity_id);
    queue.set(id, {
      kind: "reply",
      opportunity_id: id,
      card: reply.card,
      reply,
      waitMs: now.getTime() - Date.parse(reply.at),
    });
  }

  // 2. Tasks — overdue first, then due today; skip if the case already has a cotizar/reply
  const overdueList = overdueTasks(items, now, me);
  const overdueIds = new Set(overdueList.map((o) => o.task.task_id));
  const taskList = tasksDue(items, now).filter((t) => !overdueIds.has(t.task.task_id));
  for (const due of [...overdueList, ...taskList]) {
    const id = due.card.opportunity_id;
    if (queue.has(id) || answered.has(id)) continue;
    const waitMs = Math.max(0, now.getTime() - Date.parse(due.task.due_at));
    queue.set(id, { kind: "task", opportunity_id: id, card: due.card, due, waitMs });
  }

  // 3. Follow-ups due: from day 3 until OrigenLab touches the case, or an operator reminder due today.
  // Two cases for the same person are one row naming both (audit 2026-11-23: one person got two
  // follow-ups the same day); the row with the longest silence (`followUpsDue` order) leads.
  const byContact = new Map<string, FollowUpQueueItem>();
  for (const f of followUpsDue(items, now).filter(isFollowUpDueToday)) {
    const id = f.card.opportunity_id;
    if (queue.has(id) || answered.has(id)) continue;
    const who = personKey(f.card);
    const lead = who ? byContact.get(who) : undefined;
    if (lead) {
      lead.others.push(f.card);
      continue;
    }
    const item: FollowUpQueueItem = { kind: "followup", opportunity_id: id, card: f.card, followUp: f, others: [],
      waitMs: f.touchAt ? Math.max(0, now.getTime() - Date.parse(f.touchAt)) : f.touchDays * DAY_MS };
    if (who) byContact.set(who, item);
    queue.set(id, item);
  }

  // Display order (owner, 2026-11-10 Hoy v3): Responder · Cotizar · Seguimiento · Tareas;
  // forwarded requests («Decidir») come last in `TodayBody`. The dedupe priority above does not change.
  const RANK: Record<QueueItem["kind"], number> = { reply: 0, cotizar: 1, followup: 2, task: 3 };
  // Within every section: oldest wait first (largest waitMs first).
  return [...queue.values()].sort((a, b) =>
    RANK[a.kind] - RANK[b.kind] || b.waitMs - a.waitMs);
}

/* ─────────────────────────────────────────────────────── per-profile view ── */

/**
 * The sections each «Hoy» view shows; «decidir» is the forwarded requests and «licitacion» the
 * «Licitación cierra mañana» lines (preparing an offer is quoting work).
 */
export const HOME_FILTER_KINDS: Record<HomeFilter, ReadonlySet<QueueItem["kind"] | "decidir" | "licitacion">> = {
  todo: new Set(["cotizar", "reply", "followup", "task", "decidir", "licitacion"]),
  llamadas: new Set(["followup", "task"]),
  cotizar: new Set(["cotizar", "reply", "task", "decidir", "licitacion"]),
  // The caller's profile lands on «Llamadas» (`PROFILE_LANDING`); its Hoy is the calls one.
  prospectar: new Set(["followup", "task"]),
};

/** The queue as a profile's view shows it: only the sections that view holds, order kept. */
export function filterQueue(q: QueueItem[], f: HomeFilter): QueueItem[] {
  const kinds = HOME_FILTER_KINDS[f] ?? HOME_FILTER_KINDS.todo;
  return q.filter((item) => kinds.has(item.kind));
}

/**
 * Short hint for an overdue «Retomar: estado» task row — a one-line nudge for what to ask.
 * Returns null when the title is not a «Retomar:» task or no mapping is known.
 * Pure and tested; no API calls.
 */
export function retakeHint(title: string): string | null {
  const state = /^[Rr]etomar[:\s]+(.+)$/i.exec(title.trim())?.[1]?.toLowerCase().trim() ?? null;
  if (!state) return null;
  if (/evalua/.test(state)) return "preguntar si ya decidieron";
  if (/fondo|presupuesto/.test(state)) return "preguntar si llegó el fondo";
  if (/aprobac/.test(state)) return "preguntar si lo aprobaron";
  if (/reuni/.test(state)) return "confirmar si aceptan reunirse";
  if (/revisa/.test(state)) return "preguntar si revisaron la propuesta";
  return null;
}

/** The view the signed-in profile opens «Hoy» on; no profile, none set or an unknown one is «todo». */
export function useHomeFilter(): HomeFilter {
  const { session } = useAuthSession();
  const f = session.kind === "signed_in" ? session.profile?.homeFilter : null;
  return f && Object.prototype.hasOwnProperty.call(HOME_FILTER_KINDS, f) ? f : "todo";
}


/**
 * «Atascados» (owner 2026-11-25): cases where a rule should have moved something and did not — the
 * API names it (`stuck_*` attention codes) on every read. Open cases only, each with its reasons.
 */
export function stuckCases(items: OpportunityCardData[]): { card: OpportunityCardData; reasons: string[] }[] {
  return items
    .filter(isOpenCase)
    .map((card) => ({
      card,
      reasons: card.attention.filter((a) => a.code.startsWith("stuck_")).map((a) => a.label.replace(/^Atascado:\s*/, "")),
    }))
    .filter((s) => s.reasons.length > 0);
}
