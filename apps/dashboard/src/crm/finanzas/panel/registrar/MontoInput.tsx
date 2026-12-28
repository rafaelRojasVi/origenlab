/**
 * The ONE money box of «Finanzas (nuevo)». Shows thousands separators as you type («1.190.000») without moving the caret,
 * reads what was typed with `leerMonto` (so «12,5» and «1.5» are refused out loud, never guessed) and tells the form through
 * `onChange(valor)` (0 while empty or wrong) and `onError(mensaje)`.
 */
import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatoMonto, leerMonto, type MontoOpciones } from "./monto";

export { formatoMonto as conPuntos } from "./monto";
const digitosAntes = (s: string, hasta: number) => (s.slice(0, hasta).match(/\d/g) ?? []).length;

/** Digits only → grouped («1500000» → «1.500.000»); in a decimal box keeps the comma and what follows it. */
function agrupar(raw: string, decimales: number): string {
  const [e, d] = decimales ? raw.split(",") : [raw];
  const dig = e.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const grupos = dig.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return d === undefined ? grupos : `${grupos},${d.replace(/\D/g, "")}`;
}
/** What the last keystroke (or paste) put into the text. */
function insertado(raw: string, antes: string): string {
  let i = 0; while (i < raw.length && i < antes.length && raw[i] === antes[i]) i++;
  let j = 0; while (j < raw.length - i && j < antes.length - i && raw[raw.length - 1 - j] === antes[antes.length - 1 - j]) j++;
  return raw.slice(i, raw.length - j);
}

export function MontoInput({ id, value, onChange, label, describedBy, invalid, moneda = "$", decimales = 0, negativo, cero, ceroSignifica, onError, sinMensaje }: {
  id: string; value: number; onChange: (n: number) => void; label: string; describedBy?: string; invalid?: boolean;
  /** «$» (default), «US$» or «€»: dollars and euros take two decimals (`decimales={2}`). */
  moneda?: string; decimales?: 0 | 2; negativo?: boolean;
  /** Zero is allowed; `ceroSignifica` is what it does, said before saving («Con 0 se quita la estimación»). */
  cero?: boolean; ceroSignifica?: string;
  /** The reading problem as typed (null when fine); the box also shows it under itself unless `sinMensaje`. */
  onError?: (mensaje: string | null) => void; sinMensaje?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const opciones: MontoOpciones = { decimales, negativo, cero: cero || !!ceroSignifica };
  const [texto, setTexto] = useState(formatoMonto(value, decimales));
  const [error, setError] = useState<string | null>(null);
  const antes = useRef(-1); // digits before the caret, to put it back after the text is regrouped
  const hint = useId();
  // The parent changed the value (a prefill, «Corregir», a reset): show it, unless the text already says that.
  if (value !== (leerMonto(texto, opciones).valor ?? 0)) { setTexto(formatoMonto(value, decimales)); if (error) setError(null); }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || document.activeElement !== el || antes.current < 0) return;
    let n = 0; let pos = 0;
    for (let i = 0; i < el.value.length && n < antes.current; i++) if (/\d/.test(el.value[i])) { n++; pos = i + 1; }
    el.setSelectionRange(pos, pos);
    antes.current = -1;
  });
  const cambiar = (raw: string, caret: number) => {
    // A separator, sign, symbol or letter in what was typed means «read exactly this»; only digits means «regroup».
    // After a refusal the next keys keep being read as typed (so «1.5» + «00» can become «1.500»), except when the refusal was only «too many digits».
    const estricto = /\D/.test(insertado(raw, texto)) || (!!error && !error.includes("demasiados") && /\D/.test(raw));
    const candidato = estricto ? raw : agrupar(raw, decimales);
    const r = leerMonto(candidato, opciones);
    const nuevo = r.vacio ? "" : r.error ? candidato : r.texto;
    antes.current = nuevo === raw ? -1 : digitosAntes(raw, caret); // only a regrouped text needs the caret put back
    setTexto(nuevo);
    setError(r.error);
    onError?.(r.error);
    onChange(r.valor ?? 0);
  };
  const msg = error ?? (ceroSignifica && texto.trim() === "0" ? ceroSignifica : null);
  return (
    <span className="inline-flex flex-col gap-1">
      <span className="inline-flex items-center gap-1 font-semibold text-ink">
        <span aria-hidden="true">{moneda}</span>
        <input ref={ref} id={id} inputMode={decimales ? "decimal" : "numeric"} autoComplete="off" aria-label={label} aria-describedby={[describedBy, msg ? hint : ""].filter(Boolean).join(" ") || undefined}
          aria-invalid={invalid || !!error || undefined} placeholder="0" value={texto}
          onChange={(e) => cambiar(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          className={`h-11 w-40 min-w-0 rounded-md border bg-canvas-raised px-2.5 text-right text-[14px] tabular-nums text-ink focus:outline-none focus:ring-1 focus:ring-brand-600 ${error || invalid ? "border-bad focus:border-bad" : "border-line-strong focus:border-brand-600"}`} />
      </span>
      {msg && !sinMensaje ? <span id={hint} role={error ? "alert" : "status"} className={`max-w-64 text-xs font-normal ${error ? "text-bad" : "text-warn"}`}>{msg}</span> : null}
    </span>
  );
}
