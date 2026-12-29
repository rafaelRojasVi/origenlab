/** One date in a small sheet (the day a client must pay, the day a payment is assumed): «Guardar» sends it; «Quitar el día» sends `null` when it may be empty. */
import { useState, type ReactNode } from "react";
import { Button } from "../../../ui";
import { FechaInput, useChequeoFechas } from "./FechaInput";
import { Campo, Hoja } from "./Hoja";

export function FechaSheet({ titulo, subtitulo, etiqueta, ayuda, valor, min, max, guardando, hoy, onSave, onClose, aviso }: {
  titulo: string; subtitulo?: string; etiqueta: string; ayuda?: string; valor: string | null; min?: string; max?: string; guardando: boolean;
  /** Today (ISO): a day far from it asks «¿Seguro?». */
  hoy: string;
  /** `null` clears the day (only offered when there is one). */
  onSave: (dia: string | null) => void; onClose: () => void; aviso?: ReactNode;
}) {
  const [dia, setDia] = useState(valor ?? "");
  const [error, setError] = useState<string | null>(null);
  const chequeo = useChequeoFechas();
  const enviar = () => {
    const mal = chequeo.problema();
    if (mal) return setError(mal);
    if (!dia) return setError("Escribe el día.");
    if ((min && dia < min) || (max && dia > max)) return setError(min && dia < min ? "Ese día es anterior al mínimo permitido." : "Ese día todavía no ha llegado.");
    setError(null);
    onSave(dia);
  };
  return (
    <Hoja titulo={titulo} subtitulo={subtitulo} onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label={etiqueta} htmlFor="f-dia" ayuda={ayuda}><FechaInput id="f-dia" label={etiqueta} value={dia} onChange={setDia} hoy={hoy} {...chequeo.fecha("f-dia")} /></Campo>
      {aviso}
      {valor ? <Button variant="quiet" onClick={() => onSave(null)} disabled={guardando}>Quitar el día</Button> : null}
    </Hoja>
  );
}
