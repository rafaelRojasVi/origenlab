/**
 * The ONE reading of a typed amount for every form of «Finanzas (nuevo)». Chilean conventions: «.» separates thousands, «,» is
 * the decimal comma. Pesos are whole numbers; dollars and euros take two decimals. Anything that could be read two ways is
 * refused with a plain sentence, never guessed (12,5 is not 125 and 1.5 is not 15).
 */
export interface MontoOpciones { /** 0 for pesos (default), 2 for dollars and euros. */ decimales?: 0 | 2; /** A minus sign is allowed (almost never). */ negativo?: boolean; /** Zero is a valid answer (it means «quitar»). */ cero?: boolean }
export interface MontoLeido { valor: number | null; /** The text as it should look (thousands separators). */ texto: string; error: string | null; vacio: boolean }

const grupos = (digitos: string): string => digitos.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
export const MAX_DIGITOS = 12;
export const AMBIGUO = "¿Quisiste decir 1.500 o 15? Escribe el monto completo";

export function leerMonto(entrada: string, o: MontoOpciones = {}): MontoLeido {
  const dec = o.decimales ?? 0;
  const mal = (error: string, texto = entrada): MontoLeido => ({ valor: null, texto, error, vacio: false });
  // «$», «CLP», «USD», «US$», «EUR», «€» and every kind of space are noise from a paste.
  let s = entrada.replace(/[\s\u00a0]+/g, "").replace(/clp|usd|us\$|eur|€|\$/gi, "");
  if (s === "") return { valor: null, texto: "", error: null, vacio: true };
  const menos = /^[-−–]/.test(s);
  if (menos) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) return mal("Escribe solo números, por ejemplo 1.500.000");
  if (menos && !o.negativo) return mal("El monto va sin signo; para una salida elige el tipo de movimiento");
  const [entero, ...resto] = s.split(",");
  if (resto.length > 1) return mal("Usa una sola coma para los decimales");
  const decimales = resto[0];
  if (entero.replace(/\D/g, "").length + (decimales?.length ?? 0) > MAX_DIGITOS) return mal(`El monto tiene demasiados dígitos (máximo ${MAX_DIGITOS})`);
  let parteEntera: string;
  let parteDec = decimales;
  if (decimales !== undefined && dec === 0) return mal("Los pesos no llevan decimales");
  if (/^\d+$/.test(entero) || /^\d{1,3}(\.\d{3})+$/.test(entero)) parteEntera = entero.replace(/\./g, "");
  else if (dec === 2 && decimales === undefined && /^\d+\.\d{1,2}$/.test(entero)) [parteEntera, parteDec] = entero.split("."); // «5776.91»
  else return mal(AMBIGUO);
  if (parteDec !== undefined && parteDec.length > dec) return mal("Máximo dos decimales");
  const texto = `${parteEntera === "" ? "0" : grupos(String(Number(parteEntera)))}${parteDec !== undefined ? `,${parteDec}` : ""}`;
  const valor = Number(`${parteEntera}${parteDec ? `.${parteDec}` : ""}`) * (menos ? -1 : 1);
  if (valor === 0 && !o.cero) return mal("El monto debe ser mayor que cero", texto);
  return { valor, texto: menos ? `-${texto}` : texto, error: null, vacio: false };
}

/** A value as the box shows it («2.468.135»); 0 is an empty box. */
export const formatoMonto = (n: number, decimales: 0 | 2 = 0): string => {
  if (!n) return "";
  const [e, d] = Math.abs(n).toFixed(decimales).split(".");
  return `${n < 0 ? "-" : ""}${grupos(e)}${d && Number(d) ? `,${d.replace(/0$/, "")}` : ""}`;
};

/** A whole number between `min` and `max`, judged as it is typed. */
export function leerEntero(texto: string, min: number, max: number): { valor: number | null; error: string | null } {
  const t = texto.trim();
  if (t === "") return { valor: null, error: null };
  const n = /^\d+$/.test(t) ? Number(t) : NaN;
  return n >= min && n <= max ? { valor: n, error: null } : { valor: null, error: `Escribe un número entero entre ${min} y ${max}` };
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** «5 de marzo de 2027»: a day in words (never the ISO text). */
export const diaEnPalabras = (iso: string): string => { const [a, m, d] = iso.split("-").map(Number); return `${d} de ${MESES[m - 1]} de ${a}`; };
const dias = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8))) / 864e5);
/** A day more than 60 days ahead, or before the first day of last year, is probably a typo: ask. */
export function avisoFecha(iso: string, hoy: string, adelante = 60): string | null {
  if (!/^\d{4}-\d\d-\d\d$/.test(iso)) return null;
  return dias(hoy, iso) > adelante || iso < `${Number(hoy.slice(0, 4)) - 1}-01-01` ? `¿Seguro? ${diaEnPalabras(iso)}` : null;
}
