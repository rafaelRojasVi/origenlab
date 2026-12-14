/** «Le debes a Sebastián»: the two results and the four parts of his capital, read from Mi plata with a guard for an API that has not got them yet. */
import type { MiPlata } from "./plataApi";
import type { Chip } from "./gastosCalc";

type FE = MiPlata["falta_entregar"];
const num = (v: unknown): number | null => (typeof v === "number" ? v : v && typeof v === "object" ? num((v as { falta_despues?: unknown }).falta_despues ?? (v as { total?: unknown }).total) : null);

export interface Part { key: "probado" | "tatiana" | "sin_respaldo" | "estimado"; label: string; hint: string; amount: number; chip: Chip }
export interface Deuda {
  /** With proof; null when the API does not split the capital yet (then `fallback` is the only number). */
  probado: number | null;
  siTodoFueraSuyo: number | null;
  fallback: number;
  parts: Part[];
  hasParts: boolean;
}

export function deudaOf(f: FE): Deuda {
  const parts: Part[] = [
    { key: "probado", label: "Puso Sebastián, con respaldo", hint: "Compras que se marcaron pagadas por él.", amount: f.capital_probado ?? 0, chip: "paga_sebastian" },
    { key: "tatiana", label: "Lo puso Tatiana", hint: "Compras pagadas por ella: no se le deben a Sebastián.", amount: f.capital_de_tatiana ?? 0, chip: "paga_tatiana" },
    { key: "sin_respaldo", label: "Sin dato de quién pagó", hint: "Compras sin «pagó con»: asígnalas a quien las pagó.", amount: f.capital_sin_respaldo ?? 0, chip: "paga_falta" },
    { key: "estimado", label: "Estimado, aún sin compra real", hint: "Costo de la cotización: todavía no hay pedido ni factura.", amount: f.capital_estimado ?? 0, chip: "estimado" },
  ];
  const hasParts = [f.capital_probado, f.capital_de_tatiana, f.capital_sin_respaldo, f.capital_estimado].some((v) => typeof v === "number");
  return { probado: num(f.probado), siTodoFueraSuyo: num(f.si_todo_fuera_suyo), fallback: f.falta_despues, parts, hasParts };
}

/** The plain words under the steps: why the half is negative, and why the two halves can differ by a peso. */
export function stepNotes(f: FE): string[] {
  const out: string[] = [];
  const rep = f.steps?.find((s) => s.key === "a_repartir")?.amount_clp;
  if (typeof rep === "number" && rep < 0) out.push("«A repartir» es negativo: los gastos de la empresa son más que la ganancia cobrada. Cada socio pone la mitad de esa diferencia, y por eso baja lo que se le debe a Sebastián.");
  if (typeof rep === "number" && Math.abs(rep) % 2 === 1) out.push("El monto a repartir es impar, así que una mitad lleva un peso más que la otra.");
  return out;
}

const PLAIN: Array<[RegExp, string]> = [
  [/costo estimado, no real/i, "Una venta todavía usa el costo estimado de la cotización, no el real."],
  [/(\d+) gasto\(s\) sin «pagó con»/i, "Hay gastos sin «pagó con»: no se sabe quién puso esa plata."],
  [/el mes no alcanza a cubrir los gastos/i, "Lo cobrado este mes no alcanza a cubrir los gastos de la empresa."],
];
/** An API warning in everyday words (the API's own text stays when no rule matches). */
export const plainWarning = (w: string): string => PLAIN.find(([re]) => re.test(w))?.[1] ?? w;
