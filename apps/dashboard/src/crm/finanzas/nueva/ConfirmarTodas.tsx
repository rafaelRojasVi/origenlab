/** «Confirmar todas»: the movements the signed-in person may confirm, reviewed in one list and confirmed one by one with their own access. */
import { useState } from "react";
import { Button, ConfirmDialog, fmtDate, toast } from "../../ui";
import { clp, transferTitle } from "./plataCalc";
import type { Transfer } from "./plataApi";

export function ConfirmarTodas({ rows, confirm }: { rows: Transfer[]; confirm: (t: Transfer) => Promise<string | null> }) {
  const [open, setOpen] = useState<Transfer[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (rows.length < 2 && !open) return null;

  const go = async (list: Transfer[]) => {
    setBusy(true);
    const failed: string[] = [];
    for (const t of list) {
      const err = await confirm(t);
      if (err) failed.push(`${transferTitle(t)} del ${fmtDate(t.date)}: ${err}`);
    }
    setBusy(false);
    setOpen(null);
    const ok = list.length - failed.length;
    const done = `${ok} confirmada${ok === 1 ? "" : "s"}.`;
    toast(failed.length ? `${done} No se pudo confirmar: ${failed.join("; ")}` : done, failed.length ? "bad" : "good");
  };

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(rows)}>Confirmar todas ({rows.length})</Button>
      {open ? (
        <ConfirmDialog title={`Confirmar ${open.length} movimientos`}
          lines={["Revisa cada uno: quedan confirmados con tu nombre.", ...open.map((t) => `${transferTitle(t)}, ${fmtDate(t.date)}, ${clp(t.amount_clp)}`)]}
          confirmLabel={`Confirmar ${open.length}`} busy={busy} onConfirm={() => void go(open)} onCancel={() => setOpen(null)} />
      ) : null}
    </>
  );
}
