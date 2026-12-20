/**
 * NoteList + NoteForm — reusable for person, organization and opportunity subjects.
 */
import { useRef, useState } from "react";
import { useAuthSession } from "../../context/AuthSessionContext";
import {
  Badge,
  Button,
  ConfirmDialog,
  FormField,
  Section,
  TextareaInput,
  fmtDate,
  fmtDateTime,
  toast,
} from "../ui";
import {
  addNote,
  archiveNote,
  newIdempotencyKey,
  refusalOf,
  reviseNote,
  type NoteRow,
} from "./crmAuthoringApi";
import { isAdmin } from "./authoring";
import { callOutcomeLabel } from "../callOutcome";
import { CALL_REASONS } from "../calls/callsApi";

interface NoteListProps {
  notes: NoteRow[];
  subjectKind: "person" | "organization" | "opportunity";
  subjectId: string;
  mayAuthor: boolean;
  onRefresh: () => void;
}

export function NoteList({ notes, subjectKind, subjectId, mayAuthor, onRefresh }: NoteListProps) {
  const { session } = useAuthSession();
  const myId = session.kind === "signed_in" ? session.operator.operatorId : null;
  const admin = isAdmin(session);
  const [adding, setAdding] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<Set<string>>(new Set());

  // Group notes by root_note_id to get revision chains.
  const byRoot = new Map<string, NoteRow[]>();
  for (const n of notes) {
    const key = n.root_note_id;
    const arr = byRoot.get(key) ?? [];
    arr.push(n);
    byRoot.set(key, arr);
  }
  // Latest revision of each chain (is_latest === true).
  const latestNotes = notes.filter((n) => n.is_latest);

  function toggleHistory(rootId: string) {
    setHistoryOpen((prev) => {
      const next = new Set(prev);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });
  }

  const archiveTarget = archiveId ? notes.find((n) => n.id === archiveId) ?? null : null;

  return (
    <Section
      title={`Notas (${latestNotes.length})`}
      aside={
        mayAuthor ? (
          <Button onClick={() => setAdding(true)}>Agregar nota</Button>
        ) : null
      }
    >
      {adding && (
        <NoteForm
          mode="add"
          subjectKind={subjectKind}
          subjectId={subjectId}
          onDone={() => { setAdding(false); onRefresh(); }}
          onCancel={() => setAdding(false)}
        />
      )}
      {latestNotes.length === 0 && !adding ? (
        <p className="text-xs text-ink-faint">Sin notas.</p>
      ) : (
        <ul className="space-y-2">
          {latestNotes.map((n) => {
            const chain = byRoot.get(n.root_note_id) ?? [n];
            const showHistory = historyOpen.has(n.root_note_id);
            const canEdit = mayAuthor && n.status === "active";
            const canArchive = n.status === "active" && (admin || myId === n.author_operator_id);
            return (
              <li
                key={n.id}
                className={`rounded-md border p-3 text-xs ${n.status === "archived" ? "border-line bg-canvas-sunken/60 opacity-60" : "border-line bg-canvas-raised"}`}
              >
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">{n.author_name}</p>
                    {n.note_kind === "llamada" ? (
                      // A call shows when it happened; one logged later says when it was written down.
                      <p
                        className="text-[11px] text-ink-faint"
                        title={n.occurred_at ? `Registrada el ${fmtDateTime(n.created_at)}` : undefined}
                        data-testid="note-time"
                      >
                        {fmtDateTime(n.occurred_at ?? n.created_at)}
                      </p>
                    ) : (
                      <p className="text-[11px] text-ink-faint">{fmtDate(n.created_at)}</p>
                    )}
                  </div>
                  {n.note_kind === "llamada" ? (
                    <Badge tone="brand" glyph={false}>
                      {`Llamada · ${callOutcomeLabel(n.call_outcome ?? "")}`}
                    </Badge>
                  ) : null}
                  {n.status === "archived" ? <Badge tone="neutral">Archivada</Badge> : null}
                  {n.revision_no > 1 ? (
                    <Badge tone="info" glyph={false}>
                      Rev {n.revision_no}
                    </Badge>
                  ) : null}
                </div>
                {editId === n.id ? (
                  <NoteForm
                    mode="revise"
                    noteId={n.id}
                    expectedVersion={n.version}
                    initialBody={n.body}
                    onDone={() => { setEditId(null); onRefresh(); }}
                    onCancel={() => setEditId(null)}
                  />
                ) : (
                  <>
                    <p className="mt-2 whitespace-pre-wrap break-words text-ink">{n.body}</p>
                    {n.note_kind === "llamada" && n.call_next_step ? (
                      <p className="mt-1 whitespace-pre-wrap break-words text-ink-muted">
                        <span className="font-medium">Siguiente paso:</span> {n.call_next_step}
                      </p>
                    ) : null}
                    {n.note_kind === "llamada" && n.call_next_at ? (
                      <p className="mt-1 text-ink-muted"><span className="font-medium">Volver a llamar:</span> {fmtDateTime(n.call_next_at)}</p>
                    ) : null}
                    {n.note_kind === "llamada" && n.call_reason ? (
                      <p className="mt-1 text-ink-muted"><span className="font-medium">Motivo:</span> {CALL_REASONS.find(([k]) => k === n.call_reason)?.[1] ?? "Otro"}</p>
                    ) : null}
                  </>
                )}
                {error && archiveId === n.id ? <p className="mt-1 text-[11px] text-bad">{error}</p> : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  {canEdit && editId !== n.id ? (
                    <button
                      type="button"
                      onClick={() => setEditId(n.id)}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      Editar
                    </button>
                  ) : null}
                  {canArchive ? (
                    <button
                      type="button"
                      onClick={() => { setArchiveId(n.id); setError(null); }}
                      className="text-[11px] font-medium text-bad hover:underline"
                    >
                      Archivar
                    </button>
                  ) : null}
                  {chain.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => toggleHistory(n.root_note_id)}
                      className="text-[11px] text-ink-faint hover:text-ink"
                    >
                      {showHistory ? "Ocultar historial" : `Historial (${chain.length} versiones)`}
                    </button>
                  ) : null}
                </div>
                {showHistory && chain.length > 1 ? (
                  <ul className="mt-2 border-t border-line/70 pt-2 space-y-2">
                    {chain
                      .filter((r) => r.id !== n.id)
                      .sort((a, b) => b.revision_no - a.revision_no)
                      .map((r) => (
                        <li key={r.id} className="text-[11px] text-ink-muted">
                          <span className="font-medium">Rev {r.revision_no}</span> — {fmtDate(r.created_at)}
                          <p className="mt-0.5 whitespace-pre-wrap break-words opacity-70">{r.body}</p>
                        </li>
                      ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {archiveTarget ? (
        <ConfirmDialog
          title="Archivar nota"
          lines={[
            `Se archivará la nota escrita por ${archiveTarget.author_name}.`,
            "La nota original se conserva; sólo se marca como archivada.",
          ]}
          requireReason
          reasonLabel="Motivo del archivo"
          confirmLabel="Archivar nota"
          error={error}
          busy={archiving}
          onCancel={() => { setArchiveId(null); setError(null); }}
          onConfirm={async (reason) => {
            if (archiving) return;
            setArchiving(true);
            try {
              await archiveNote({ note_id: archiveTarget.id, expected_version: archiveTarget.version, note: reason });
              setArchiveId(null);
              setError(null);
              toast("Nota archivada.");
              onRefresh();
            } catch (err) {
              const r = refusalOf(err);
              setError(r ? `${r.code}: ${r.message}` : String(err));
            } finally {
              setArchiving(false);
            }
          }}
        />
      ) : null}
    </Section>
  );
}

interface NoteFormAddProps {
  mode: "add";
  subjectKind: "person" | "organization" | "opportunity";
  subjectId: string;
  onDone: () => void;
  onCancel: () => void;
}

interface NoteFormReviseProps {
  mode: "revise";
  noteId: string;
  expectedVersion: number;
  initialBody?: string;
  onDone: () => void;
  onCancel: () => void;
}

type NoteFormProps = NoteFormAddProps | NoteFormReviseProps;

export function NoteForm(props: NoteFormProps) {
  const [body, setBody] = useState(props.mode === "revise" ? (props.initialBody ?? "") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef(newIdempotencyKey());

  async function submit() {
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (props.mode === "add") {
        await addNote(
          { subject_kind: props.subjectKind, subject_id: props.subjectId, body: body.trim() },
          idempotencyKeyRef.current,
        );
      } else {
        await reviseNote(
          { note_id: props.noteId, expected_version: props.expectedVersion, body: body.trim() },
          idempotencyKeyRef.current,
        );
      }
      toast(props.mode === "add" ? "Nota agregada." : "Revisión de la nota guardada.");
      props.onDone();
    } catch (err) {
      const r = refusalOf(err);
      if (r?.code === "stale_version") {
        setError("Otro operador modificó este registro; recarga y vuelve a intentar.");
      } else {
        setError(r ? `${r.code}: ${r.message}` : String(err));
      }
      // Keep the same key so a retry replays.
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-2 rounded-md border border-brand-600/20 bg-canvas-sunken/60 p-3">
      <FormField
        label={props.mode === "add" ? "Nueva nota" : "Editar nota (crea una revisión; el original se conserva)"}
        required
      >
        <TextareaInput
          value={body}
          onChange={setBody}
          placeholder="Escribe la nota…"
          maxLength={8000}
          rows={4}
          disabled={busy}
        />
      </FormField>
      {body.length > 7500 ? (
        <p className="text-[11px] text-warn">{body.length}/8000 caracteres</p>
      ) : null}
      {error ? <p className="text-[11px] text-bad">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void submit()} disabled={!body.trim()} busy={busy} busyLabel="Guardando…">
          {props.mode === "add" ? "Agregar" : "Guardar revisión"}
        </Button>
        <Button onClick={props.onCancel} disabled={busy}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
