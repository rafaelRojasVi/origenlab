/** One date in a small sheet (the day a client must pay, the day a payment is assumed): «Guardar» sends it; «Quitar el día» sends `null` when it may be empty. */
import { useState, type ReactNode } from "react";
import { Button } from "../../../ui";
import { Campo, Hoja, INPUT } from "./Hoja";

export function FechaSheet({ titulo, subtitulo, etiqueta, ayuda, valor, min, max, guardando, onSave, onClose, aviso }: {
  titulo: string; subtitulo?: string; etiqueta: string; ayuda?: string; valor: string | null; min?: string; max?: string; guardando: boolean;
  /** `null` clears the day (only offered when there is one). */
  onSave: (dia: string | null) => void; onClose: () => void; aviso?: ReactNode;
}) {
  const [dia, setDia] = useState(valor ?? "");
  const [error, setError] = useState<string | null>(null);
  const enviar = () => {
    if (!dia) return setError("Escribe el día.");
    if ((min && dia < min) || (max && dia > max)) return setError(min && dia < min ? "Ese día es anterior al mínimo permitido." : "Ese día todavía no ha llegado.");
    setError(null);
    onSave(dia);
  };
  return (
    <Hoja titulo={titulo} subtitulo={subtitulo} onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label={etiqueta} htmlFor="f-dia" ayuda={ayuda}><input id="f-dia" type="date" min={min} max={max} value={dia} onChange={(e) => setDia(e.target.value)} className={INPUT} /></Campo>
      {aviso}
      {valor ? <Button variant="quiet" onClick={() => onSave(null)} disabled={guardando}>Quitar el día</Button> : null}
    </Hoja>
  );
}
