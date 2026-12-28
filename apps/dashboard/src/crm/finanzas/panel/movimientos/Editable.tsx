/** A date or an amount edited in its own cell: click or Enter opens it, Enter saves, Escape cancels, leaving the cell saves. */
import { useEffect, useRef, useState } from "react";
import { FechaInput } from "../kit/FechaInput";
import { MontoInput } from "../kit/MontoInput";

export function Editable({ kind, valor, texto, ariaLabel, titulo, hoy, onSave }: { kind: "fecha" | "monto"; valor: string | number; texto: string; ariaLabel: string; titulo: string; /** Today (ISO), for the «¿Seguro?» check of a date. */ hoy: string; onSave: (v: string | number) => void }) {
  const [editando, setEditando] = useState(false);
  const [v, setV] = useState<string | number>(valor);
  const hecho = useRef(false);
  const confirmada = useRef(true); // a day far from today waits for its «Sí, es esa fecha» tick
  const caja = useRef<HTMLSpanElement>(null);
  const terminar = (guardar: boolean) => {
    if (hecho.current) return;
    if (guardar && kind === "fecha" && !confirmada.current) return; // keep the box open: the tick is still missing
    hecho.current = true;
    const td = caja.current?.closest("td");
    if (guardar && v !== valor && v !== "" && v !== 0) onSave(v);
    setEditando(false);
    requestAnimationFrame(() => (td?.isConnected ? td.querySelector<HTMLElement>("[data-editable]") : null)?.focus());
  };
  // The editor opens with the caret in it (keyboard users type at once; Enter and Escape reach it).
  useEffect(() => { if (editando) { const i = caja.current?.querySelector("input"); i?.focus(); i?.select(); } }, [editando]);
  if (!editando) {
    return (
      <button type="button" data-editable onClick={() => { hecho.current = false; setV(valor); setEditando(true); }} title={titulo} aria-label={ariaLabel}
        className="cursor-text rounded-sm border-b border-dashed border-ink-faint tabular-nums hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">{texto}</button>
    );
  }
  return (
    <span ref={caja} className="inline-flex" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); terminar(true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); terminar(false); } }}
      onBlur={(e) => { if (!caja.current?.contains(e.relatedTarget as Node | null)) terminar(true); }}>
      {kind === "fecha"
        ? <span className="inline-block w-32"><FechaInput id="mv-edit-fecha" label="Nueva fecha (Enter guarda, Escape cancela)" value={String(v)} onChange={setV} hoy={hoy} onConfirmada={(ok) => { confirmada.current = ok; }} /></span>
        : <MontoInput id="mv-edit-monto" label="Nuevo monto en pesos (Enter guarda, Escape cancela)" value={Number(v)} onChange={setV} />}
    </span>
  );
}
