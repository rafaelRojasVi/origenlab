/**
 * Plain Spanish for text the API writes for people who read books: no file paths, no bank ids, no «(copia local)».
 * `plano("… Archivo origenlab-sii/x.json ID TEF_123")` → `{ texto: "…", referencia: "TEF_123" }`; the bank reference is meant
 * for a folded detail only («Referencia del banco: …»), the path is dropped.
 */
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «2026-12-28» → «28 dic 2026»: a person never reads a date as year-month-day. */
const fechaLegible = (t: string) => t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, a, b, c) => (Number(b) >= 1 && Number(b) <= 12 ? `${Number(c)} ${MES[Number(b) - 1]} ${a}` : m));

export interface Plano { texto: string; referencia: string | null }

const RUTA = /\s*(?:Archivo|Fuente|Origen)?\s*:?\s*[\w.-]*origenlab[\w./-]*\.(?:json|csv|pdf|xlsx?|txt|py)\b\.?/gi;
const ARCHIVO_SUELTO = /\s*\bArchivo\s+[\w./-]+\.(?:json|csv|pdf|xlsx?|txt)\b\.?/gi;
const REFERENCIA = /\s*\bID\s+([A-Z][A-Z0-9_]{5,})\b\.?/;

export function plano(entrada: string | null | undefined): Plano {
  let t = String(entrada ?? "");
  const r = REFERENCIA.exec(t);
  t = t.replace(REFERENCIA, "").replace(RUTA, "").replace(ARCHIVO_SUELTO, "").replace(/\s*\(copia local\)/gi, "");
  t = t.replace(/\b(null|undefined)\b/g, "sin dato").replace(/\s{2,}/g, " ").replace(/\s+([.,;:])/g, "$1").trim();
  t = fechaLegible(t);
  return { texto: t, referencia: r ? r[1] : null };
}

/** Only the words, for a place that cannot show a reference. */
export const textoPlano = (t: string | null | undefined): string => plano(t).texto;
