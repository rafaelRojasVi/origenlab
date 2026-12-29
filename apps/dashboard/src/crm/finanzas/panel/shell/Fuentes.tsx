/** One line under the section header: how fresh each source of the numbers is (SII read when; the bank balance typed when and by whom; «sin conectar» for what has no source). */
import { fmtDate } from "../../../ui";
import type { Fuente } from "../snapshot/types";

const CHILE = "America/Santiago";
const chileDia = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: CHILE }).format(d); // yyyy-mm-dd
// A moment (with a time) is shown in Chile's clock; a plain day is shown as is.
const dia = (iso: string) => fmtDate(iso.length > 10 ? chileDia(new Date(iso)) : iso);
const hora = (iso: string) => (iso.length > 10 ? ` a las ${new Intl.DateTimeFormat("es-CL", { timeZone: CHILE, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso))}` : "");

/** The words of one source, in plain Spanish. */
export function textoFuente(f: Fuente): string {
  if (f.estado === "leido" && f.leido_el) return `${f.nombre}: leído el ${dia(f.leido_el)}${hora(f.leido_el)}`;
  if (f.estado === "a_mano" && f.leido_el) return `${f.nombre}: anotado a mano el ${dia(f.leido_el)}${f.por ? ` por ${f.por}` : ""}`;
  if (f.estado === "sin_conectar") return `${f.nombre}: sin conectar`;
  return `${f.nombre}: ${f.clave === "banco" ? "nadie lo ha anotado" : "sin lectura"}`;
}

export function Fuentes({ fuentes }: { fuentes: Fuente[] | undefined }) {
  if (!fuentes?.length) return null;
  return (
    <ul aria-label="De cuándo son los datos" className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-ink-muted">
      {fuentes.map((f) => <li key={f.clave} className={f.estado === "sin_conectar" || f.estado === "sin_dato" || f.estado === "sin_lectura" ? "text-ink-faint" : undefined}>{textoFuente(f)}</li>)}
    </ul>
  );
}
