/** The fold «La ganancia y el reparto» of «Mi plata»: the profit of what was collected and how it splits. What Sebastián put in is NOT here (the block above has it). */
import type { CrmSection } from "../../crmRoute";
import type { MiPlata } from "./plataApi";
import { clp } from "./plataCalc";

const link = "font-medium text-accent underline underline-offset-2";
const KEYS = ["ganancia", "gastos", "a_repartir", "mitad"];
const PLAIN: Array<[RegExp, string]> = [
  [/costo estimado, no real/i, "Una venta todavía usa el costo estimado de la cotización, no el real."],
  [/(\d+) gasto\(s\) sin «pagó con»/i, "Hay gastos sin «pagó con»: no se sabe quién puso esa plata."],
  [/el mes no alcanza a cubrir los gastos/i, "Lo cobrado este mes no alcanza a cubrir los gastos de la empresa."],
];
/** An API warning in everyday words (the API's own text stays when no rule matches). */
const plainWarning = (w: string): string => PLAIN.find(([re]) => re.test(w))?.[1] ?? w;

export function Ganancia({ f, navigate }: { f: MiPlata["falta_entregar"]; navigate: (s: CrmSection, id?: string | null) => void }) {
  const steps = (f.steps ?? []).filter((s) => KEYS.includes(s.key));
  const rep = steps.find((s) => s.key === "a_repartir")?.amount_clp ?? 0;
  const estimado = f.capital_estimado ?? 0;
  return (
    <div className="max-w-xl text-[13px]">
      <ul className="divide-y divide-line tabular-nums">
        {steps.map((s) => (
          <li key={s.key} className={`flex flex-wrap items-baseline justify-between gap-x-3 py-1 ${s.key === "mitad" ? "font-semibold" : ""}`}>
            <span className="text-ink-muted">{s.key === "mitad" ? "La mitad de cada socio" : s.label}{" "}
              {s.key === "ganancia" ? <button type="button" className={link} onClick={() => navigate("fin-casos")}>ver ventas</button>
                : s.key === "gastos" ? <button type="button" className={link} onClick={() => { window.location.hash = "#/finanzas/gastos?ver=empresa"; }}>ver gastos</button> : null}</span>
            <span className="text-ink">{clp(s.amount_clp)}</span>
          </li>
        ))}
      </ul>
      {estimado > 0 ? <p className="mt-1.5 text-[12px] text-ink-muted">Es estimada: {clp(estimado)} del costo todavía no se paga o viene de la cotización.</p> : null}
      {rep < 0 ? <p className="mt-1.5 text-[12px] text-ink-muted">«A repartir» es negativo: los gastos de la empresa son más que la ganancia cobrada. Cada socio pone la mitad de esa diferencia.</p> : null}
      {f.warnings.length ? <ul className="mt-1.5 space-y-0.5 text-[12px] text-warn">{f.warnings.map((w) => <li key={w}>{plainWarning(w)}</li>)}</ul> : null}
      <p className="mt-1.5 text-[12px] text-ink-faint">Montos en pesos, netos de IVA salvo los gastos, que van con IVA.</p>
    </div>
  );
}

export function TatianaStrip({ data, onFalta }: { data: MiPlata; onFalta?: () => void }) {
  const t = data.tatiana;
  return (
    <p className="text-[13px] text-ink-muted">
      <b className="text-ink">Tatiana</b>: le corresponde {clp(t.corresponde)} · retiros {clp(t.retiros)} · queda {clp(t.queda)}
      {t.corresponde < 0 ? <span className="block text-[12px]">Negativo quiere decir que su mitad de la ganancia todavía no alcanza a cubrir los gastos de la empresa; no es plata que ella deba. {onFalta ? <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={onFalta}>Asignar las compras sin dato</button> : null}</span> : null}
    </p>
  );
}
