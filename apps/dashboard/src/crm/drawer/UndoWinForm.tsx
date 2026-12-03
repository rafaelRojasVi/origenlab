/** «Deshacer ganada» (admin only): the reason, then one command; the case goes back to where its win came from. */
import { useRef, useState, type FormEvent } from "react";
import { caseRefusalText, keyAfterFailure, newCaseCommandKey, undoCaseWin } from "../caseCommands";
import type { OpportunityCardData } from "../crmTypes";
import { Button, FormField, TextInput, toast } from "../ui";

export function UndoWinForm({ card, onCancel, onDone, onRefresh }: { card: OpportunityCardData; onCancel: () => void; onDone: () => void; onRefresh: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (typeof card.version !== "number") return;
    setBusy(true);
    setError(null);
    try {
      await undoCaseWin({ opportunity_id: card.opportunity_id, opportunity_version: card.version, note: reason.trim() }, key.current);
      toast("Ganada deshecha: el caso volvió a su etapa anterior.", "good");
      onDone();
    } catch (err) {
      key.current = keyAfterFailure(err, key.current);
      setError(caseRefusalText(err));
      onRefresh(); // a stale version must not be sent again; the reason stays typed
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex items-end gap-2 rounded-lg border border-line p-2" aria-label="Deshacer ganada">
      <div className="flex-1">
        <FormField label="Por qué se deshace" htmlFor="undo-win-reason" required>
          <TextInput id="undo-win-reason" value={reason} onChange={(v) => { setReason(v); setError(null); }} maxLength={500} />
        </FormField>
        {error ? <p role="alert" className="mt-1 text-xs text-bad">{error}</p> : null}
      </div>
      <Button type="submit" disabled={!reason.trim() || busy} busy={busy} busyLabel="Deshaciendo…">Deshacer ganada</Button>
      <Button type="button" variant="quiet" onClick={onCancel}>Cancelar</Button>
    </form>
  );
}
